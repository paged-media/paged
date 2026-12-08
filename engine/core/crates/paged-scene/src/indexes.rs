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

//! The document's derived indexes (`frame_for_story`, `text_frame_index`,
//! the heading anchors): rebuilt from the spreads and stories, and the
//! lookups that read them.

use std::collections::HashMap;

use paged_model::TextFrame;

use crate::anchors::{self, Anchor, AnchorId, AnchorKind};
use crate::Document;

impl Document {
    /// Rebuild the derived caches (`frame_for_story`, `text_frame_index`,
    /// `anchors`) purely from the primary `spreads` / `stories` fields.
    ///
    /// Called at the end of [`Document::open`], by the native codec after
    /// deserialize (N1, Approach A) — the caches are `#[serde(skip)]`, so this
    /// is what lets a `Document` reconstruct from native bytes with no IDML
    /// parse — and at the end of every top-level `paged_mutate::apply`, which
    /// is what keeps the caches true of a MUTATED document. Must reproduce
    /// exactly what `open` used to build inline.
    pub fn rebuild_indexes(&mut self) {
        // Engine ADR 1039 — every instance carries its definition's bounds.
        {
            let bounds: HashMap<&str, paged_model::Bounds> = self
                .symbols
                .iter()
                .map(|d| (d.id.as_str(), d.bounds))
                .collect();
            for parsed in &mut self.spreads {
                for inst in &mut parsed.spread.instances {
                    inst.bounds = bounds
                        .get(inst.symbol.as_str())
                        .copied()
                        .unwrap_or(paged_model::Bounds::ZERO);
                }
            }
        }
        self.rebuild_frame_indexes();
        self.rebuild_anchor_table();
    }

    /// The frame-derived half of [`Self::rebuild_indexes`]:
    /// `frame_for_story` and `text_frame_index`.
    pub(crate) fn rebuild_frame_indexes(&mut self) {
        // Rebuilt after every operation, so it stays cheap: positions only,
        // and the maps sized up front (a rehash moves every entry).
        let frames = self
            .spreads
            .iter()
            .map(|s| s.spread.text_frames.len())
            .sum();
        let mut frame_for_story: HashMap<String, (usize, usize)> = HashMap::with_capacity(frames);
        let mut text_frame_index: HashMap<String, (usize, usize)> = HashMap::with_capacity(frames);
        for (spread_idx, parsed) in self.spreads.iter().enumerate() {
            for (frame_idx, frame) in parsed.spread.text_frames.iter().enumerate() {
                if let Some(id) = frame.parent_story.clone() {
                    frame_for_story.insert(id, (spread_idx, frame_idx));
                }
                if let Some(self_id) = frame.self_id.clone() {
                    text_frame_index.insert(self_id, (spread_idx, frame_idx));
                }
            }
        }
        self.frame_for_story = frame_for_story;
        self.text_frame_index = text_frame_index;
    }

    /// The story-derived half of [`Self::rebuild_indexes`].
    fn rebuild_anchor_table(&mut self) {
        // Heading-anchor table (Phase G): heading paragraphs become anchors so
        // the Tier 3 resolver can populate the numbering map for cross-refs /
        // TOC entries. A document uses few paragraph styles over many
        // paragraphs, so each style name is classified once.
        let mut heading: HashMap<&str, bool> = HashMap::new();
        let mut anchors: Vec<Anchor> = Vec::new();
        for parsed_story in &self.stories {
            for (paragraph_index, paragraph) in parsed_story.story.paragraphs.iter().enumerate() {
                let Some(style_name) = paragraph.paragraph_style.as_deref() else {
                    continue;
                };
                if !*heading
                    .entry(style_name)
                    .or_insert_with(|| anchors::paragraph_style_is_heading(style_name))
                {
                    continue;
                }
                let level = anchors::heading_level_from_style(style_name);
                anchors.push(Anchor {
                    id: AnchorId::heading(&parsed_story.self_id, paragraph_index),
                    story_id: parsed_story.self_id.clone(),
                    paragraph_index,
                    kind: AnchorKind::HeadingParagraph { level },
                });
            }
        }
        self.anchors = anchors;
    }

    /// The frame that hosts a story, looked up by the story's
    /// `self_id`. `None` means the story is unplaced — permissible
    /// in IDML.
    pub fn frame_for(&self, story_id: &str) -> Option<&TextFrame> {
        let &(spread_idx, frame_idx) = self.frame_for_story.get(story_id)?;
        self.spreads
            .get(spread_idx)
            .and_then(|s| s.spread.text_frames.get(frame_idx))
            // A position the spreads moved away from since the last
            // rebuild names another frame, or none: never that one.
            .filter(|f| f.parent_story.as_deref() == Some(story_id))
    }

    /// Look up a `TextFrame` by its `Self` id (e.g. `frameA`).
    /// O(1) via the `text_frame_index` map built at open time.
    pub fn text_frame(&self, frame_self_id: &str) -> Option<&TextFrame> {
        let &(spread_idx, frame_idx) = self.text_frame_index.get(frame_self_id)?;
        self.spreads
            .get(spread_idx)
            .and_then(|s| s.spread.text_frames.get(frame_idx))
    }
}

#[cfg(test)]
mod tests {
    use crate::tests::pack_threaded_idml;

    #[test]
    fn frame_for_reads_the_hosting_frame_off_the_spreads() {
        let mut doc = idml_import::import_idml_doc(&pack_threaded_idml()).unwrap();
        macro_rules! host {
            ($story:expr) => {
                doc.frame_for($story).and_then(|f| f.self_id.clone())
            };
        }
        // The last frame in document order that names the story, as before.
        assert_eq!(host!("u10").as_deref(), Some("frameB"));
        // Positional (engine ADR 1350, amendment 1): a write to the frame
        // reads back live, with no copy of it to go stale.
        let (s, f) = doc.frame_for_story["u10"];
        doc.spreads[s].spread.text_frames[f].column_count = Some(3);
        assert_eq!(doc.frame_for("u10").and_then(|f| f.column_count), Some(3));
        // A position the spreads moved away from is never another story's
        // frame; the rebuild finds the story's other one.
        doc.spreads[s].spread.text_frames[f].parent_story = Some("other".to_string());
        assert!(doc.frame_for("u10").is_none());
        doc.rebuild_indexes();
        assert_eq!(host!("u10").as_deref(), Some("frameA"));
        assert_eq!(host!("other").as_deref(), Some("frameB"));
    }
}
