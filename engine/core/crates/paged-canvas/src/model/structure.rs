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

//! Collection reads of the document structure: articles, hyperlinks, bookmarks, notes,
//! comments, tracked changes, conditions, symbols and lists, with find and replace.

use super::*;

impl CanvasModel {
    /// SDK Phase 5 (v1 sweep) — list every `<Article>` defined.
    pub fn articles(&self) -> Vec<crate::channel::ArticleSummary> {
        use crate::channel::ArticleSummary;
        self.scene
            .designmap
            .articles
            .iter()
            .map(|a| ArticleSummary {
                self_id: a.self_id.clone(),
                name: a.name.clone().unwrap_or_else(|| a.self_id.clone()),
                members: a.members.clone(),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every `<Hyperlink>` defined.
    pub fn hyperlinks(&self) -> Vec<crate::channel::HyperlinkSummary> {
        use crate::channel::HyperlinkSummary;
        self.scene
            .designmap
            .hyperlinks
            .iter()
            .map(|h| {
                let kind = h.destination.as_deref().and_then(|d| {
                    self.scene
                        .designmap
                        .hyperlink_destinations
                        .iter()
                        .find(|x| x.self_id == d)
                        .map(|x| &x.kind)
                });
                HyperlinkSummary {
                    self_id: h.self_id.clone(),
                    name: h.name.clone().unwrap_or_else(|| h.self_id.clone()),
                    source: h.source.clone().unwrap_or_default(),
                    destination: h.destination.clone().unwrap_or_default(),
                    destination_url: match kind {
                        Some(paged_model::HyperlinkDestinationKind::Url(u)) => Some(u.clone()),
                        _ => None,
                    },
                    destination_page: match kind {
                        Some(paged_model::HyperlinkDestinationKind::Page(p)) => Some(p.clone()),
                        _ => None,
                    },
                    source_item: h.source.as_deref().and_then(|src| {
                        self.scene
                            .designmap
                            .hyperlink_page_item_sources
                            .iter()
                            .find(|p| p.self_id == src)
                            .map(|p| p.source_page_item.clone())
                    }),
                }
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every `<Bookmark>` defined.
    pub fn bookmarks(&self) -> Vec<crate::channel::BookmarkSummary> {
        use crate::channel::BookmarkSummary;
        self.scene
            .designmap
            .bookmarks
            .iter()
            .map(|b| BookmarkSummary {
                self_id: b.self_id.clone(),
                name: b.name.clone().unwrap_or_else(|| b.self_id.clone()),
                destination: b.destination.clone().unwrap_or_default(),
                destination_page: b.destination.as_deref().and_then(|d| {
                    self.scene
                        .designmap
                        .hyperlink_destinations
                        .iter()
                        .find(|x| x.self_id == d)
                        .and_then(|x| match &x.kind {
                            paged_model::HyperlinkDestinationKind::Page(p) => Some(p.clone()),
                            _ => None,
                        })
                }),
                parent: self
                    .scene
                    .designmap
                    .bookmark_parents
                    .get(&b.self_id)
                    .cloned(),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every `<CrossReferenceSource>`.
    pub fn cross_references(&self) -> Vec<crate::channel::CrossReferenceSummary> {
        use crate::channel::CrossReferenceSummary;
        self.scene
            .designmap
            .cross_references
            .iter()
            .map(|x| CrossReferenceSummary {
                self_id: x.self_id.clone(),
                name: x.name.clone().unwrap_or_else(|| x.self_id.clone()),
                format: x.format.clone().unwrap_or_default(),
                format_name: x.format.as_deref().and_then(|f| {
                    self.scene
                        .designmap
                        .cross_reference_formats
                        .iter()
                        .find(|c| c.self_id == f)
                        .and_then(|c| c.name.clone())
                        .filter(|n| !n.is_empty())
                }),
                destination: x.destination.clone().unwrap_or_default(),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every `<Topic>` for the index.
    pub fn index_topics(&self) -> Vec<crate::channel::IndexTopicSummary> {
        use crate::channel::IndexTopicSummary;
        self.scene
            .designmap
            .index_topics
            .iter()
            .map(|t| IndexTopicSummary {
                self_id: t.self_id.clone(),
                name: t.name.clone().unwrap_or_else(|| t.self_id.clone()),
                sort_order: t.sort_order.clone().unwrap_or_default(),
            })
            .collect()
    }

    /// v0.71.13 (ADR 163) — every footnote, in story order. Backs
    /// `documentCollection:footnotes`. A note's reference offset is the
    /// story char (contiguous) of its marker: the k-th marker of its
    /// paragraph when the paragraph holds one per note, its anchor
    /// otherwise; its label and page come from the last layout.
    /// ADR 174 — every endnote, in reference order (stories in document
    /// order). Its text is its range's in the endnote story, without the
    /// marks, the number and the separator.
    pub fn endnotes(&self) -> Vec<crate::channel::EndnoteSummary> {
        let scene = &self.scene;
        let options = scene.designmap.endnote_options.clone().unwrap_or_default();
        let separator = options
            .separator_text
            .clone()
            .unwrap_or_else(|| "\t".to_string());
        let ordinals = scene.endnote_ordinals();
        // Each range's text, by its source endnote.
        let mut texts: HashMap<String, String> = HashMap::new();
        for s in scene.stories.iter().filter(|s| s.story.is_endnote_story) {
            for p in &s.story.paragraphs {
                let text: String = p.runs.iter().map(|r| r.text.as_str()).collect();
                for (k, piece) in text
                    .split(paged_model::ENDNOTE_NUMBER_MARKER)
                    .skip(1)
                    .enumerate()
                {
                    let body = piece.split('\u{FEFF}').next().unwrap_or("");
                    let body = body.strip_prefix(separator.as_str()).unwrap_or(body);
                    if let Some(source) = p.endnote_ranges.get(k).and_then(|r| r.source.clone()) {
                        texts.insert(source, body.to_string());
                    }
                }
            }
        }
        let mark = paged_model::ENDNOTE_REFERENCE_MARKER;
        let mut out = Vec::new();
        for story in &scene.stories {
            let mut start = 0u32;
            for para in &story.story.paragraphs {
                let markers: Vec<u32> = para
                    .runs
                    .iter()
                    .flat_map(|r| r.text.chars())
                    .enumerate()
                    .filter(|(_, c)| *c == mark)
                    .map(|(i, _)| i as u32)
                    .collect();
                for (k, r) in para.endnote_references.iter().enumerate() {
                    out.push(crate::channel::EndnoteSummary {
                        id: r.self_id.clone(),
                        story_id: story.self_id.clone(),
                        offset: start + markers.get(k).copied().unwrap_or(0),
                        range_id: r.text_range.clone(),
                        label: ordinals
                            .get(&r.self_id)
                            .map(|n| options.reference_label(*n)),
                        text: texts.get(&r.self_id).cloned().unwrap_or_default(),
                    });
                }
                start += para
                    .runs
                    .iter()
                    .map(|r| r.text.chars().count() as u32)
                    .sum::<u32>();
            }
        }
        out
    }

    /// The `Operation`s an endnote insert lowers to (ADR 174): the endnote
    /// story first when the document has none, as InDesign makes it.
    pub(super) fn lower_insert_endnote(
        &self,
        story_id: &str,
        offset: u32,
        paragraph: Option<u32>,
        text: &str,
        mint_offset: &mut u64,
    ) -> paged_mutate::Operation {
        use paged_mutate::Operation;
        let endnote_id = self.mint_page_item_id_with_offset(mint_offset);
        let range_id = self.mint_page_item_id_with_offset(mint_offset);
        let insert = Operation::InsertEndnote {
            story_id: story_id.to_string(),
            offset,
            paragraph,
            endnote_id,
            range_id,
            text: text.to_string(),
            restore: None,
        };
        if self.scene.stories.iter().any(|s| s.story.is_endnote_story) {
            return insert;
        }
        let frame_id = self.mint_page_item_id_with_offset(mint_offset);
        let mut n = self.story_id_floor() + *mint_offset as usize;
        let mut new_story = format!("Story/u{n}");
        while self.scene.stories.iter().any(|s| s.self_id == new_story) {
            n += 1;
            new_story = format!("Story/u{n}");
        }
        *mint_offset += 1;
        Operation::Batch {
            ops: vec![
                Operation::CreateEndnoteStory {
                    spread_id: None,
                    page_id: None,
                    frame_id,
                    story_id: new_story,
                },
                insert,
            ],
        }
    }

    pub fn notes(&self) -> Vec<crate::channel::NoteSummary> {
        let mut out = Vec::new();
        for story in &self.scene.stories {
            let mut start = 0u32;
            for para in &story.story.paragraphs {
                let markers: Vec<u32> = para
                    .runs
                    .iter()
                    .flat_map(|r| r.text.chars())
                    .enumerate()
                    .filter(|(_, c)| *c == paged_model::NOTE_MARKER)
                    .map(|(i, _)| i as u32)
                    .collect();
                let one_each = markers.len() == para.notes.len();
                for (k, note) in para.notes.iter().enumerate() {
                    let local = if one_each { markers[k] } else { note.anchor };
                    out.push(crate::channel::NoteSummary {
                        id: note.id.clone(),
                        story_id: story.self_id.clone(),
                        offset: start + local,
                        text: note.text.clone(),
                        user_name: note.user_name.clone(),
                        creation_date: note.creation_date.clone(),
                        modification_date: note.modification_date.clone(),
                        collapsed: note.collapsed,
                    });
                }
                start += para
                    .runs
                    .iter()
                    .map(|r| r.text.chars().count() as u32)
                    .sum::<u32>();
            }
        }
        out
    }

    /// D-02 — the document's XML structure, depth-first: the back story's
    /// tree, with each element that tags a story followed by the elements
    /// tagging the story's ranges.
    pub fn xml_elements(&self) -> Vec<crate::channel::XmlElementSummary> {
        fn tag_name(tag: &str) -> String {
            tag.strip_prefix("XMLTag/").unwrap_or(tag).to_string()
        }
        fn walk(
            el: &paged_model::XmlElement,
            depth: u32,
            story_id: Option<&str>,
            scene: &paged_scene::Document,
            out: &mut Vec<crate::channel::XmlElementSummary>,
        ) {
            // An element tagging a story keeps its attributes with the
            // story's copy of it (engine ADR 1002); the back story's copy
            // speaks for an element no story holds.
            let story_copy = el.content.as_deref().and_then(|id| {
                scene
                    .stories
                    .iter()
                    .find(|s| s.self_id == id)
                    .and_then(|s| {
                        s.story
                            .xml_elements
                            .iter()
                            .find(|e| e.self_id == el.self_id)
                    })
            });
            let mut attributes = story_copy.map(|e| e.attributes.clone()).unwrap_or_default();
            for (k, v) in &el.attributes {
                if !attributes.iter().any(|(ok, _)| ok == k) {
                    attributes.push((k.clone(), v.clone()));
                }
            }
            out.push(crate::channel::XmlElementSummary {
                self_id: el.self_id.clone(),
                tag: tag_name(&el.tag),
                depth,
                content: el.content.clone(),
                story_id: story_id.map(str::to_string),
                attributes,
                range: el.range.map(|r| [r.start, r.end]),
            });
            for child in &el.children {
                walk(child, depth + 1, story_id, scene, out);
            }
            // An element tagging a story: the story's own elements of the
            // same `Self` hold its ranges.
            if let Some(story) = el
                .content
                .as_deref()
                .and_then(|id| scene.stories.iter().find(|s| s.self_id == id))
            {
                for top in story
                    .story
                    .xml_elements
                    .iter()
                    .filter(|e| e.self_id == el.self_id)
                {
                    for child in &top.children {
                        walk(child, depth + 1, Some(&story.self_id), scene, out);
                    }
                }
            }
        }
        let mut out = Vec::new();
        if let Some(root) = &self.scene.designmap.xml_root {
            walk(root, 0, None, &self.scene, &mut out);
        }
        out
    }

    /// D-01 — the document's tracked deletions, each at the story offset
    /// of its marker.
    pub fn tracked_changes(&self) -> Vec<crate::channel::TrackedChangeSummary> {
        let mut out = Vec::new();
        for story in &self.scene.stories {
            let mut start = 0u32;
            for para in &story.story.paragraphs {
                let markers: Vec<u32> = para
                    .runs
                    .iter()
                    .flat_map(|r| r.text.chars())
                    .enumerate()
                    .filter(|(_, c)| *c == paged_model::TRACKED_DELETION_MARKER)
                    .map(|(i, _)| i as u32)
                    .collect();
                for (k, change) in para.tracked_deletions.iter().enumerate() {
                    out.push(crate::channel::TrackedChangeSummary {
                        story_id: story.self_id.clone(),
                        offset: start + markers.get(k).copied().unwrap_or(0),
                        change_type: change.change_type.clone(),
                        user_name: change.user_name.clone(),
                        date: change.date.clone(),
                        text: change.deleted_text.clone().unwrap_or_default(),
                        id: None,
                        kind: Some("delete".to_string()),
                        end: None,
                        paragraph: None,
                    });
                }
                start += para
                    .runs
                    .iter()
                    .map(|r| r.text.chars().count() as u32)
                    .sum::<u32>();
            }
        }
        // Engine ADR 1040 — Word's changes, one row per story and change id.
        for story in &self.scene.stories {
            out.extend(crate::review::change_rows(
                &story.self_id,
                &story.story.paragraphs,
            ));
        }
        out
    }

    /// Engine ADR 1056 — the `theme` collection: one row for the document's
    /// theme, none without one. The source part is reported as its format
    /// and size (`source: {format, bytes}`), not its text.
    pub fn theme_rows(&self) -> Vec<serde_json::Value> {
        let Some(t) = &self.scene.theme else {
            return Vec::new();
        };
        let mut row = serde_json::to_value(t).unwrap_or_default();
        if let (Some(obj), Some(src)) = (row.as_object_mut(), &t.source) {
            obj.insert(
                "source".into(),
                serde_json::json!({ "format": src.format, "bytes": src.data.len() }),
            );
        }
        vec![row]
    }

    /// What opening the document dropped or could not restore, one line
    /// each (engine ADR 1057: a theme link edited outside paged).
    pub fn import_notes(&self) -> &[String] {
        &self.import_notes
    }

    /// Engine ADR 1057 — the `importNotes` collection: one row `{ message }`
    /// per [`Self::import_notes`] line.
    pub fn import_note_rows(&self) -> Vec<serde_json::Value> {
        self.import_notes
            .iter()
            .map(|m| serde_json::json!({ "message": m }))
            .collect()
    }

    /// Engine ADR 1057 — the `themePresets` collection: one row per preset
    /// (`{ id, theme }`), the same in every document.
    pub fn theme_preset_rows(&self) -> Vec<serde_json::Value> {
        paged_model::theme::presets::all()
            .into_iter()
            .map(|(id, theme)| serde_json::json!({ "id": id, "theme": theme }))
            .collect()
    }

    /// Engine ADR 1020 — the document's comments, threads in story order,
    /// each story's editorial notes (ADR 172) after its range comments as
    /// rows of kind `note` (ADR 1055).
    pub fn comments(&self) -> Vec<crate::channel::CommentSummary> {
        self.scene
            .stories
            .iter()
            .flat_map(|s| {
                let mut rows = crate::review::comment_rows(&s.self_id, &s.story);
                rows.extend(crate::review::note_rows(&s.self_id, &s.story));
                rows
            })
            .chain(crate::review::thread_rows(&self.scene))
            .map(|mut row| {
                if let Some(anchor) = row.anchor.as_ref() {
                    if let Some((page, at)) = self.anchor_page(anchor) {
                        row.page = Some(page);
                        row.at = Some(at);
                    } else if !self.anchor_target_exists(anchor) {
                        // Its item or page was deleted: the thread stays, to be
                        // re-anchored or deleted.
                        row.orphaned = true;
                    }
                } else if let Some(start) = row.start.filter(|_| !row.story_id.is_empty()) {
                    // v93 (engine ADR 1398) — a text thread is on the page
                    // its first character is laid out on.
                    if let Some((page, at)) = self.text_page(&row.story_id, start) {
                        row.page = Some(page);
                        row.at = Some(at);
                    }
                }
                row
            })
            .collect()
    }

    /// The page story character `start` is laid out on and the caret's
    /// top-left there; for a story with no line laid out, the page of its
    /// first frame at its top-left; `None` for overset text or a story in
    /// no frame.
    fn text_page(&self, story_id: &str, start: u32) -> Option<(String, [f64; 2])> {
        let story = self.scene.stories.iter().find(|s| s.self_id == story_id)?;
        let offset = crate::mutate::char_to_content_offset(&story.story.paragraphs, start);
        let mut sel = crate::selection::ContentSelection::caret(story_id, offset);
        // A thread starting at a line's end is on the next line.
        sel.affinity = true;
        if let Some(g) = crate::geometry::caret_geometry(&self.built, &sel) {
            return Some((g.page_id.0, [g.x_pt as f64, g.top_pt as f64]));
        }
        // Laid out, so the character is overset: on no page.
        if crate::geometry::laid_out_end(&self.built, story_id).is_some() {
            return None;
        }
        // No line of it laid out: the page of the first frame it flows in,
        // the one no other frame of the story threads into.
        let frames: Vec<_> = self
            .scene
            .spreads
            .iter()
            .flat_map(|p| p.spread.text_frames.iter())
            .filter(|f| f.parent_story.as_deref() == Some(story_id))
            .collect();
        let frame = frames
            .iter()
            .find(|f| {
                !frames
                    .iter()
                    .any(|o| o.next_text_frame.is_some() && o.next_text_frame == f.self_id)
            })?
            .self_id
            .clone()?;
        self.anchor_page(&paged_mutate::operation::CommentAnchorSpec::Item {
            item: frame,
            at: None,
        })
    }

    /// Engine ADR 1055 — whether what a comment anchor names is still in the
    /// document: the item, or the page.
    fn anchor_target_exists(&self, anchor: &paged_mutate::operation::CommentAnchorSpec) -> bool {
        use paged_mutate::operation::CommentAnchorSpec as A;
        let target = match anchor {
            A::Page { page, .. } => page.as_str(),
            A::Item { item, .. } | A::Region { item, .. } | A::Cell { item, .. } => item.as_str(),
        };
        element_of_id(&self.scene, target).is_some()
            || self
                .scene
                .spreads
                .iter()
                .flat_map(|p| p.spread.pages.iter())
                .any(|pg| pg.self_id.as_deref() == Some(target))
    }

    /// Engine ADR 1055 — the page and the point on it a comment anchor
    /// stands at. A page point is itself; an item is resolved at its
    /// top-left (the anchor's own point is in the item's space); a name that
    /// is a page id, not an item, stands at that page's origin (a module's
    /// address on a page, such as a slide's shape comment).
    fn anchor_page(
        &self,
        anchor: &paged_mutate::operation::CommentAnchorSpec,
    ) -> Option<(String, [f64; 2])> {
        use paged_mutate::operation::CommentAnchorSpec as A;
        let (target, own) = match anchor {
            A::Page { page, at } => return Some((page.clone(), *at)),
            A::Item { item, at } => (item.as_str(), at.unwrap_or([0.0, 0.0])),
            A::Region { item, rect } => (item.as_str(), [rect[0], rect[1]]),
            A::Cell { item, .. } => (item.as_str(), [0.0, 0.0]),
        };
        if let Some(el) = element_of_id(&self.scene, target) {
            let g = self.element_geometry(&[el]).into_iter().next()?;
            let page = g.page_id?;
            // `bounds` is `[top, left, bottom, right]`.
            return Some((
                page.0,
                [g.bounds[1] as f64 + own[0], g.bounds[0] as f64 + own[1]],
            ));
        }
        self.scene
            .spreads
            .iter()
            .flat_map(|p| p.spread.pages.iter())
            .any(|pg| pg.self_id.as_deref() == Some(target))
            .then(|| (target.to_string(), own))
    }

    /// The story, paragraph and index in it of note `note_id`.
    pub(super) fn find_note(&self, note_id: &str) -> Option<(usize, usize, usize)> {
        self.scene.stories.iter().enumerate().find_map(|(si, s)| {
            s.story.paragraphs.iter().enumerate().find_map(|(pi, p)| {
                p.notes
                    .iter()
                    .position(|n| n.id == note_id)
                    .map(|k| (si, pi, k))
            })
        })
    }

    /// Engine ADR 1021 — the hits of `spec` in the document as it stands.
    pub fn find_text(
        &self,
        spec: &paged_wire::FindSpec,
    ) -> Result<Vec<paged_wire::FindHit>, String> {
        let mut hits = crate::find::find(&self.scene, spec)?;
        self.place_find_hits(&mut hits);
        if let Some(replace) = &spec.replace {
            for hit in &mut hits {
                hit.replacement = crate::find::replacement_text(replace, spec.mode, hit).ok();
            }
        }
        Ok(hits)
    }

    /// The hits `f` replaces, in story order, each with its `replacement`;
    /// none when nothing matches. An error is a pattern or a replacement
    /// that cannot be used.
    pub fn hits_to_replace(
        &self,
        f: &paged_wire::FindReplace,
    ) -> Result<Vec<paged_wire::FindHit>, String> {
        let mut hits = crate::find::find(&self.scene, &f.spec)?;
        if let Some(at) = &f.at {
            hits.retain(|h| h.story_id == at.story_id && h.start == at.start);
        }
        if f.eligible_only {
            self.place_find_hits(&mut hits);
            hits.retain(|h| h.skip.is_none());
        }
        if !f.replace_all {
            hits.truncate(1);
        }
        for hit in &mut hits {
            let text = crate::find::replacement_text(&f.replace, f.spec.mode, hit)?;
            hit.replacement = Some(text);
        }
        Ok(hits)
    }

    /// Engine ADR 1021 — `findReplace` as one batch of text edits: per hit,
    /// last first (so no edit moves an offset still to come), the hit's
    /// text deleted, the replacement inserted, and the replacement styled
    /// when asked. Refused when nothing matches or the replacement cannot
    /// be written.
    pub(super) fn lower_find_replace(
        &self,
        f: &paged_wire::FindReplace,
    ) -> Result<Mutation, String> {
        let hits = self
            .hits_to_replace(f)
            .map_err(|e| format!("findReplace: {e}"))?;
        if hits.is_empty() {
            return Err(format!("findReplace: nothing matches {:?}", f.spec.find));
        }
        let mut ops = Vec::with_capacity(hits.len() * 3);
        for hit in hits.into_iter().rev() {
            let text = hit.replacement.unwrap_or_default();
            ops.push(Mutation::DeleteRange {
                story_id: hit.story_id.clone(),
                start: hit.start,
                end: hit.end,
                cell: None,
            });
            if !text.is_empty() {
                ops.push(Mutation::InsertText {
                    story_id: hit.story_id.clone(),
                    offset: hit.start,
                    text: text.clone(),
                    cell: None,
                });
            }
            let chars = text.chars().filter(|c| *c != '\n').count() as u32;
            for (style, scope) in [
                (
                    &f.paragraph_style,
                    paged_mutate::operation::StyleScope::Paragraph,
                ),
                (
                    &f.character_style,
                    paged_mutate::operation::StyleScope::Character,
                ),
            ] {
                if let Some(style) = style {
                    ops.push(Mutation::ApplyStyle {
                        story_id: hit.story_id.clone(),
                        start: hit.char_start,
                        end: hit.char_start + chars,
                        style: style.to_string(),
                        scope,
                        cell: None,
                        paragraph: None,
                    });
                }
            }
        }
        Ok(Mutation::Batch { ops, label: None })
    }

    /// `ConvertNoteToText` (ADR 172): the note's place becomes a space and
    /// its text, its paragraphs the story's, as InDesign 20.0.1 converts
    /// one (`notes-probe`). One `ReplaceStoryParagraphs`: one undo.
    pub(super) fn lower_convert_note_to_text(
        &self,
        note_id: &str,
    ) -> Result<paged_mutate::Operation, crate::channel::WorkerError> {
        let (si, pi, k) =
            self.find_note(note_id)
                .ok_or_else(|| crate::channel::WorkerError::NotImplemented {
                    what: format!("convertNoteToText: no note {note_id}"),
                })?;
        let story = &self.scene.stories[si];
        let mut paragraphs = story.story.paragraphs.clone();
        crate::mutate::convert_note_to_text(&mut paragraphs, pi, k);
        Ok(paged_mutate::Operation::ReplaceStoryParagraphs {
            story_id: story.self_id.clone(),
            paragraphs_json: serde_json::to_string(&paragraphs).expect("paragraphs serialize"),
        })
    }

    pub fn footnotes(&self) -> Vec<crate::channel::FootnoteSummary> {
        use crate::channel::FootnoteSummary;
        let mark = paged_model::FOOTNOTE_REFERENCE_MARKER;
        let options = &self.scene.designmap.footnote_options;
        let laid_out: HashMap<&str, (u32, u32)> = self
            .built()
            .pages
            .iter()
            .enumerate()
            .flat_map(|(pi, p)| {
                p.footnotes
                    .iter()
                    .filter(|f| !f.continued)
                    .filter_map(move |f| {
                        Some((f.footnote_self_id.as_deref()?, (pi as u32, f.number)))
                    })
            })
            .collect();
        let mut out = Vec::new();
        for story in &self.scene.stories {
            let mut start = 0u32;
            for para in &story.story.paragraphs {
                let markers: Vec<u32> = para
                    .runs
                    .iter()
                    .flat_map(|r| r.text.chars())
                    .enumerate()
                    .filter(|(_, c)| *c == mark)
                    .map(|(i, _)| i as u32)
                    .collect();
                let one_each = markers.len() == para.footnotes.len();
                for (k, note) in para.footnotes.iter().enumerate() {
                    let Some(self_id) = note.self_id.clone() else {
                        continue;
                    };
                    let local = if one_each {
                        markers[k]
                    } else {
                        note.anchor.unwrap_or(0)
                    };
                    let text: String = note
                        .paragraphs
                        .iter()
                        .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect::<String>())
                        .collect::<Vec<_>>()
                        .join("\n");
                    let separator = options.separator_text.as_deref().unwrap_or("\t");
                    let text = text.trim_start_matches(mark);
                    let text = text.strip_prefix(separator).unwrap_or(text).to_string();
                    let placed = laid_out.get(self_id.as_str()).copied();
                    out.push(FootnoteSummary {
                        story_id: story.self_id.clone(),
                        offset: start + local,
                        label: placed.map(|(_, n)| options.reference_label(n)),
                        page_index: placed.map(|(p, _)| p),
                        text,
                        self_id,
                    });
                }
                start += para
                    .runs
                    .iter()
                    .map(|r| r.text.chars().count() as u32)
                    .sum::<u32>();
            }
        }
        out
    }

    /// SDK Phase 5 (v1 sweep) — list every `<ConditionSet>` defined.
    /// Backs `documentCollection:conditionSets`.
    pub fn condition_sets(&self) -> Vec<crate::channel::ConditionSetSummary> {
        use crate::channel::ConditionSetSummary;
        self.scene
            .styles
            .condition_sets
            .iter()
            .map(|(self_id, set)| ConditionSetSummary {
                self_id: self_id.clone(),
                name: set.name.clone().unwrap_or_else(|| self_id.clone()),
                conditions: set.conditions.clone(),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every `<ColorGroup>` defined.
    /// Backs `documentCollection:colorGroups`.
    pub fn color_groups(&self) -> Vec<crate::channel::ColorGroupSummary> {
        use crate::channel::ColorGroupSummary;
        self.scene
            .palette
            .color_groups
            .iter()
            .map(|(self_id, group)| ColorGroupSummary {
                self_id: self_id.clone(),
                name: group.name.clone().unwrap_or_else(|| self_id.clone()),
                members: group.members.clone(),
            })
            .collect()
    }

    /// SDK Phase 5 (v1 sweep) — list every `<Condition>` defined
    /// in the document. Backs `documentCollection:conditions` per
    /// `panel-catalog-and-sdk-extension.md` §5.1. The Conditions
    /// panel renders this for inspection. Per-condition visibility
    /// toggle lands when `Operation::SetConditionVisible` ships.
    pub fn conditions(&self) -> Vec<crate::channel::ConditionSummary> {
        use crate::channel::ConditionSummary;
        self.scene
            .styles
            .conditions
            .iter()
            .map(|(self_id, cond)| ConditionSummary {
                self_id: self_id.clone(),
                name: cond.name.clone().unwrap_or_else(|| self_id.clone()),
                visible: cond.visible.unwrap_or(true),
                indicator_method: cond.indicator_method.clone().unwrap_or_default(),
            })
            .collect()
    }

    /// W1.22 (engine gap 22) — list every `<NumberingList>` resource
    /// in the document. Backs `documentCollection:numberingLists`.
    /// The editor's list-definitions surface renders this;
    /// `continue_across_stories` drives cross-story numbering
    /// continuity in the renderer.
    /// Engine ADR 1039 — the `symbols` collection.
    pub fn symbols(&self) -> Vec<crate::channel::SymbolSummary> {
        self.scene
            .symbols
            .iter()
            .map(|d| crate::channel::SymbolSummary {
                id: d.id.clone(),
                name: d.name.clone(),
                revision: d.revision,
                bounds: [d.bounds.top, d.bounds.left, d.bounds.bottom, d.bounds.right],
                nine_slice: d.nine_slice.map(|n| [n.left, n.top, n.right, n.bottom]),
                item_count: d.items.frames_in_order.len() as u32,
                instances: self
                    .scene
                    .spreads
                    .iter()
                    .flat_map(|p| p.spread.instances.iter())
                    .filter(|i| i.symbol == d.id)
                    .filter_map(|i| i.self_id.as_ref().map(|id| format!("instance:{id}")))
                    .collect(),
            })
            .collect()
    }

    pub fn numbering_lists(&self) -> Vec<crate::channel::NumberingListSummary> {
        use crate::channel::NumberingListSummary;
        self.scene
            .styles
            .numbering_lists
            .iter()
            .map(|(self_id, list)| NumberingListSummary {
                self_id: self_id.clone(),
                name: list.name.clone().unwrap_or_else(|| self_id.clone()),
                continue_across_stories: list.continue_across_stories.unwrap_or(false),
                continue_across_documents: list.continue_across_documents.unwrap_or(false),
            })
            .collect()
    }
}
