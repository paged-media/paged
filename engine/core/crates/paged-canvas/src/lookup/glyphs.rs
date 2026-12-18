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

//! Glyph coverage (engine ADR 1390): which characters a face cannot set.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::model::CanvasModel;

/// `LookupQuery::GlyphCoverage`'s answer.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GlyphCoverage {
    pub family: String,
    pub style: Option<String>,
    /// A face answered: the asked one or a substitute.
    pub resolved: bool,
    /// The face that answered is not the asked one (the fallback face).
    pub substituted: bool,
    /// The characters it has a glyph for (whitespace and controls count
    /// as covered).
    pub covered: u32,
    /// The characters it has none for, each once, in text order.
    pub missing: Vec<String>,
}

impl CanvasModel {
    pub(crate) fn glyph_coverage(
        &self,
        family: &str,
        style: Option<&str>,
        text: &str,
    ) -> GlyphCoverage {
        let mut out = GlyphCoverage {
            family: family.to_string(),
            style: style.map(str::to_string),
            ..GlyphCoverage::default()
        };
        let Some(face) = self.resolve_face(family, style) else {
            out.missing = distinct(text.chars().filter(|c| needs_glyph(*c)));
            return out;
        };
        out.resolved = true;
        out.substituted = face.substituted;
        let Ok(parsed) = ttf_parser::Face::parse(&face.bytes, 0) else {
            out.missing = distinct(text.chars().filter(|c| needs_glyph(*c)));
            return out;
        };
        let mut missing = Vec::new();
        for ch in text.chars() {
            if !needs_glyph(ch) || parsed.glyph_index(ch).is_some() {
                out.covered += 1;
            } else {
                missing.push(ch);
            }
        }
        out.missing = distinct(missing.into_iter());
        out
    }
}

fn needs_glyph(ch: char) -> bool {
    !(ch.is_whitespace() || ch.is_control())
}

fn distinct(chars: impl Iterator<Item = char>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for ch in chars {
        let s = ch.to_string();
        if !out.contains(&s) {
            out.push(s);
        }
    }
    out
}
