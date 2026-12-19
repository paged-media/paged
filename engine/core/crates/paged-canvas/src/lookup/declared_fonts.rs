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

//! Engine ADR 1500 — the fonts the document declares: InDesign's font list
//! (`Resources/Fonts.xml` of the IDML it was opened from), each with its
//! style, PostScript name and the status InDesign recorded, for a Fonts
//! panel's Declared tab. A document that did not come from an IDML (or
//! whose IDML has no font list) declares none.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::model::CanvasModel;

/// One declared font of `LookupQuery::DeclaredFonts`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct DeclaredFont {
    pub family: String,
    /// Its style (`Bold Italic`); absent when the list names none.
    pub style: Option<String>,
    pub post_script_name: Option<String>,
    /// What InDesign recorded: `Installed`, `NotAvailable`, `Fauxed`,
    /// `Substituted` or `Unknown`.
    pub status: Option<String>,
    /// `OpenTypeCFF`, `TrueType`, …
    pub font_type: Option<String>,
    /// Whether this editor has the family now: a registered face or one
    /// the host's font sources serve.
    pub available: bool,
}

impl CanvasModel {
    pub(crate) fn declared_fonts(&self) -> Vec<DeclaredFont> {
        let Some(raw) = self
            .source_archive
            .as_ref()
            .and_then(|a| a.entry("Resources/Fonts.xml"))
        else {
            return Vec::new();
        };
        let fonts = idml_import::fonts_xml::parse_fonts_part(raw).unwrap_or_default();
        fonts
            .into_iter()
            .map(|f| {
                let available = self.has_font_family(&f.family);
                DeclaredFont {
                    family: f.family,
                    style: f.style,
                    post_script_name: f.post_script_name,
                    status: f.status,
                    font_type: f.font_type,
                    available,
                }
            })
            .collect()
    }
}
