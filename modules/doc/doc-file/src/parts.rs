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

//! What a document that came from Word keeps beside its pages: the Word
//! package under the module's part namespace, and the label on the frame
//! the text starts in that names it.

use docx_skeleton::section_frame_id;
use paged_model::Spread;
use paged_scene::Document;
use serde::{Deserialize, Serialize};

/// The module's part namespace.
pub const PREFIX: &str = "paged/media.paged.doc/";
/// The label on the frame a Word document starts in.
pub const LABEL_KEY: &str = "x-paged:media.paged.doc";

/// The label's data.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    /// The Word package's part below [`PREFIX`].
    pub part: String,
    /// The cached lowering of an edited package.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lowered: Option<String>,
    /// Lowered story blocks (the outline's count).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocks: Option<usize>,
    /// The stories the document is in, in section order. A document placed
    /// in another has none: its text is its frame's own story.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sections: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    /// How the document was lowered (ADR 029); on when it does not say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mid_page_columns: Option<bool>,
    /// Each native table has a paragraph of its own (absent on documents
    /// opened before 2026-10-25, whose text after a table continued in the
    /// table's paragraph).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_paragraphs: Option<bool>,
    /// The document carries the faces the Word file embeds (engine ADR
    /// 1535); absent on documents opened before it did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub carries_fonts: Option<bool>,
    /// What another version of the module keeps here.
    #[serde(flatten)]
    pub other: serde_json::Map<String, serde_json::Value>,
}

/// The envelope a label's data travels in.
#[derive(Serialize, Deserialize)]
struct Envelope<T> {
    v: u32,
    data: T,
}

impl Label {
    /// The label's text.
    pub fn text(&self) -> String {
        let label = serde_json::to_string(&Envelope { v: 1, data: self });
        paged_fmt::json::ascii(&label.unwrap_or_default())
    }

    pub fn parse(text: &str) -> Option<Label> {
        serde_json::from_str::<Envelope<Label>>(text)
            .ok()
            .map(|e| e.data)
    }

    /// The Word package's part in the container.
    pub fn source_part(&self) -> String {
        format!("{PREFIX}{}", self.part)
    }

    /// Put the label on the item `frame` of `spread`.
    pub fn put(&self, spread: &mut Spread, frame: &str) {
        let labels = spread.labels.entry(frame.to_string()).or_default();
        labels.retain(|(k, _)| k != LABEL_KEY);
        labels.push((LABEL_KEY.to_string(), self.text()));
    }
}

/// A Word document in a Paged document: the one it is, or one placed in it.
#[derive(Debug, Clone, PartialEq)]
pub struct WordDocument {
    /// The frame that names it.
    pub frame: String,
    pub label: Label,
    /// The stories its text is in, in section order.
    pub stories: Vec<String>,
}

impl WordDocument {
    /// It is placed in the document, not the document itself: its label names
    /// no story, or (before 2026-12) its one, in a frame of the document's.
    pub fn is_placed(&self) -> bool {
        let sections = self.label.sections.as_ref();
        sections.is_none_or(|s| s.len() == 1 && self.frame != section_frame_id(0))
    }

    /// The Word documents in `doc`: the one it was opened from first, then
    /// the placed ones in page order.
    pub fn all(doc: &Document) -> Vec<WordDocument> {
        let mut out = Vec::new();
        for s in &doc.spreads {
            for f in &s.spread.text_frames {
                let label = f.self_id.as_deref().and_then(|frame| {
                    let labels = s.spread.labels.get(frame)?;
                    let (_, text) = labels.iter().find(|(k, _)| k == LABEL_KEY)?;
                    Some((frame, Label::parse(text)?))
                });
                let Some((frame, label)) = label else {
                    continue;
                };
                let own = || f.parent_story.iter().cloned().collect();
                out.push(WordDocument {
                    frame: frame.to_string(),
                    stories: label.sections.clone().unwrap_or_else(own),
                    label,
                });
            }
        }
        out.sort_by_key(WordDocument::is_placed);
        out
    }
}
