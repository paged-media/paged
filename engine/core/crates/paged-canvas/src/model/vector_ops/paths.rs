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

//! The drawing operations on paths: turning one round, averaging ends,
//! compound paths, converting shapes and text to paths, cutting, erasing,
//! joining, building shapes and pulling a path at a point.

use paged_geom::planar;
use paged_model::PathAnchor;
use paged_mutate::kurbo_kernel::nearest_point_on_path;
use paged_mutate::PathPointRole;
use paged_vector_ops::path::{box_of, dist, grown, in_table, map, scale_of, walked};
use paged_vector_ops::{compound, cut, erase, join, locate, reshape, shapes};
use paged_wire::vector_ops::{
    BuildShapes, CutPathsAlong, ErasePathsAlong, JoinPathsAlong, ReshapePath,
};

use super::*;

/// A distance from a payload: `given`, or `otherwise`; an error for one that
/// is no distance.
fn distance(op: &str, what: &str, given: Option<f32>, otherwise: f32) -> Result<f64, String> {
    let d = given.unwrap_or(otherwise);
    if d > 0.0 && d.is_finite() {
        Ok(f64::from(d))
    } else {
        Err(format!("{op}: {what} is a distance above nothing"))
    }
}

fn anchors_of(table: &Table) -> (Vec<PathAnchor>, Vec<usize>, Vec<bool>) {
    let (starts, open) = contour_lists(table);
    (
        table.nodes.iter().map(PathAnchor::from).collect(),
        starts,
        open,
    )
}

/// Why nothing was done: the reasons found, or `otherwise`.
fn refused(op: &str, why: Vec<String>, otherwise: &str) -> String {
    match why.is_empty() {
        true => format!("{op}: {otherwise}"),
        false => format!("{op}: {}", why.join("; ")),
    }
}

impl CanvasModel {
    pub(super) fn reverse_path(&self, items: &[ElementId]) -> Ops {
        let mut ops = Vec::new();
        for id in items {
            let Some(path) = self.path_anchors(id).filter(|p| p.anchors.len() >= 2) else {
                continue;
            };
            if matches!(id, ElementId::Oval(_)) {
                continue;
            }
            let Some(drawn) = self.drawn(id) else {
                continue;
            };
            // Its open contours stay open and its box is the same box.
            let turned = drawn.table.reversed();
            ops.push(set(
                id,
                PropertyPath::FramePath,
                Value::FramePath {
                    anchors: specs(&turned.nodes),
                    subpath_starts: path.subpath_starts.iter().map(|s| *s as usize).collect(),
                    subpath_open: None,
                },
            ));
        }
        if ops.is_empty() {
            return Err("reversePath: no item has a path to turn round".to_string());
        }
        Ok(ops)
    }

    /// The two ends an average works on: one path's own, or the nearest pair
    /// of two paths.
    pub(super) fn average_endpoints(&self, items: &[ElementId]) -> Ops {
        const OP: &str = "averageEndpoints";
        let paths = self.drawn_together(OP, items)?;
        let ends = |d: &Drawn| -> Result<[usize; 2], String> {
            match d.table.contours()[..] {
                [c] if c.open => Ok([c.from, c.to - 1]),
                _ => Err(format!("{OP}: {}: it is not one open path", d.id.raw_id())),
            }
        };
        let at = |d: &Drawn, i: usize| map(&d.to_spread, d.table.nodes[i].anchor);
        let pair = match &paths[..] {
            [one] => {
                let [a, b] = ends(one)?;
                [(one, a), (one, b)]
            }
            [one, two] => {
                let (a, b) = (ends(one)?, ends(two)?);
                let pairs = a.iter().flat_map(|i| b.iter().map(move |j| (*i, *j)));
                let far = |(i, j): &(usize, usize)| dist(at(one, *i), at(two, *j));
                let (i, j) = pairs
                    .min_by(|x, y| far(x).total_cmp(&far(y)))
                    .ok_or("averageEndpoints: no ends")?;
                [(one, i), (two, j)]
            }
            _ => return Err(format!("{OP}: takes one or two open paths")),
        };
        let [a, b] = pair.map(|(d, i)| at(d, i));
        let middle = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
        pair.iter()
            .map(|(d, i)| {
                let own = invert(&d.to_spread)
                    .ok_or_else(|| format!("{OP}: {}: it is squeezed to nothing", d.id.raw_id()))?;
                Ok(Mutation::PathPointSet {
                    element_id: d.id.clone(),
                    index: *i as u32,
                    role: PathPointRole::Anchor,
                    position: narrow(map(&own, middle)),
                })
            })
            .collect()
    }

