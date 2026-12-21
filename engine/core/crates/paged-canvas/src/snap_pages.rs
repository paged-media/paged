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

//! The pages a snap looks at (engine ADR 1011, amendment 2).
//!
//! The pages of every spread share one coordinate space, so a place alone
//! does not name a page: an item is looked for on the pages of its own
//! spread. One that lies across the spine meets the lines of both pages.

use crate::gesture::NodeSnapshot;
use crate::snap::PageInfo;
use crate::CanvasModel;

impl CanvasModel {
    /// Every page with what a drag snaps to on it.
    pub(crate) fn snap_pages(&self) -> Vec<PageInfo> {
        // Build a page_id → (vertical_guides, horizontal_guides)
        // lookup once per gesture tick. Walks each parsed spread,
        // bucketing each guide by its `page_index` into the
        // spread's pages. Plan-2 §8.3.
        let mut guides_by_page: std::collections::HashMap<String, (Vec<f32>, Vec<f32>)> =
            std::collections::HashMap::new();
        for parsed in &self.scene.spreads {
            let pages = &parsed.spread.pages;
            for g in &parsed.spread.guides {
                // A guide of the spread snaps on each of its pages.
                for (i, at) in g.on_pages(pages) {
                    let Some(sid) = pages[i].self_id.clone() else {
                        continue;
                    };
                    let entry = guides_by_page.entry(sid).or_default();
                    match g.orientation {
                        paged_model::GuideOrientation::Vertical => entry.0.push(at),
                        paged_model::GuideOrientation::Horizontal => entry.1.push(at),
                    }
                }
            }
        }
        let mut margins_by_page: std::collections::HashMap<&str, &paged_model::MarginPreference> =
            std::collections::HashMap::new();
        let mut spread_of: std::collections::HashMap<&str, usize> =
            std::collections::HashMap::new();
        for (i, parsed) in self.scene.spreads.iter().enumerate() {
            let ids = parsed
                .spread
                .pages
                .iter()
                .filter_map(|p| p.self_id.as_deref());
            spread_of.extend(ids.map(|id| (id, i)));
            for (pid, m) in &parsed.spread.page_margins {
                margins_by_page.insert(pid.as_str(), m);
            }
        }
        self.built
            .pages
            .iter()
            .map(|p| {
                let (vertical_guides, horizontal_guides) = guides_by_page
                    .get(p.id.as_str())
                    .cloned()
                    .unwrap_or_default();
                PageInfo {
                    page_id: p.id.clone(),
                    width_pt: p.width_pt,
                    height_pt: p.height_pt,
                    spread_origin: p.spread_origin,
                    spread: spread_of.get(p.id.as_str()).map_or(usize::MAX, |i| *i),
                    vertical_guides,
                    horizontal_guides,
                    margins: margins_by_page
                        .get(p.id.as_str())
                        .map(|m| crate::snap_point::margin_lines(m, p.width_pt, p.height_pt))
                        .unwrap_or_default(),
                }
            })
            .collect()
    }
}

pub(crate) fn host_page_for_snapshot(snap: &NodeSnapshot, pages: &[PageInfo]) -> Option<PageInfo> {
    page_at(pages, snap.spread, centre(&snapshot_aabb_in_spread(snap))).cloned()
}

/// The centre of a `[top, left, bottom, right]` box.
fn centre(b: &[f32; 4]) -> (f32, f32) {
    ((b[1] + b[3]) * 0.5, (b[0] + b[2]) * 0.5)
}

/// The page of `spread` that holds a point in spread coordinates.
pub(crate) fn page_at(pages: &[PageInfo], spread: usize, at: (f32, f32)) -> Option<&PageInfo> {
    pages.iter().find(|p| {
        p.spread == spread
            && at.0 >= p.spread_origin.0
            && at.0 <= p.spread_origin.0 + p.width_pt
            && at.1 >= p.spread_origin.1
            && at.1 <= p.spread_origin.1 + p.height_pt
    })
}

