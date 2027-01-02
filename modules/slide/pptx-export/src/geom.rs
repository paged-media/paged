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

//! Placement and the `a:xfrm` / `a:custGeom` writers: the shared ones of
//! `platform/shared/dml-geom` (`place`), under the names this crate used,
//! and a live preset's.

use paged_model::live_shape::PresetShape;
pub use slide_geom::place::*;

use crate::xml::esc;

/// Where a live preset's box is (engine ADR 1096): its own box `frame`
/// placed by `m` (the element's transform onto the slide), mirrored within
/// the box by the preset's own flips.
pub fn preset_placed(m: &Affine, p: &PresetShape) -> Option<Placed> {
    let [x, y, w, h] = p.frame.map(f64::from);
    let mirror = [
        if p.flip_h { -1.0 } else { 1.0 },
        0.0,
        0.0,
        if p.flip_v { -1.0 } else { 1.0 },
        if p.flip_h { w } else { 0.0 },
        if p.flip_v { h } else { 0.0 },
    ];
    let at = mul(m, &mul(&translate(x, y), &mirror));
    Placed::normalised(at, w, h)
}

/// A preset with its adjust values, as `a:prstGeom`.
pub fn preset_xml(prst: &str, adj: &[(String, String)]) -> String {
    let gds: String = adj
        .iter()
        .map(|(n, f)| format!(r#"<a:gd name="{}" fmla="{}"/>"#, esc(n), esc(f)))
        .collect();
    if gds.is_empty() {
        format!(
            r#"<a:prstGeom prst="{}"><a:avLst/></a:prstGeom>"#,
            esc(prst)
        )
    } else {
        format!(
            r#"<a:prstGeom prst="{}"><a:avLst>{gds}</a:avLst></a:prstGeom>"#,
            esc(prst)
        )
    }
}
