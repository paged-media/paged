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

//! One space for the paths a boolean or an arrangement combines (engine ADR
//! 1504): the FIRST item's own, the space its stored anchors are in. Each
//! other item's path is mapped into it through both items' transforms, so
//! what is combined is what is drawn; results are mapped back once into
//! the item that keeps them. Items that share a transform are not touched.

use paged_geom::affine64::{invert, multiply, Affine64};
use paged_model::PathAnchor;

/// From an item's own space into the shared one, and back.
#[derive(Debug, Clone, Copy)]
pub(super) struct ToShared {
    there: Affine64,
    back: Affine64,
}

fn wide(m: Option<[f32; 6]>) -> Affine64 {
    m.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]).map(f64::from)
}

/// The way from the space of an item with transform `item` into that of the
/// first one, with `first`. `Ok(None)`: they are the same space. `Err`: one
/// of the transforms flattens its item to a line, and has no way back.
pub(super) fn to_shared(
    first: Option<[f32; 6]>,
    item: Option<[f32; 6]>,
) -> Result<Option<ToShared>, &'static str> {
    if wide(first) == wide(item) {
        return Ok(None);
    }
    const FLAT: &str = "a transform flattens the item, so it has no area";
    let there = multiply(&invert(&wide(first)).ok_or(FLAT)?, &wide(item));
    let back = invert(&there).ok_or(FLAT)?;
    Ok(Some(ToShared { there, back }))
}

fn mapped(anchors: &[PathAnchor], m: &Affine64) -> Vec<PathAnchor> {
    let at = |(x, y): (f32, f32)| {
        let (x, y) = (f64::from(x), f64::from(y));
        (
            (m[0] * x + m[2] * y + m[4]) as f32,
            (m[1] * x + m[3] * y + m[5]) as f32,
        )
    };
    anchors
        .iter()
        .map(|a| PathAnchor {
            anchor: at(a.anchor),
            left: at(a.left),
            right: at(a.right),
        })
        .collect()
}

/// `anchors` of the item in the shared space.
pub(super) fn into_shared(way: Option<ToShared>, anchors: Vec<PathAnchor>) -> Vec<PathAnchor> {
    match way {
        Some(w) => mapped(&anchors, &w.there),
        None => anchors,
    }
}

/// A result in the shared space, in the item's own.
pub(super) fn into_own(way: Option<ToShared>, anchors: &[PathAnchor]) -> Vec<PathAnchor> {
    way.map_or_else(|| anchors.to_vec(), |w| mapped(anchors, &w.back))
}
