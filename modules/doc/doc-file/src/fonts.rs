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

//! The faces a Word document embeds (doc ADR 626): what the report lists,
//! and the ones the document may use.

use docx_import::fonts::EmbeddedFaces;
use paged_store::fonts::CarriedFace;
use serde::Serialize;

/// One embedded face: a style of a typeface the document embeds.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FaceReport {
    /// The typeface the document's text names.
    pub family: String,
    /// `Regular`, `Bold`, `Italic` or `Bold Italic` (a run's `FontStyle`).
    pub style: String,
    pub part: String,
    /// `editable` (the document uses it), or why it is not used:
    /// `previewAndPrint`, `restricted`, `bitmapOnly`, `sitesOnly`,
    /// `unreadable`, `missing`.
    #[serde(rename = "use")]
    pub use_: &'static str,
    /// OS/2 `fsType` (the embedding permissions), when the part was read.
    pub fs_type: Option<u16>,
    /// The face holds only the glyphs the document uses.
    pub subset: bool,
}

/// The embedded faces.
#[derive(Debug, Default)]
pub struct Fonts {
    pub faces: Vec<FaceReport>,
    /// The faces an editable document may use.
    pub usable: Vec<CarriedFace>,
    /// One line per face not used.
    pub diagnostics: Vec<String>,
}

impl From<EmbeddedFaces> for Fonts {
    fn from(read: EmbeddedFaces) -> Fonts {
        let mut fonts = Fonts {
            diagnostics: read.diagnostics,
            ..Fonts::default()
        };
        for f in read.faces {
            let use_ = f.use_.name();
            if let Some(sfnt) = f.sfnt.filter(|b| use_ == "editable" && !b.is_empty()) {
                fonts.usable.push(CarriedFace {
                    family: f.typeface.clone(),
                    style: Some(f.style.to_string()),
                    bytes: sfnt.into(),
                });
            }
            fonts.faces.push(FaceReport {
                family: f.typeface,
                style: f.style.to_string(),
                part: f.part,
                use_,
                fs_type: f.fs_type,
                subset: f.subset,
            });
        }
        fonts
    }
}
