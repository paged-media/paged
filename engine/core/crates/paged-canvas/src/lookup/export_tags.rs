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

//! Engine ADR 1394 — the export tags the styles map to (InDesign's Export
//! Tagging): a paragraph style's PDF tag and a character style's tags, by
//! export type, for an Export Tagging panel. `setStyleExportTag` writes
//! them.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::model::CanvasModel;

/// One style's export tag of `LookupQuery::ExportTags`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StyleExportTag {
    /// The style, by its object-model address
    /// (`style:character/CharacterStyle/Emph`), and its name.
    pub style: String,
    pub name: String,
    /// `PDF` or `EPUB` (EPUB and HTML).
    pub export_type: String,
    /// The tag (`H1`, `em`); absent: the exporter's default.
    pub tag: Option<String>,
    /// An EPUB/HTML class; absent: none.
    pub class: Option<String>,
}

impl CanvasModel {
    pub(crate) fn export_tags(&self) -> Vec<StyleExportTag> {
        use paged_wire::{Address, StyleFamily};
        let styles = &self.scene.styles;
        let address = |family, id: &str| {
            Address::Style {
                family,
                id: id.to_string(),
            }
            .to_string()
        };
        let mut out: Vec<StyleExportTag> = Vec::new();
        let mut paragraphs: Vec<_> = styles.paragraph_styles.values().collect();
        paragraphs.sort_by(|a, b| a.self_id.cmp(&b.self_id));
        for p in paragraphs {
            out.push(StyleExportTag {
                style: address(StyleFamily::Paragraph, &p.self_id),
                name: p.name.clone().unwrap_or_else(|| p.self_id.clone()),
                export_type: "PDF".to_string(),
                tag: p.pdf_export_tag.clone(),
                class: None,
            });
        }
        let mut characters: Vec<_> = styles.character_styles.values().collect();
        characters.sort_by(|a, b| a.self_id.cmp(&b.self_id));
        for c in characters {
            for t in &c.export_tags {
                out.push(StyleExportTag {
                    style: address(StyleFamily::Character, &c.self_id),
                    name: c.name.clone().unwrap_or_else(|| c.self_id.clone()),
                    export_type: t.export_type.clone(),
                    tag: (!t.tag.is_empty()).then(|| t.tag.clone()),
                    class: t.class.clone().filter(|c| !c.is_empty()),
                });
            }
        }
        out
    }
}
