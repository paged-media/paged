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

//! A tagged PDF's structure: the element name and the standard role a
//! paragraph's style gives it.

/// The structure-element name InDesign gives a paragraph in a tagged PDF:
/// its style's name with every character but an ASCII letter or digit
/// turned into `_` (`$ID/[No paragraph style]` → `_No_paragraph_style_`;
/// measured, InDesign 20.0.1, `tagged-pdf-probe` / `tagged-styles-probe`).
pub fn structure_name(style_name: &str) -> String {
    let name = style_name.strip_prefix("$ID/").unwrap_or(style_name);
    name.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

/// The standard type a style's PDF export tag role-maps to: a heading
/// level or `P`. Anything else is written as `P`, as InDesign 20.0.1 wrote
/// a style tagged `Artifact` (`tagged-styles-probe`).
pub fn structure_role(pdf_export_tag: Option<&str>) -> &'static str {
    match pdf_export_tag {
        Some("H") => "H",
        Some("H1") => "H1",
        Some("H2") => "H2",
        Some("H3") => "H3",
        Some("H4") => "H4",
        Some("H5") => "H5",
        Some("H6") => "H6",
        _ => "P",
    }
}
