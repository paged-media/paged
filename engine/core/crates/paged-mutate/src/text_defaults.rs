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

//! The document's text defaults (engine ADR 1389): what the text of a new
//! text frame is set in. They live in the document, as a label under
//! [`TEXT_DEFAULTS_KEY`] in the plugins' JSON envelope, so they are saved
//! with it, written by an ordinary undoable label write
//! (`Operation::SetDocumentMetadata`) and read back by every surface. The
//! story a new text frame creates ([`crate::apply`]'s `ensure_story`) takes
//! them: one place, whatever inserted the frame.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// The document label the text defaults are kept under.
pub const TEXT_DEFAULTS_KEY: &str = "x-paged:media.paged.defaults";

/// The document's text defaults: the first paragraph of a new text frame
/// takes `paragraphStyle` and its text `characterStyle` and the face and
/// size; `None` leaves each to the styles.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextDefaults {
    /// A paragraph style's `Self` id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub paragraph_style: Option<String>,
    /// A character style's `Self` id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub character_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub font_style: Option<String>,
    /// Points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub point_size: Option<f32>,
    /// Engine ADR 1395 — the leading in points; `None` is Auto (the
    /// styles' leading).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub leading: Option<f32>,
    /// Engine ADR 1395 — the text columns a new text frame is divided
    /// into; `None` is one, as IDML's default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub text_column_count: Option<u32>,
}

impl TextDefaults {
    /// Nothing is set: new text takes its styles' look.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// The defaults a document's labels hold; empty when it holds none
    /// (or a value that does not read as them).
    #[must_use]
    pub fn read(labels: &[(String, String)]) -> Self {
        labels
            .iter()
            .find(|(k, _)| k == TEXT_DEFAULTS_KEY)
            .and_then(|(_, v)| serde_json::from_str::<serde_json::Value>(v).ok())
            .and_then(|v| v.get("data")?.get("text").cloned())
            .and_then(|t| serde_json::from_value(t).ok())
            .unwrap_or_default()
    }

    /// The label value that keeps these defaults (the plugins' envelope);
    /// `None` for empty defaults: the label is removed.
    #[must_use]
    pub fn envelope(&self) -> Option<String> {
        if self.is_empty() {
            return None;
        }
        Some(serde_json::json!({ "v": 1, "data": { "text": self } }).to_string())
    }

    /// Set a new story's first paragraph and run in the defaults.
    pub fn apply_to(&self, paragraph: &mut paged_model::Paragraph) {
        if let Some(style) = &self.paragraph_style {
            paragraph.paragraph_style = Some(style.clone());
        }
        let Some(run) = paragraph.runs.first_mut() else {
            return;
        };
        if let Some(style) = &self.character_style {
            run.character_style = Some(style.clone());
        }
        if let Some(family) = &self.font_family {
            run.font = Some(family.clone());
        }
        if let Some(style) = &self.font_style {
            run.font_style = Some(style.clone());
        }
        if let Some(size) = self.point_size {
            run.point_size = Some(size);
        }
        if let Some(leading) = self.leading {
            run.leading = Some(leading);
        }
    }

    /// Divide a new text frame into the defaults' text columns.
    pub fn apply_to_frame(&self, frame: &mut paged_model::TextFrame) {
        if let Some(count) = self.text_column_count.filter(|n| *n > 1) {
            frame.column_count = Some(count);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_defaults_round_trip_through_their_label() {
        let d = TextDefaults {
            paragraph_style: Some("ParagraphStyle/Body".into()),
            point_size: Some(11.0),
            leading: Some(14.0),
            text_column_count: Some(2),
            ..TextDefaults::default()
        };
        let value = d.envelope().expect("set defaults keep a label");
        let labels = vec![(TEXT_DEFAULTS_KEY.to_string(), value)];
        assert_eq!(TextDefaults::read(&labels), d);
        assert!(TextDefaults::default().envelope().is_none());
        assert!(TextDefaults::read(&[]).is_empty());
    }
}
