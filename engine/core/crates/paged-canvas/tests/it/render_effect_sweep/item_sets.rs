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

//! The operations on a set of page items (engine ADR 1528) in the sweep: each
//! moves, sizes, restacks or removes what is drawn.

use super::*;
use paged_wire::item_ops as sets;

/// Two overlapping rectangles of different size, the second on top.
fn two(m: &mut CanvasModel) -> Vec<ElementId> {
    [(400.0, 300.0, 460.0, 380.0), (420.0, 320.0, 500.0, 420.0)]
        .map(|b| ElementId::Rectangle(add_rect(m, b)))
        .to_vec()
}

pub(super) fn item_set_cases(c: &mut Vec<Case>) {
    c.push(paints("AlignItems", "geometry", |m| {
        Mutation::AlignItems(sets::AlignItems {
            items: two(m),
            align: sets::AlignKind::Left,
            to: sets::AlignTo::Selection,
            key: None,
            spacing: None,
        })
    }));
    c.push(paints("TransformItems", "geometry", |m| {
        Mutation::TransformItems(sets::TransformItems {
            items: two(m),
            change: sets::ItemChange {
                rotate: Some(30.0),
                ..Default::default()
            },
            about: Some(sets::ReferencePoint::Box(sets::BoxAnchor::CenterAnchor)),
            each: false,
            random: None,
        })
    }));
    c.push(paints("ResizeItems", "geometry", |m| {
        Mutation::ResizeItems(sets::ResizeItems {
            items: two(m),
            width: Some(30.0),
            height: None,
            anchor: None,
        })
    }));
    c.push(paints("ArrangeItems", "geometry", |m| {
        let first = two(m).remove(0);
        Mutation::ArrangeItems {
            items: vec![first],
            to: paged_mutate::ZOrderTarget::Front,
        }
    }));
    c.push(paints("DeleteItems", "geometry", |m| {
        Mutation::DeleteItems { items: two(m) }
    }));
}