    /// The first item becomes the compound path and the others go into it. A
    /// text frame among them stays: its text would go with it.
    pub(super) fn make_compound_path(&self, items: &[ElementId]) -> Ops {
        const OP: &str = "makeCompoundPath";
        let shapes = items.iter().filter(|id| is_shape(id));
        let paths = self.drawn_together(OP, &shapes.cloned().collect::<Vec<_>>())?;
        let [kept, others @ ..] = &paths[..] else {
            return Err(format!("{OP}: takes two or more paths"));
        };
        if others.is_empty() {
            return Err(format!("{OP}: takes two or more paths"));
        }
        let ids: Vec<ElementId> = paths.iter().map(|d| d.id.clone()).collect();
        let back = self.topmost_first(&ids).pop();
        let back = paths.iter().position(|d| Some(&d.id) == back.as_ref());
        let on_spread: Vec<Table> = paths
            .iter()
            .map(|d| compound::closed(&d.on_spread()))
            .collect();
        let made = kept
            .own(&compound::made(&on_spread, back.unwrap_or(0)))
            .ok_or_else(|| format!("{OP}: {}: it is squeezed to nothing", kept.id.raw_id()))?;
        let mut ops = match kept.id {
            ElementId::Oval(_) => vec![split(&kept.id, &[made])],
            _ => rewritten(&kept.id, &made),
        };
        ops.extend(others.iter().map(|d| deleted(&d.id)));
        Ok(ops)
    }

    pub(super) fn release_compound_path(&self, items: &[ElementId]) -> Ops {
        let mut ops = Vec::new();
        for id in items.iter().filter(|id| is_shape(id)) {
            let parts = self.drawn(id).map(|d| compound::parts(&d.table));
            if let Some(parts) = parts.filter(|p| p.len() > 1) {
                ops.push(split(id, &parts));
            }
        }
        if ops.is_empty() {
            return Err("releaseCompoundPath: no item is a compound path".to_string());
        }
        Ok(ops)
    }

    /// An ellipse becomes a polygon, and a frame without anchors gets the
    /// ones it is drawn with.
    pub(super) fn convert_to_path(&self, items: &[ElementId]) -> Ops {
        let mut ops = Vec::new();
        for id in items {
            let bare = matches!(id, ElementId::Rectangle(_) | ElementId::TextFrame(_))
                && self.path_anchors(id).is_some_and(|p| p.anchors.is_empty());
            let Some(drawn) = self.drawn(id) else {
                return Err(format!("convertToPath: {}: it has no path", id.raw_id()));
            };
            if matches!(id, ElementId::Oval(_)) {
                ops.push(split(id, &[drawn.table]));
            } else if bare {
                ops.extend(rewritten(id, &drawn.table));
            }
        }
        Ok(ops)
    }

