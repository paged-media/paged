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

//! Engine ADR 1394 — a style's export tagging, as InDesign's Export
//! Tagging writes it (`<StyleExportTagMap ExportType ExportTag
//! ExportClass>`): the tag an export maps the style's text to.

use serde::{Deserialize, Serialize};

/// One `<StyleExportTagMap>`: for export `export_type` (`EPUB`, which is
/// EPUB and HTML, or `PDF`), the tag (`em`, `Span`; empty: the exporter's
/// default) and an EPUB/HTML class.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExportTagMap {
    pub export_type: String,
    pub tag: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub class: Option<String>,
}
