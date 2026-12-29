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

//! The box a handle drag leaves (engine ADR 1518).
//!
//! A handle may be dragged past the opposite side. The box is then on the
//! other side of it, and its edges change places: what is shown and written
//! always runs from its top and left to its bottom and right. What is drawn
//! inside goes with the pointer: a path and the members of a group come out
//! mirrored, as InDesign has them; a frame's content is laid out in the box
//! again and keeps its reading.

use paged_model::{Bounds, PathAnchor};

use crate::gesture::{GestureModifiers, ResizeHandle};

/// The shortest side a handle drag leaves an item that had a longer one, pt.
/// A side of nothing cannot be taken hold of again, and a group scaled to
/// nothing cannot be scaled back.
const SHORTEST_SIDE: f32 = 0.1;

/// `b` from its top and left to its bottom and right.
pub(crate) fn in_order(b: Bounds) -> Bounds {
    Bounds {
        top: b.top.min(b.bottom),
        left: b.left.min(b.right),
        bottom: b.top.max(b.bottom),
        right: b.left.max(b.right),
    }
}

/// Where a drag of `handle` by `delta` takes each edge of `rest`. Alt moves
/// the opposite edges the other way (a resize about the centre), Shift keeps
/// the aspect. An edge dragged past the opposite one has crossed it here
/// (`left > right`): [`in_order`] is the box.
pub(crate) fn resized_edges(
    rest: Bounds,
    handle: ResizeHandle,
    delta: (f32, f32),
    modifiers: GestureModifiers,
) -> Bounds {
    edges_no_shorter(rest, handle, delta, modifiers, SHORTEST_SIDE)
}

fn edges_no_shorter(
    rest: Bounds,
    handle: ResizeHandle,
    (dx, dy): (f32, f32),
    modifiers: GestureModifiers,
    shortest: f32,
) -> Bounds {
    let rest = in_order(rest);
    let across = Side {
        low: rest.left,
        high: rest.right,
        moves_low: handle.moves_west(),
        moves_high: handle.moves_east(),
    };
    let down = Side {
        low: rest.top,
        high: rest.bottom,
        moves_low: handle.moves_north(),
        moves_high: handle.moves_south(),
    };
    let (w, h) = (across.length(), down.length());
    let mut new_w = across.dragged(dx, modifiers.alt);
    let mut new_h = down.dragged(dy, modifiers.alt);
    if modifiers.shift && w > 1e-6 && h > 1e-6 {
        let (by_w, by_h) = (new_w / w, new_h / h);
        let scale = if handle.is_corner() {
            // The axis dragged hardest sets the size, and each axis keeps
            // the side of the fixed corner the pointer is on.
            let hardest_w = (by_w.abs() - 1.0).abs() > (by_h.abs() - 1.0).abs();
            (if hardest_w { by_w } else { by_h }).abs()
        } else if handle.is_horizontal_edge() {
            by_h.abs()
        } else {
            by_w.abs()
        };
        new_w = (w * scale).copysign(new_w);
        new_h = (h * scale).copysign(new_h);
    }
    let (left, right) = across.placed(new_w, modifiers.alt, shortest);
    let (top, bottom) = down.placed(new_h, modifiers.alt, shortest);
    Bounds {
        top,
        left,
        bottom,
        right,
    }
}

/// One axis of a box: its two edges and which of them the handle moves.
struct Side {
    low: f32,
    high: f32,
    moves_low: bool,
    moves_high: bool,
}

impl Side {
    fn length(&self) -> f32 {
        self.high - self.low
    }

    /// The length a drag of `delta` leaves, negative past the opposite edge.
    fn dragged(&self, delta: f32, about_centre: bool) -> f32 {
        let out = match (self.moves_low, self.moves_high) {
            (true, _) => -delta,
            (_, true) => delta,
            _ => 0.0,
        };
        self.length() + if about_centre { out * 2.0 } else { out }
    }

    /// The two edges at `length`: the edge opposite the dragged one stays,
    /// or the centre does.
    fn placed(&self, length: f32, about_centre: bool, shortest: f32) -> (f32, f32) {
        let length = if self.length() > shortest && length.abs() < shortest {
            shortest.copysign(length)
        } else {
            length
        };
        if self.moves_high && !about_centre {
            (self.low, self.low + length)
        } else if self.moves_low && !about_centre {
            (self.high - length, self.high)
        } else if length == self.length() {
            (self.low, self.high)
        } else {
            let centre = (self.low + self.high) * 0.5;
            (centre - length * 0.5, centre + length * 0.5)
        }
    }
}

/// The box and the path a handle drag leaves an item drawn from its path
/// (engine ADR 1302): every point keeps its place relative to the box.
///
/// A straight line may have a box with no height or no width. A corner of
/// it is one of the line's two ends, which goes where it is dragged; the
/// other end stays (or, with Alt, goes the opposite way). The middle of a
/// side has nothing to move there. A line may end up level again.
pub(crate) fn resized_path(
    rest: Bounds,
    anchors: &[PathAnchor],
    handle: ResizeHandle,
    delta: (f32, f32),
    modifiers: GestureModifiers,
) -> (Bounds, Vec<PathAnchor>) {
    let rest = in_order(rest);
    let shortest = if anchors.len() == 2 {
        0.0
    } else {
        SHORTEST_SIDE
    };
    let mut to = edges_no_shorter(rest, handle, delta, modifiers, shortest);
    let flat = |low: f32, high: f32| high - low < 1e-6;
    let (no_width, no_height) = (flat(rest.left, rest.right), flat(rest.top, rest.bottom));
    if !handle.is_corner() {
        if no_width {
            (to.left, to.right) = (rest.left, rest.right);
        }
        if no_height {
            (to.top, to.bottom) = (rest.top, rest.bottom);
        }
    }
    let along = |v: f32, low: f32, high: f32| (v - low) / (high - low);
    let map = |(x, y): (f32, f32)| {
        let across = |v: f32, low: f32, to_low: f32, to_high: f32, high: f32| {
            to_low + along(v, low, high) * (to_high - to_low)
        };
        // How far the point lies towards the dragged end, 0 to 1.
        let towards = |t: f32, moves_low: bool| if moves_low { 1.0 - t } else { t };
        let new_x = if !no_width {
            across(x, rest.left, to.left, to.right, rest.right)
        } else if no_height {
            to.left
        } else {
            let t = towards(along(y, rest.top, rest.bottom), handle.moves_north());
            follow(t, to.left, to.right, handle.moves_west())
        };
        let new_y = if !no_height {
            across(y, rest.top, to.top, to.bottom, rest.bottom)
        } else if no_width {
            to.top
        } else {
            let t = towards(along(x, rest.left, rest.right), handle.moves_west());
            follow(t, to.top, to.bottom, handle.moves_north())
        };
        (new_x, new_y)
    };
    let path = anchors
        .iter()
        .map(|a| PathAnchor {
            anchor: map(a.anchor),
            left: map(a.left),
            right: map(a.right),
        })
        .collect();
    (in_order(to), path)
}

/// `t` of the way from the edge that stays to the one that is dragged.
fn follow(t: f32, low: f32, high: f32, drags_low: bool) -> f32 {
    let (stays, goes) = if drags_low { (high, low) } else { (low, high) };
    stays + t * (goes - stays)
}