    pub(super) fn create_outlines(&self, items: &[ElementId]) -> Ops {
        const OP: &str = "createOutlines";
        let frames: Vec<&ElementId> = items
            .iter()
            .filter(|id| matches!(id, ElementId::TextFrame(_)))
            .collect();
        if frames.is_empty() {
            return Err(format!("{OP}: takes text frames"));
        }
        let mut draft = Draft::new("outline");
        let mut gone = Vec::new();
        for frame in &frames {
            let Some(text) = self.text_outlines(frame) else {
                return Err(format!(
                    "{OP}: {}: its text could not be drawn as paths",
                    frame.raw_id()
                ));
            };
            let loss = if text.overset {
                Some("some of the text does not fit its frame".to_string())
            } else if text.thread.iter().any(|f| !frames.contains(&f)) {
                Some("the text runs on into frames that are not converted with it".to_string())
            } else {
                match text.skipped_glyphs {
                    0 => None,
                    1 => Some("1 letter has a stroke or a gradient".to_string()),
                    n => Some(format!("{n} letters have a stroke or a gradient")),
                }
            };
            if let Some(loss) = loss {
                return Err(format!("{OP}: {}: {loss}", frame.raw_id()));
            }
            let (_, origin) = self.place_of_page(OP, &text.page_id)?;
            let mut made = Vec::new();
            for run in &text.runs {
                let table = Table {
                    nodes: run
                        .anchors
                        .iter()
                        .map(|a| Node {
                            anchor: wide(a.anchor),
                            left: wide(a.left),
                            right: wide(a.right),
                        })
                        .collect(),
                    starts: run.subpath_starts.iter().map(|s| *s as usize).collect(),
                    open: Vec::new(),
                };
                if table.contours().is_empty() {
                    continue;
                }
                let fill = draft.ink(self, run.rgb, run.cmyk);
                let on_spread = table.map(&[1.0, 0.0, 0.0, 1.0, origin[0], origin[1]]);
                let id = draft.insert(&text.page_id, origin, &on_spread);
                draft.paint(&id, Some(fill), None);
                made.push(id);
            }
            if made.is_empty() {
                continue;
            }
            draft.group(made);
            gone.push(deleted(frame));
        }
        if gone.is_empty() {
            return Err(format!("{OP}: there is no text to convert"));
        }
        draft.ops.extend(gone);
        Ok(draft.ops)
    }

    pub(super) fn cut_paths_along(&self, c: &CutPathsAlong) -> Ops {
        const OP: &str = "cutPathsAlong";
        let (spread, line) = self.line_on(OP, &c.page, &c.line, 2)?;
        let reach = box_of(line.iter().copied()).ok_or("cutPathsAlong: no line")?;
        let (mut ops, mut why) = (Vec::new(), Vec::new());
        for d in self.along(spread, &c.items, reach) {
            let mut no = |reason: &str| {
                if !c.items.is_empty() {
                    why.push(format!("{}: {reason}", d.id.raw_id()));
                }
            };
            if !is_shape(&d.id) {
                no("a text frame's story cannot be split");
                continue;
            }
            if d.table.contours().iter().any(|c| c.open) {
                no("an open path is cut with cutPathAt");
                continue;
            }
            let Some(own) = invert(&d.to_spread) else {
                no("it is squeezed to nothing");
                continue;
            };
            let line: Vec<P> = line.iter().map(|p| map(&own, *p)).collect();
            match cut::pieces(&d.table, &line) {
                // One piece is a nick, not a cut.
                Ok(pieces) if pieces.len() > 1 => ops.push(split(&d.id, &pieces)),
                Ok(_) => {}
                Err(reason) => no(&reason),
            }
        }
        if ops.is_empty() {
            return Err(refused(OP, why, "the line divides no closed path"));
        }
        Ok(ops)
    }

    pub(super) fn erase_paths_along(&self, e: &ErasePathsAlong) -> Ops {
        const OP: &str = "erasePathsAlong";
        let (spread, brush) = self.line_on(OP, &e.page, &e.line, 1)?;
        let radius = distance(OP, "width", e.width, 4.0)? / 2.0;
        let reach = box_of(brush.iter().copied()).ok_or("erasePathsAlong: no line")?;
        let (mut ops, mut gone) = (Vec::new(), Vec::new());
        for d in self.along(spread, &e.items, grown(reach, radius)) {
            // Which contour of a compound path a piece belongs to is not
            // something an eraser can say.
            let &[contour] = &d.table.contours()[..] else {
                continue;
            };
            let Some(own) = invert(&d.to_spread).filter(|_| is_shape(&d.id)) else {
                continue;
            };
            let brush: Vec<P> = brush.iter().map(|p| map(&own, *p)).collect();
            let radius = radius / scale_of(&d.to_spread);
            match erase::erased(&d.table.nodes, !contour.open, &brush, radius) {
                Some(left) if left.is_empty() => gone.push(deleted(&d.id)),
                Some(left) => {
                    let pieces: Vec<Table> = left
                        .into_iter()
                        .map(|run| Table::of_run(run, true))
                        .collect();
                    ops.push(split(&d.id, &pieces));
                }
                None => {}
            }
        }
        ops.extend(gone);
        if ops.is_empty() {
            return Err(format!("{OP}: the brush passes over no path"));
        }
        Ok(ops)
    }

