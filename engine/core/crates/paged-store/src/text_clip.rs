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

use paged_model::Paragraph;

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
