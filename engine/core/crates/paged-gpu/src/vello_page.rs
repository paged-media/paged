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

//! A page on its paper, as the GPU lane shows it beside its neighbours
//! (engine ADR 1306; ADR 1011, amendment 2).

use paged_compose::PageJoins;
use vello::kurbo::{self, Shape as _};
use vello::peniko::{Color, Fill};
use vello::Scene;

/// A page's `content` on its paper, with the page edge when `border`,
/// cut to `extent` when the artwork reaches past it.
///
/// Where the page touches a neighbour there is no edge (the page edge
/// belongs to the spread's outline), and the two meet without a seam at
/// any zoom: the page drawn first runs on under the other
/// ([`crate::screen::JOIN_OVERLAP_PT`], its paper too), and the one drawn
/// last, paper and artwork in one layer, is cut at the trim once.
pub(crate) fn screen_page(
    width_pt: f32,
    height_pt: f32,
    joins: PageJoins,
    border: bool,
    extent: crate::screen::ScreenExtent,
    content: &Scene,
) -> Scene {
    let mut scene = Scene::new();
    let (w, h) = (width_pt as f64, height_pt as f64);
    let [x0, y0, x1, y1] = extent.edges().map(f64::from);
    let mut clip = kurbo::Rect::new(x0, y0, x1, y1);
    // Cut at the trim where the page lies over its neighbour; the edges it
    // keeps leave room for the page edge's outer half.
    let over = |join: Option<paged_compose::PageJoin>| join.is_some_and(|j| j.over);
    let lies_over = over(joins.left) || over(joins.right);
    if lies_over {
        clip = clip.inflate(1.0, 1.0);
        if over(joins.left) {
            clip.x0 = 0.0;
        }
        if over(joins.right) {
            clip.x1 = w;
        }
    }
    let push = |scene: &mut Scene| {
        scene.push_clip_layer(Fill::NonZero, kurbo::Affine::IDENTITY, &clip);
    };
    if lies_over {
        push(&mut scene);
    }
    let mut paper = kurbo::BezPath::new();
    let mut sheet = |r: kurbo::Rect| paper.extend(r.path_elements(0.1));
    sheet(kurbo::Rect::new(0.0, 0.0, w, h));
    let under = crate::screen::JOIN_OVERLAP_PT as f64;
    if let Some(j) = joins.left {
        sheet(kurbo::Rect::new(-under, j.top as f64, 0.0, j.bottom as f64));
    }
    if let Some(j) = joins.right {
        sheet(kurbo::Rect::new(
            w,
            j.top as f64,
            w + under,
            j.bottom as f64,
        ));
    }
    scene.fill(
        Fill::NonZero,
        kurbo::Affine::IDENTITY,
        Color::from_rgba8(255, 255, 255, 255),
        None,
        &paper,
    );
    if border {
        scene.stroke(
            &kurbo::Stroke::new(1.0),
            kurbo::Affine::IDENTITY,
            Color::from_rgba8(180, 180, 180, 255),
            None,
            &page_edge(w, h, joins),
        );
    }
    let cut = extent.clipped && !lies_over;
    if cut {
        push(&mut scene);
    }
    scene.append(content, None);
    if cut || lies_over {
        scene.pop_layer();
    }
    scene
}

/// The outline of a page where no neighbour stands against it.
fn page_edge(w: f64, h: f64, joins: PageJoins) -> kurbo::BezPath {
    // The part of a joined side above (below) the neighbour is still an edge.
    let above = |x: f64, j: paged_compose::PageJoin| (x, (j.top as f64).min(h));
    let below = |x: f64, j: paged_compose::PageJoin| (x, (j.bottom as f64).max(0.0));
    let top = joins.left.map(|j| above(0.0, j)).into_iter();
    let top = top.chain([(0.0, 0.0), (w, 0.0)]);
    let top = top.chain(joins.right.map(|j| above(w, j)));
    let bottom = joins.right.map(|j| below(w, j)).into_iter();
    let bottom = bottom.chain([(w, h), (0.0, h)]);
    let bottom = bottom.chain(joins.left.map(|j| below(0.0, j)));
    let mut path = kurbo::BezPath::new();
    let mut run = |points: &mut dyn Iterator<Item = (f64, f64)>| {
        for (i, p) in points.enumerate() {
            match i {
                0 => path.move_to(p),
                _ => path.line_to(p),
            }
        }
    };
    match (joins.left, joins.right) {
        (None, None) => return kurbo::Rect::new(0.0, 0.0, w, h).to_path(0.1),
        (Some(_), None) => run(&mut top.chain(bottom)),
        (None, Some(_)) => run(&mut bottom.chain(top)),
        (Some(_), Some(_)) => {
            run(&mut { top });
            run(&mut { bottom });
        }
    }
    path
}