    pub(super) fn join_paths_along(&self, j: &JoinPathsAlong) -> Ops {
        const OP: &str = "joinPathsAlong";
        let (spread, scrub) = self.line_on(OP, &j.page, &j.line, 1)?;
        let tolerance = distance(OP, "tolerance", j.tolerance, 4.0)?;
        let reach = box_of(scrub.iter().copied()).ok_or("joinPathsAlong: no line")?;
        let paths: Vec<Drawn> = self
            .along(spread, &j.items, grown(reach, tolerance))
            .into_iter()
            .filter(|d| is_shape(&d.id) && matches!(d.table.contours()[..], [c] if c.open))
            .collect();
        if paths.is_empty() {
            return Err(format!("{OP}: the scrub is over no open path"));
        }
        let runs: Vec<Vec<Node>> = paths.iter().map(|d| d.on_spread().nodes).collect();
        let (a, b, joined) = match join::join(&runs, &scrub, tolerance) {
            None => {
                return Err(format!(
                    "{OP}: the scrub crosses no gap between two ends and no crossing"
                ))
            }
            Some(join::Join::Close { path }) => {
                return Ok(vec![Mutation::ClosePath {
                    element_id: paths[path].id.clone(),
                    subpath: Some(0),
                }])
            }
            Some(join::Join::Two { a, b, path }) => (a, b, path),
        };
        let kept = &paths[a];
        let own = kept
            .own(&joined)
            .ok_or_else(|| format!("{OP}: {}: it is squeezed to nothing", kept.id.raw_id()))?;
        let mut ops = rewritten(&kept.id, &own);
        ops.push(deleted(&paths[b].id));
        Ok(ops)
    }

    pub(super) fn build_shapes(&self, b: &BuildShapes) -> Ops {
        const OP: &str = "buildShapes";
        let closed = |id: &&ElementId| is_shape(id) && !matches!(id, ElementId::GraphicLine(_));
        if let Some(other) = b.items.iter().find(|id| !closed(id)) {
            return Err(format!(
                "{OP}: {}: it is not a closed shape",
                other.raw_id()
            ));
        }
        let items = self.topmost_first(&b.items);
        let shapes_there = self.drawn_together(OP, &items)?;
        let Some(top) = shapes_there.first() else {
            return Err(format!("{OP}: takes the shapes to build from"));
        };
        let nodes: Vec<_> = items.iter().map(element_to_node_id).collect();
        let inputs: Vec<_> = paged_mutate::apply::arrangement_paths(self.scene(), &nodes)
            .map_err(|(i, why)| format!("{OP}: {}: {why}", items[i].raw_id()))?
            .into_iter()
            .map(|(anchors, starts, _)| (anchors, starts))
            .collect();
        let found = planar::build_arrangement(&inputs).map_err(|e| format!("{OP}: {e}"))?;
        // The regions are in the topmost shape's own space, its line is on
        // its page.
        let mut crossed: Vec<usize> = Vec::new();
        for id in &b.regions {
            let i = found.faces.iter().position(|f| f.id == *id);
            crossed.push(i.ok_or_else(|| format!("{OP}: no region {id}"))?);
        }
        if !b.line.is_empty() {
            let at = self.element_geometry(&items[..1]).pop();
            let [x, y] = wide(at.and_then(|g| g.page_origin).unwrap_or_default());
            let own = invert(&top.to_spread)
                .ok_or_else(|| format!("{OP}: {}: it is squeezed to nothing", top.id.raw_id()))?;
            let regions: Vec<Table> = found.faces.iter().map(cut::face_table).collect();
            let line: Vec<P> = b.line.iter().map(|p| wide(*p)).collect();
            for p in walked(&line, 1.0) {
                let p = map(&own, [p[0] + x, p[1] + y]);
                crossed.extend(regions.iter().position(|r| in_table(p, r)));
            }
        }
        let signatures: Vec<Vec<usize>> = found.faces.iter().map(|f| f.signature.clone()).collect();
        let plan = shapes::build(items.len(), &signatures, &crossed, b.remove)
            .ok_or_else(|| format!("{OP}: the gesture crosses no region of the shapes"))?;
        let united = plan.united.as_ref().map(|(owner, regions)| {
            let ids: Vec<&str> = regions
                .iter()
                .map(|i| found.faces[*i].id.as_str())
                .collect();
            let (anchors, starts) = found.union_of(&ids);
            let union = Table {
                nodes: anchors.iter().map(Node::from).collect(),
                open: vec![false; starts.len()],
                starts,
            };
            (*owner, compound::oriented_for_holes(&union))
        });
        let (mut ops, mut gone) = (Vec::new(), Vec::new());
        for (i, (shape, pieces)) in shapes_there.iter().zip(&plan.pieces).enumerate() {
            let Some(pieces) = pieces else { continue };
            let mut tables: Vec<Table> = Vec::new();
            if let Some((_, union)) = united.as_ref().filter(|(owner, _)| *owner == i) {
                tables.push(union.clone());
            }
            let faces = pieces.iter().map(|f| cut::face_table(&found.faces[*f]));
            tables.extend(faces.map(|t| compound::oriented_for_holes(&t)));
            if tables.is_empty() {
                gone.push(deleted(&shape.id));
                continue;
            }
            let own: Option<Vec<Table>> = tables
                .iter()
                .map(|t| shape.own(&t.map(&top.to_spread)))
                .collect();
            let own = own
                .ok_or_else(|| format!("{OP}: {}: it is squeezed to nothing", shape.id.raw_id()))?;
            ops.push(split(&shape.id, &own));
        }
        ops.extend(gone);
        Ok(ops)
    }

