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

//! A group's extent on its spread: the union of its members' boxes, each
//! through its own transform (which composes the group's), a clip group's
//! its clipping path's (engine ADR 1010). What the inspector reads as a
//! group's bounds and what a group's own text wrap keeps text out of
//! (engine ADR 1395).

use crate::{Bounds, FrameRef, Spread};

/// The axis-aligned box of `b` through `m` (none: `b` itself).
pub fn transformed_aabb(b: Bounds, m: Option<[f32; 6]>) -> Bounds {
    let Some(m) = m else {
        return b;
    };
    let corners = [
        crate::affine::apply(&m, b.left, b.top),
        crate::affine::apply(&m, b.right, b.top),
        crate::affine::apply(&m, b.right, b.bottom),
        crate::affine::apply(&m, b.left, b.bottom),
    ];
    let mut out = Bounds {
        top: f32::INFINITY,
        left: f32::INFINITY,
        bottom: f32::NEG_INFINITY,
        right: f32::NEG_INFINITY,
    };
    for (x, y) in corners {
        out.left = out.left.min(x);
        out.right = out.right.max(x);
        out.top = out.top.min(y);
        out.bottom = out.bottom.max(y);
    }
    out
}

fn leaf_box(spread: &Spread, r: FrameRef) -> Option<Bounds> {
    let (bounds, it) = match r {
        FrameRef::TextFrame(i) => spread
            .text_frames
            .get(i)
            .map(|f| (f.bounds, f.item_transform)),
        FrameRef::Rectangle(i) => spread
            .rectangles
            .get(i)
            .map(|f| (f.bounds, f.item_transform)),
        FrameRef::Oval(i) => spread.ovals.get(i).map(|f| (f.bounds, f.item_transform)),
        FrameRef::GraphicLine(i) => spread
            .graphic_lines
            .get(i)
            .map(|f| (f.bounds, f.item_transform)),
        FrameRef::Polygon(i) => spread.polygons.get(i).map(|f| (f.bounds, f.item_transform)),
        FrameRef::Instance(i) => spread
            .instances
            .get(i)
            .map(|f| (f.bounds, Some(f.item_transform))),
        FrameRef::Group(_) => None,
    }?;
    Some(transformed_aabb(bounds, it))
}

fn walk(spread: &Spread, gi: usize, acc: &mut Option<Bounds>) {
    let Some(group) = spread.groups.get(gi) else {
        return;
    };
    let clip = group.clip_member();
    let members: &[FrameRef] = match &clip {
        Some(c) => std::slice::from_ref(c),
        None => &group.members,
    };
    for m in members {
        match *m {
            FrameRef::Group(child) => walk(spread, child, acc),
            leaf => {
                if let Some(b) = leaf_box(spread, leaf) {
                    *acc = Some(match acc.take() {
                        Some(a) => Bounds {
                            left: a.left.min(b.left),
                            top: a.top.min(b.top),
                            right: a.right.max(b.right),
                            bottom: a.bottom.max(b.bottom),
                        },
                        None => b,
                    });
                }
            }
        }
    }
}

/// The spread-space box of group `gi` of `spread`; `None` for a group with
/// no member that has one.
pub fn group_union_aabb(spread: &Spread, gi: usize) -> Option<Bounds> {
    let mut acc = None;
    walk(spread, gi, &mut acc);
    acc
}
