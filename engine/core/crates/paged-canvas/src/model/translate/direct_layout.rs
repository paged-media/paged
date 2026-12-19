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

//! The Direct Layout panels' edits (engine ADR 1394): a font replaced
//! everywhere, bookmarks re-aimed, articles, a frame anchored in a story
//! and released from it.

use super::*;

impl CanvasModel {
    pub(super) fn translate_direct_layout(
        &self,
        mutation: &Mutation,
        mint_offset: &mut u64,
    ) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            Mutation::ReplaceFont {
                family,
                style,
                with_family,
                with_style,
            } => Some(Operation::ReplaceFont {
                family: family.clone(),
                style: style.clone(),
                with_family: with_family.clone(),
                with_style: with_style.clone(),
            }),
            Mutation::SetBookmarkDestination {
                bookmark_id,
                page,
                destination,
            } => {
                // The page destination a re-aim to a page makes is minted as
                // a new bookmark's is.
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::SetBookmarkDestination {
                    bookmark_id: bookmark_id.clone(),
                    destination: destination.clone(),
                    page: page.as_ref().map(|p| p.0.clone()),
                    dest_id: format!("HyperlinkPageDestination/{base}"),
                })
            }
            Mutation::CreateArticle {
                name,
                members,
                index,
            } => {
                let base = self.mint_page_item_id_with_offset(mint_offset);
                Some(Operation::CreateArticle {
                    article_id: format!("Article/{base}"),
                    name: name.clone(),
                    members: members.iter().map(|m| member(m)).collect(),
                    index: *index,
                })
            }
            Mutation::RenameArticle { article_id, name } => Some(Operation::RenameArticle {
                article_id: article_id.clone(),
                name: name.clone(),
            }),
            Mutation::DeleteArticle { article_id } => Some(Operation::DeleteArticle {
                article_id: article_id.clone(),
            }),
            Mutation::AddArticleMember {
                article_id,
                item,
                index,
            } => Some(Operation::AddArticleMember {
                article_id: article_id.clone(),
                item: member(item),
                index: *index,
            }),
            Mutation::RemoveArticleMember { article_id, item } => {
                Some(Operation::RemoveArticleMember {
                    article_id: article_id.clone(),
                    item: member(item),
                })
            }
            Mutation::MoveArticleMember {
                article_id,
                item,
                index,
            } => Some(Operation::MoveArticleMember {
                article_id: article_id.clone(),
                item: member(item),
                index: *index,
            }),
            Mutation::AnchorFrame {
                frame_id,
                story_id,
                offset,
                paragraph,
                position,
                x_offset,
                y_offset,
            } => {
                let custom = match position.as_deref() {
                    None | Some("inline") => false,
                    Some("custom") => true,
                    Some(_) => return None,
                };
                Some(Operation::AnchorFrame {
                    node: self.resolve_frame_node_id(frame_id)?,
                    story_id: story_id.clone(),
                    offset: *offset,
                    paragraph: *paragraph,
                    custom,
                    x_offset: *x_offset,
                    y_offset: *y_offset,
                })
            }
            // Engine ADR 1500 — released where the build drew it.
            Mutation::ReleaseAnchoredFrame { frame_id } => {
                // The bare id or the `kind:id` address of a text or
                // graphic frame, as `anchorFrame` reads it.
                let id = if frame_id.contains(':') {
                    use paged_wire::AddressKind as K;
                    let address = paged_wire::Address::parse(frame_id).ok()?;
                    if !matches!(address.kind(), K::TextFrame | K::Rectangle | K::Frame) {
                        return None;
                    }
                    address.page_item_id()?.to_string()
                } else {
                    frame_id.clone()
                };
                let at = self.anchored_box(&id).and_then(|(page, spread, r)| {
                    let (ox, oy) = page.spread_origin;
                    Some((spread?, [r[0] + ox, r[1] + oy]))
                });
                Some(Operation::ReleaseAnchoredFrame { self_id: id, at })
            }
            Mutation::SetStyleExportTag {
                style_id,
                export_type,
                tag,
                class,
            } => Some(Operation::SetStyleExportTag {
                style_id: style_id.clone(),
                export_type: export_type.clone(),
                tag: tag.clone(),
                class: class.clone(),
            }),
            // Engine ADR 1399 — a field's remedy on one target.
            Mutation::ApplyFieldRemedy {
                field,
                frame_id,
                remedy,
            } => Some(Operation::ApplyFieldRemedy {
                field: field.clone(),
                frame_id: member(frame_id),
                remedy: *remedy,
            }),
            _ => None,
        }
    }
}

/// An article member as the page item's `Self` id: a bare id, or the
/// `kind:id` address the object model answers (`rectangle:u5`).
fn member(item: &str) -> String {
    paged_wire::Address::parse(item)
        .ok()
        .and_then(|a| a.page_item_id().map(str::to_string))
        .unwrap_or_else(|| item.to_string())
}