    pub(super) fn reshape_path(&self, r: &ReshapePath) -> Ops {
        const OP: &str = "reshapePath";
        let refuse = |why: &str| Err(format!("{OP}: {}: {why}", r.item.raw_id()));
        let radius = distance(OP, "radius", r.radius, 72.0)?;
        let tolerance = distance(OP, "tolerance", r.tolerance, 2.0)?;
        let Some(d) = self.drawn(&r.item).filter(|d| is_shape(&d.id)) else {
            return refuse("it has no path");
        };
        let at = self.element_geometry(std::slice::from_ref(&r.item)).pop();
        let [x, y] = wide(at.and_then(|g| g.page_origin).unwrap_or_default());
        let Some(own) = invert(&d.to_spread) else {
            return refuse("it is squeezed to nothing");
        };
        let [point, to] = [r.point, r.to].map(|p| {
            let p = wide(p);
            map(&own, [p[0] + x, p[1] + y])
        });
        let scale = scale_of(&d.to_spread);
        let Some((table, index)) = with_anchor(&d.table, point, tolerance / scale) else {
            return refuse("the point is on no anchor or segment of it");
        };
        let by = [to[0] - point[0], to[1] - point[1]];
        if by == [0.0, 0.0] && table.nodes.len() == d.table.nodes.len() {
            return Ok(Vec::new());
        }
        let shaped = reshape::reshaped(&table, index, by, radius / scale);
        Ok(match r.item {
            ElementId::Oval(_) => vec![split(&r.item, &[shaped])],
            _ => rewritten(&r.item, &shaped),
        })
    }
}

/// `table` with an anchor at `point`: the nearest one in reach, or a new one
/// on the nearest segment, its curve as it was.
fn with_anchor(table: &Table, point: P, reach: f64) -> Option<(Table, usize)> {
    let far = |n: &Node| dist(n.anchor, point);
    let nearest = (0..table.nodes.len())
        .min_by(|a, b| far(&table.nodes[*a]).total_cmp(&far(&table.nodes[*b])))?;
    if far(&table.nodes[nearest]) <= reach {
        return Some((table.clone(), nearest));
    }
    let (anchors, starts, open) = anchors_of(table);
    let hit = nearest_point_on_path(&anchors, &starts, &open, (point[0] as f32, point[1] as f32))
        .filter(|hit| f64::from(hit.distance) <= reach)?;
    let (from, to) = (table.nodes[hit.seg_start], table.nodes[hit.seg_end]);
    let whole = [from.anchor, from.right, to.left, to.anchor];
    let (before, after) = locate::split(whole, f64::from(hit.t));
    let mut out = table.clone();
    out.nodes[hit.seg_start].right = before[1];
    out.nodes[hit.seg_end].left = after[2];
    let index = hit.seg_start + 1;
    out.nodes.insert(
        index,
        Node {
            anchor: before[3],
            left: before[2],
            right: after[1],
        },
    );
    for s in &mut out.starts {
        *s += usize::from(*s >= index);
    }
    Some((out, index))
}
