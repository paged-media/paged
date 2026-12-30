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

//! The formatting of a text copy as JSON (engine ADR 1517).
//!
//! Written and read here, beside the native model part, because a paragraph
//! is read by a few hundred kilobytes of code: from the same bytes, in the
//! same crate, the engine holds that reader once.

use paged_model::{CharacterRun, Paragraph};

/// What a copy of text carries besides its letters.
#[derive(serde::Serialize, serde::Deserialize)]
pub struct TextClip {
    /// The copied paragraphs' attributes, their runs cut to what was copied.
    pub paragraphs: Vec<Paragraph>,
    /// For each, whether the copy holds the paragraph's end: the paragraph
    /// as a whole goes with it, not only its letters.
    pub whole: Vec<bool>,
}

impl TextClip {
    /// The text of `paragraphs` between two places, each a paragraph and a
    /// byte in it, and its formatting.
    pub fn cut(
        paragraphs: &[Paragraph],
        (first, from): (usize, usize),
        (last, to): (usize, usize),
    ) -> (String, Self) {
        let mut text = String::new();
        let mut clip = TextClip {
            paragraphs: Vec::new(),
            whole: Vec::new(),
        };
        for (i, p) in paragraphs.iter().enumerate().take(last + 1).skip(first) {
            let lo = if i == first { from } else { 0 };
            let hi = if i == last { to } else { usize::MAX };
            let mut runs = Vec::new();
            let mut at = 0usize;
            for r in &p.runs {
                let (a, b) = (lo.max(at), hi.min(at + r.text.len()));
                if a < b {
                    let part = &r.text[a - at..b - at];
                    text.push_str(part);
                    runs.push(formatted(r, part));
                }
                at += r.text.len();
            }
            if i < last {
                text.push('\n');
            }
            let bare = Paragraph {
                runs,
                ..Default::default()
            };
            clip.paragraphs.push(attributes_onto(p, bare));
            // The last one's end is copied when all of it is.
            clip.whole.push(i < last || (lo == 0 && to == at));
        }
        (text, clip)
    }

    /// All of `paragraphs`.
    pub fn of(paragraphs: &[Paragraph]) -> (String, Self) {
        let last = paragraphs.len().saturating_sub(1);
        let len = |p: &Paragraph| p.runs.iter().map(|r| r.text.len()).sum();
        let end = paragraphs.last().map_or(0, len);
        Self::cut(paragraphs, (0, 0), (last, end))
    }

    pub fn to_json(&self) -> Option<String> {
        String::from_utf8(serde_json::to_vec(self).ok()?).ok()
    }

    /// `Err` says why `json` is no text copy.
    pub fn from_json(json: &str) -> Result<Self, String> {
        let clip: Self = serde_json::from_slice(json.as_bytes()).map_err(|e| e.to_string())?;
        if clip.paragraphs.len() != clip.whole.len() {
            return Err("it does not say where its paragraphs end".to_string());
        }
        Ok(clip)
    }
}

/// `run`'s formatting on `text`, without what makes it that one run: a
/// field, a tracked change, a comment, a content control, a link.
fn formatted(run: &CharacterRun, text: &str) -> CharacterRun {
    CharacterRun {
        text: text.to_string(),
        text_variable: None,
        placeholder: None,
        field: None,
        revision: None,
        format_change: None,
        comments: Vec::new(),
        control: None,
        hyperlink_source: None,
        labels: Default::default(),
        ..run.clone()
    }
}

/// `from`'s attributes on `on`'s content: its letters, and what stands in
/// or beside them.
pub fn attributes_onto(from: &Paragraph, on: Paragraph) -> Paragraph {
    Paragraph {
        runs: on.runs,
        anchored_frames: on.anchored_frames,
        anchored_frame_offsets: on.anchored_frame_offsets,
        table: on.table,
        table_anchor: on.table_anchor,
        footnotes: on.footnotes,
        endnote_references: on.endnote_references,
        endnote_ranges: on.endnote_ranges,
        notes: on.notes,
        tracked_deletions: on.tracked_deletions,
        index_markers: on.index_markers,
        toc: on.toc,
        mark_revision: on.mark_revision,
        props_change: on.props_change,
        equations: on.equations,
        ..from.clone()
    }
}
