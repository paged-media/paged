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

//! `cutPathAt` (engine ADR 1529): where a path is cut, and the operations
//! that cut it. The lookup `pathCut` answers the same place beforehand.

use paged_model::PathAnchor;
use paged_mutate::kurbo_kernel::nearest_point_on_path;
use paged_mutate::path_math::split_segment_de_casteljau;
use paged_mutate::PathPointRole;
use paged_wire::composite_ops::CutPathAt;

use super::*;

/// Where a path is cut.
struct Cut {
    /// On the page the point was given on.
    at: [f32; 2],
    ops: Vec<Mutation>,
}

/// The anchors `start..end` a contour of `path` holds, and whether it is open.
fn contour_of(path: &crate::channel::PathAnchorsResult, index: usize) -> (usize, usize, bool) {
    let starts = match path.subpath_starts.is_empty() {
        true => &[0][..],
        false => &path.subpath_starts[..],
    };
    let k = starts.partition_point(|s| *s as usize <= index).max(1) - 1;
    let end = starts
        .get(k + 1)
        .map_or(path.anchors.len(), |s| *s as usize);
    let open = path.subpath_open.get(k).copied().unwrap_or(false);
    (starts[k] as usize, end, open)
}

impl CanvasModel {
    pub(super) fn cut_path_at(&self, c: &CutPathAt) -> Ops {
        self.path_cut(c).map(|cut| cut.ops)
    }

    /// The point `c` would cut its path at, on the page its own is on; None
    /// where it cuts nothing.
    pub(crate) fn path_cut_point(&self, c: &CutPathAt) -> Option<[f32; 2]> {
        self.path_cut(c).ok().map(|cut| cut.at)
    }

    fn path_cut(&self, c: &CutPathAt) -> Result<Cut, String> {
        let id = c.item.raw_id();
        let refuse = |why: &str| Err(format!("cutPathAt: {id}: {why}"));
        if !matches!(
            c.item,
            ElementId::Polygon(_)
                | ElementId::Rectangle(_)
                | ElementId::TextFrame(_)
                | ElementId::GraphicLine(_)
        ) {
            return refuse("only the path of a shape, a line or a frame can be cut");
        }
        let Some(path) = self.path_anchors(&c.item) else {
            return refuse("it has no path");
        };
        let tolerance = c.tolerance.unwrap_or(1.0);
        if !(tolerance > 0.0 && tolerance.is_finite()) {
            return refuse("tolerance is a distance above nothing");
        }
        // From the page the point is on to the item's, both on one spread.
        let (mut sx, mut sy) = (0.0, 0.0);
        if let Some(page) = &c.page {
            let spread = self
                .page_of(page)
                .and_then(|(spread, ..)| spread.self_id.as_ref());
            if spread.is_none() || spread != path.spread_id.as_ref() {
                return refuse(&format!("{} is no page of its spread", page.0));
            }
            let from = self.page(page).map_or((0.0, 0.0), |p| p.spread_origin);
            let [x, y] = path.page_origin.unwrap_or_default();
            (sx, sy) = (from.0 - x, from.1 - y);
        }
        // Into the path's own space, the tolerance with it.
        let to_page = path
            .item_transform
            .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let [a, b, cc, d, tx, ty] = to_page;
        let det = a * d - b * cc;
        if det == 0.0 || !det.is_finite() {
            return refuse("it is squeezed to nothing");
        }
        let (dx, dy) = (c.point[0] + sx - tx, c.point[1] + sy - ty);
        let point = ((d * dx - cc * dy) / det, (a * dy - b * dx) / det);
        let reach = tolerance / det.abs().sqrt();
        let on_page = |x: f32, y: f32| [a * x + cc * y + tx - sx, b * x + d * y + ty - sy];

        // An anchor in reach is cut where it is.
        let near = path
            .anchors
            .iter()
            .enumerate()
            .map(|(i, p)| (i, (p.anchor[0] - point.0).hypot(p.anchor[1] - point.1)))
            .min_by(|(_, x), (_, y)| x.total_cmp(y))
            .filter(|(_, far)| *far <= reach);
        if let Some((i, _)) = near {
            let (start, end, open) = contour_of(&path, i);
            if open && (i == start || i + 1 == end) {
                return refuse("the point is an end of the path");
            }
            let [x, y] = path.anchors[i].anchor;
            return Ok(Cut {
                at: on_page(x, y),
                ops: vec![Mutation::PathOpenAt {
                    element_id: c.item.clone(),
                    index: i as u32,
                }],
            });
        }

        // Anywhere else on a segment: a new anchor there, the curve as it
        // was, and the cut at it.
        let anchors: Vec<PathAnchor> = path
            .anchors
            .iter()
            .map(|p| PathAnchor {
                anchor: p.anchor.into(),
                left: p.left.into(),
                right: p.right.into(),
            })
            .collect();
        let starts: Vec<usize> = path.subpath_starts.iter().map(|s| *s as usize).collect();
        let hit = nearest_point_on_path(&anchors, &starts, &path.subpath_open, point)
            .filter(|hit| hit.distance <= reach);
        let Some(hit) = hit else {
            return refuse("the point is not on its path");
        };
        let (from, to) = (&anchors[hit.seg_start], &anchors[hit.seg_end]);
        let split = split_segment_de_casteljau(
            from.anchor.into(),
            from.right.into(),
            to.left.into(),
            to.anchor.into(),
            hit.t,
        );
        let (_, end, _) = contour_of(&path, hit.seg_start);
        // The segment that closes a contour: the new anchor is its last, and
        // stays in it when another one follows.
        let closing = hit.seg_end <= hit.seg_start;
        let index = if closing { end } else { hit.seg_start + 1 };
        let set = |index: usize, role, position| Mutation::PathPointSet {
            element_id: c.item.clone(),
            index: index as u32,
            role,
            position,
        };
        let [x, y] = split.mid_anchor;
        Ok(Cut {
            at: on_page(x, y),
            ops: vec![
                set(hit.seg_start, PathPointRole::Right, split.start_right),
                set(hit.seg_end, PathPointRole::Left, split.end_left),
                Mutation::PathPointInsert {
                    element_id: c.item.clone(),
                    index: index as u32,
                    anchor: PathAnchorSpec {
                        anchor: split.mid_anchor,
                        left: split.mid_left,
                        right: split.mid_right,
                    },
                    prev_subpath_starts: (closing && end < anchors.len()).then(|| {
                        path.subpath_starts
                            .iter()
                            .map(|s| s + u32::from(*s as usize >= end))
                            .collect()
                    }),
                },
                Mutation::PathOpenAt {
                    element_id: c.item.clone(),
                    index: index as u32,
                },
            ],
        })
    }
}
