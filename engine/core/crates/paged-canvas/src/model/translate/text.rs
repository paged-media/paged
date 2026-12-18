/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! Text content: hyperlinks, footnotes and endnotes, notes, bookmarks, text
//! anchors, index markers, fields and content controls.

use super::*;

impl CanvasModel {
    pub(super) fn translate_text(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            Mutation::InsertHyperlink {
                story_id,
                start,
                end,
                url,
                page,
                anchor,
            } => {
                // A native link needs three cross-referencing ids. One minted
                // suffix keyed under three distinct designmap namespaces keeps
                // them collision-free (the run tag, the Hyperlink, and its URL
                // destination), mirroring how IDML names the trio. The base
                // comes off the shared `u<hex>` line, and the scan behind it
                // SEES the trio once applied — a link minted a moment earlier
                // is what the next base must start past.
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertHyperlink {
                    story_id: story_id.clone(),
                    start: *start,
                    end: *end,
                    url: url.clone(),
                    source_id: format!("HyperlinkTextSource/{base}"),
                    dest_id: match page {
                        Some(_) => format!("HyperlinkPageDestination/{base}"),
                        None => format!("HyperlinkURLDestination/{base}"),
                    },
                    hyperlink_id: format!("Hyperlink/{base}"),
                    page: page.as_ref().map(|p| p.0.clone()),
                    anchor: anchor.clone(),
                })
            }
            // Engine ADR 1026 — a clickable item: the source, link and
            // destination share one minted suffix, as a text link's do.
            Mutation::InsertItemHyperlink {
                item,
                url,
                page,
                name,
            } => {
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertItemHyperlink {
                    item_id: item.clone(),
                    url: url.clone(),
                    page: page.as_ref().map(|p| p.0.clone()),
                    name: name.clone(),
                    source_id: format!("HyperlinkPageItemSource/{base}"),
                    dest_id: match page {
                        Some(_) => format!("HyperlinkPageDestination/{base}"),
                        None => format!("HyperlinkURLDestination/{base}"),
                    },
                    hyperlink_id: format!("Hyperlink/{base}"),
                })
            }
            Mutation::InsertFootnote {
                story_id,
                offset,
                paragraph,
                text,
            } => Some(Operation::InsertFootnote {
                story_id: story_id.clone(),
                offset: *offset,
                paragraph: *paragraph,
                footnote_id: self.mint_page_item_id_with_offset(mint_offset),
                text: text.clone(),
                restore: None,
            }),
            Mutation::DeleteFootnote {
                story_id,
                footnote_id,
            } => Some(Operation::RemoveFootnote {
                story_id: story_id.clone(),
                footnote_id: footnote_id.clone(),
            }),
            Mutation::InsertNote {
                story_id,
                offset,
                paragraph,
                text,
                user,
                date,
            } => Some(Operation::InsertNote {
                story_id: story_id.clone(),
                offset: *offset,
                paragraph: *paragraph,
                note_id: self.mint_page_item_id_with_offset(mint_offset),
                text: text.clone(),
                user: user.clone(),
                date: date.clone(),
                restore: None,
            }),
            Mutation::EditNote {
                note_id,
                text,
                date,
            } => Some(Operation::EditNote {
                note_id: note_id.clone(),
                text: text.clone(),
                // No date passed: the note keeps the one it has.
                modification_date: date.clone().or_else(|| {
                    let (si, pi, k) = self.find_note(note_id)?;
                    self.scene.stories[si].story.paragraphs[pi].notes[k]
                        .modification_date
                        .clone()
                }),
            }),
            Mutation::DeleteNote { note_id } => Some(Operation::DeleteNote {
                note_id: note_id.clone(),
            }),
            Mutation::InsertEndnote {
                story_id,
                offset,
                paragraph,
                text,
            } => Some(self.lower_insert_endnote(story_id, *offset, *paragraph, text, mint_offset)),
            Mutation::DeleteEndnote { endnote_id } => Some(Operation::DeleteEndnote {
                endnote_id: endnote_id.clone(),
            }),
            Mutation::ConvertFootnoteToEndnote {
                story_id,
                footnote_id,
            } => {
                // The footnote's text (after its number and separator) and its
                // reference's place: the endnote takes both.
                let note = self
                    .footnotes()
                    .into_iter()
                    .find(|f| f.self_id == *footnote_id && f.story_id == *story_id)?;
                let insert =
                    self.lower_insert_endnote(story_id, note.offset, None, &note.text, mint_offset);
                let mut ops = vec![Operation::RemoveFootnote {
                    story_id: story_id.clone(),
                    footnote_id: footnote_id.clone(),
                }];
                match insert {
                    Operation::Batch { ops: more } => ops.extend(more),
                    one => ops.push(one),
                }
                Some(Operation::Batch { ops })
            }
            Mutation::CreateBookmark {
                name,
                page,
                destination,
                parent,
                index,
            } => {
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::CreateBookmark {
                    bookmark_id: base.clone(),
                    name: name.clone(),
                    parent: parent.clone(),
                    index: *index,
                    destination: destination.clone(),
                    page: page.as_ref().map(|p| p.0.clone()),
                    dest_id: format!("HyperlinkPageDestination/{base}"),
                })
            }
            Mutation::DeleteBookmark { bookmark_id } => Some(Operation::DeleteBookmark {
                bookmark_id: bookmark_id.clone(),
            }),
            // Engine ADR 1022 — Word's bookmarks and index markers.
            Mutation::InsertTextAnchor {
                story_id,
                offset,
                content_offset,
                name,
            } => {
                let (paragraph, local) = self.paragraph_at(story_id, *offset, *content_offset)?;
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::InsertTextAnchor {
                    story_id: story_id.clone(),
                    paragraph,
                    offset: local,
                    self_id: format!("HyperlinkTextDestination/{base}"),
                    name: Some(name.clone()),
                    index: None,
                })
            }
            Mutation::DeleteTextAnchor { anchor_id } => Some(Operation::DeleteTextAnchor {
                anchor_id: anchor_id.clone(),
            }),
            Mutation::InsertIndexMarker {
                story_id,
                offset,
                content_offset,
                topic,
                sort_order,
            } => {
                let (paragraph, _) = self.paragraph_at(story_id, *offset, *content_offset)?;
                Some(Operation::InsertIndexMarker {
                    story_id: story_id.clone(),
                    paragraph,
                    topic: topic.clone(),
                    sort_order: sort_order.clone(),
                })
            }
            Mutation::RenameBookmark { bookmark_id, name } => Some(Operation::RenameBookmark {
                bookmark_id: bookmark_id.clone(),
                name: name.clone(),
            }),
            Mutation::MoveBookmark {
                bookmark_id,
                parent,
                index,
            } => Some(Operation::MoveBookmark {
                bookmark_id: bookmark_id.clone(),
                parent: parent.clone(),
                index: *index,
            }),
            Mutation::DeleteHyperlink { hyperlink_id } => Some(Operation::DeleteHyperlink {
                hyperlink_id: hyperlink_id.clone(),
            }),
            Mutation::EditHyperlink {
                hyperlink_id,
                name,
                url,
                page,
                anchor,
            } => {
                // Minted whether or not the edit needs a new destination:
                // the apply decides, and redo must land on the same id.
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::EditHyperlink {
                    hyperlink_id: hyperlink_id.clone(),
                    name: name.clone(),
                    url: url.clone(),
                    page: page.as_ref().map(|p| p.0.clone()),
                    dest_id: match page {
                        Some(_) => format!("HyperlinkPageDestination/{base}"),
                        None => format!("HyperlinkURLDestination/{base}"),
                    },
                    anchor: anchor.clone(),
                })
            }
            Mutation::InsertField {
                story_id,
                offset,
                field,
                content_offset,
            } => Some(Operation::InsertField {
                story_id: story_id.clone(),
                offset: *offset,
                field: field.clone(),
                content_offset: *content_offset,
            }),
            // v43 (D-01) — re-resolve a placeholder's cached display.
            Mutation::SetFieldValue {
                story_id,
                offset,
                value,
            } => Some(Operation::SetFieldValue {
                story_id: story_id.clone(),
                offset: *offset,
                value: value.clone(),
            }),
            // Engine ADR 1052 — content controls: each one value set.
            Mutation::SetContentControlValue {
                story_id,
                control_id,
                value,
            } => Some(Operation::SetContentControlValue {
                story_id: story_id.clone(),
                control_id: control_id.clone(),
                value: value.clone(),
            }),
            Mutation::ToggleContentControl {
                story_id,
                control_id,
            } => Some(Operation::SetContentControlValue {
                story_id: story_id.clone(),
                control_id: control_id.clone(),
                value: "toggle".to_string(),
            }),
            Mutation::ChooseContentControlItem {
                story_id,
                control_id,
                index,
            } => {
                let item =
                    self.content_control(story_id, control_id)
                        .and_then(|c| match c.kind {
                            paged_model::ContentControlKind::DropDown { items, .. } => {
                                items.get(*index as usize).map(|i| i.value.clone())
                            }
                            _ => None,
                        })?;
                Some(Operation::SetContentControlValue {
                    story_id: story_id.clone(),
                    control_id: control_id.clone(),
                    value: item,
                })
            }
            _ => None,
        }
    }
}