/// The pages whose lines an item meets with its box at `moved`
/// (`[top, left, bottom, right]`, spread coordinates): the pages of its
/// spread it lies on, so one across the spine meets both pages' lines, the
/// page under its centre first. An item over no page keeps the lines of the
/// page it started on.
pub(crate) fn pages_met<'a>(
    snap: &NodeSnapshot,
    moved: [f32; 4],
    pages: &'a [PageInfo],
) -> Vec<&'a PageInfo> {
    let [top, left, bottom, right] = moved;
    let mut met: Vec<&PageInfo> = pages
        .iter()
        .filter(|p| {
            let (x, y) = p.spread_origin;
            p.spread == snap.spread
                && left < x + p.width_pt
                && right > x
                && top < y + p.height_pt
                && bottom > y
        })
        .collect();
    if let Some(home) = page_at(pages, snap.spread, centre(&moved)) {
        met.sort_by_key(|p| p.page_id != home.page_id);
    }
    if met.is_empty() {
        met.extend(page_at(
            pages,
            snap.spread,
            centre(&snapshot_aabb_in_spread(snap)),
        ));
    }
    met
}

/// [`pages_met`] by an item moved whole by `(dx, dy)`.
pub(crate) fn pages_met_by_move<'a>(
    snap: &NodeSnapshot,
    (dx, dy): (f32, f32),
    pages: &'a [PageInfo],
) -> Vec<&'a PageInfo> {
    let [t, l, b, r] = snapshot_aabb_in_spread(snap);
    pages_met(snap, [t + dy, l + dx, b + dy, r + dx], pages)
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct AabbPt {
    pub top: f32,
    pub left: f32,
    pub bottom: f32,
    pub right: f32,
}

/// Phase H — single-member AABB in page-local pt for a known host
/// page. Per-member companion to `union_aabb_in_page`.
pub(crate) fn snapshot_aabb_in_page(snap: &NodeSnapshot, host_page: &PageInfo) -> AabbPt {
    let [t, l, b, r] = snapshot_aabb_in_spread(snap);
    AabbPt {
        top: t - host_page.spread_origin.1,
        left: l - host_page.spread_origin.0,
        bottom: b - host_page.spread_origin.1,
        right: r - host_page.spread_origin.0,
    }
}

pub(crate) fn union_aabb_in_page(
    snapshots: &[NodeSnapshot],
    host_page: &PageInfo,
) -> Option<AabbPt> {
    let (mut min_x, mut max_x, mut min_y, mut max_y) = (
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::INFINITY,
        f32::NEG_INFINITY,
    );
    for snap in snapshots {
        let [t, l, b, r] = snapshot_aabb_in_spread(snap);
        let l = l - host_page.spread_origin.0;
        let r = r - host_page.spread_origin.0;
        let t = t - host_page.spread_origin.1;
        let b = b - host_page.spread_origin.1;
        min_x = min_x.min(l);
        max_x = max_x.max(r);
        min_y = min_y.min(t);
        max_y = max_y.max(b);
    }
    if !min_x.is_finite() {
        return None;
    }
    Some(AabbPt {
        top: min_y,
        left: min_x,
        bottom: max_y,
        right: max_x,
    })
}

pub(crate) fn snapshot_aabb_in_spread(snap: &NodeSnapshot) -> [f32; 4] {
    let b = snap.bounds;
    let m = snap
        .item_transform
        .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let corners = [
        paged_geom::affine::apply(&m, b.left, b.top),
        paged_geom::affine::apply(&m, b.right, b.top),
        paged_geom::affine::apply(&m, b.right, b.bottom),
        paged_geom::affine::apply(&m, b.left, b.bottom),
    ];
    let mut min_x = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for (x, y) in corners {
        min_x = min_x.min(x);
        max_x = max_x.max(x);
        min_y = min_y.min(y);
        max_y = max_y.max(y);
    }
    [min_y, min_x, max_y, max_x]
}
