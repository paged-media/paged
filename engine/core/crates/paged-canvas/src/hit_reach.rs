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

//! How near to an item a click may land and still take it (engine ADR 1518,
//! the interaction specification's `UXI-HND-001`).
//!
//! An item is hit inside its box. A horizontal or vertical line has a box
//! with no height or width, and a hairline rule hardly any: nobody hits
//! those. An item thinner than the reach is taken from this far to either
//! side of its middle, in screen px at any zoom. Everything thicker is hit
//! as it is drawn.

use paged_model::Bounds;

use crate::CanvasModel;

/// The reach, CSS px to either side.
const REACH_PX: f32 = 4.0;

impl CanvasModel {
    /// The scale (CSS px per pt) the document is on screen at. A press tells
    /// it, and so does every frame the canvas draws.
    pub fn set_view_scale(&mut self, scale: f32) {
        if scale.is_finite() && scale > 0.0 {
            self.view_scale = Some(scale);
        }
    }

    /// The reach in points at the view's scale. None on screen, no reach: a
    /// reader without a view asks for exact hits.
    pub(crate) fn hit_reach(&self) -> f32 {
        self.view_scale.map_or(0.0, |scale| REACH_PX / scale)
    }
}

/// `b` with each side at least `half` away from its middle.
pub(crate) fn at_least(b: Bounds, half: f32) -> Bounds {
    grown(b, half, half)
}

/// `b` (an item's own space, placed by `m`) grown where it is thinner than
/// `reach` points of the page to either side.
pub(crate) fn within_reach(b: Bounds, m: Option<[f32; 6]>, reach: f32) -> Bounds {
    if reach <= 0.0 {
        return b;
    }
    let [a, b1, c, d, ..] = m.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let own = |length: f32| if length > 1e-6 { reach / length } else { 0.0 };
    grown(b, own(a.hypot(b1)), own(c.hypot(d)))
}

fn grown(b: Bounds, half_x: f32, half_y: f32) -> Bounds {
    let x = (half_x - (b.right - b.left).abs() * 0.5).max(0.0);
    let y = (half_y - (b.bottom - b.top).abs() * 0.5).max(0.0);
    Bounds {
        top: b.top - y,
        left: b.left - x,
        bottom: b.bottom + y,
        right: b.right + x,
    }
}
