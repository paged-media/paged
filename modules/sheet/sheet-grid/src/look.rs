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

//! What a grid in a document takes from it: how the document's own styles
//! and swatches look now, as the page shows them.

use std::collections::HashMap;

/// A paragraph or character style of the document, as far as cells show it.
#[derive(serde::Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct StyleLook {
    pub family: Option<String>,
    /// The face's name, as `Bold Italic`.
    pub style: Option<String>,
    pub size_pt: Option<f64>,
    /// `#RRGGBB`.
    pub color: Option<String>,
}

/// The document's styles and swatches the cells name, by their ids.
#[derive(serde::Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DocumentLook {
    pub styles: HashMap<String, StyleLook>,
    /// The colour each swatch shows, `#RRGGBB`.
    pub swatches: HashMap<String, String>,
}
