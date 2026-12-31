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

//! What the drawing tools draw from numbers or along a line (engine ADR
//! 1555): arcs, spirals, grids, flares, brush strokes and the eraser's.

use paged_mutate::operation::{EffectEntrySpec, EffectKind, PathAnchorSpec, PathfinderKind};
use paged_mutate::operation::{GradientFeatherSpec, GradientFeatherStopSpec};
use paged_mutate::{PropertyPath, Value};
use paged_vector_ops::along::translate;
use paged_vector_ops::nib::{self, Nib};
use paged_vector_ops::parametric::{self, Flare};
use paged_vector_ops::path::{box_of, boxes_meet, flatten, grown};
use paged_vector_ops::{Node, Table};
use paged_wire::paint_ops::{
    EraseStroke, InsertArc, InsertFlare, InsertPolarGrid, InsertRectGrid, InsertSpiral, PaintStroke,
};
use paged_wire::Mutation;

use super::envelope::stacked_on;
use super::{is_shape, set, wide, Draft, Ops, BLACK};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;
use crate::PageId;

/// What a brush or an eraser is wide when nobody says.
const BRUSH: f32 = 6.0;
const PAPER: &str = "Color/Paper";

pub(super) fn node(a: &PathAnchorSpec) -> Node {
    Node {
        anchor: wide(a.anchor),
        left: wide(a.left),
        right: wide(a.right),
    }
}

impl CanvasModel {
    pub(super) fn insert_arc(&self, a: &InsertArc) -> Ops {
        let [start, sweep] = [a.start.unwrap_or(0.0), a.sweep.unwrap_or(270.0)];
        let angle = |v: f32| f64::from(v).to_radians();
        let drawn = parametric::arc(
            wide(a.center),
            wide(a.radii),
            angle(start),
            angle(sweep),
            a.closed,
        );
        self.drawn_shapes("insertArc", &a.page, drawn.into_iter().collect())
    }

    pub(super) fn insert_spiral(&self, s: &InsertSpiral) -> Ops {
        let drawn = parametric::spiral(
            wide(s.center),
            f64::from(s.radius),
            f64::from(s.decay.unwrap_or(0.8)),
            f64::from(s.turns.unwrap_or(3.0)),
            s.segments.unwrap_or(8),
        );
        self.drawn_shapes("insertSpiral", &s.page, drawn.into_iter().collect())
    }

    pub(super) fn insert_rect_grid(&self, g: &InsertRectGrid) -> Ops {
        let [top, left, bottom, right] = g.bounds;
        let size = wide([right - left, bottom - top]);
        let (rows, columns) = (g.rows.unwrap_or(4), g.columns.unwrap_or(4));
        let lines = parametric::grid(wide([left, top]), size, rows, columns);
        self.drawn_shapes("insertRectGrid", &g.page, lines)
    }

    pub(super) fn insert_polar_grid(&self, g: &InsertPolarGrid) -> Ops {
        let (rings, spokes) = (g.rings.unwrap_or(3), g.spokes.unwrap_or(6));
        let lines = parametric::polar_grid(wide(g.center), f64::from(g.radius), rings, spokes);
        self.drawn_shapes("insertPolarGrid", &g.page, lines)
    }

    /// `shapes` of a page as a drawing tool draws them.
    fn drawn_shapes(&self, op: &str, page: &PageId, shapes: Vec<Table>) -> Ops {
        if shapes.is_empty() {
            return Err(format!("{op}: these numbers draw nothing"));
        }
        let (_, origin) = self.place_of_page(op, page)?;
        let mut draft = Draft::new("shape");
        for shape in &shapes {
            draft.shape(self, page, origin, &shape.map(&translate(origin)));
        }
        Ok(draft.ops)
    }

    pub(super) fn insert_flare(&self, f: &InsertFlare) -> Ops {
        let (_, origin) = self.place_of_page("insertFlare", &f.page)?;
        let or = |v: Option<f32>, otherwise: f32| f64::from(v.unwrap_or(otherwise));
        let parts = parametric::flare(&Flare {
            centre: wide(f.center),
            radius: or(f.radius, 12.0).abs().max(0.5),
            halo: or(f.halo, 3.0),
            rays: f.rays.unwrap_or(15),
            ray_length: or(f.ray_length, 90.0),
            rings: f.rings.unwrap_or(10),
            end: wide(f.end),
            ring_radius: or(f.ring_radius, 18.0),
        });
        let paper = || Some(PAPER.to_string());
        let opacity = |v| (PropertyPath::FrameOpacity, Value::Length(Some(v)));
        let mut draft = Draft::new("flare");
        let mut all = Vec::new();
        let mut add = |t: &Table, line: bool, more: Vec<(PropertyPath, Value)>| {
            let id = draft.insert(&f.page, origin, &t.map(&translate(origin)));
            let (fill, stroke) = if line {
                (None, paper())
            } else {
                (paper(), None)
            };
            draft.paint(&id, fill, stroke);
            let more = more.into_iter().map(|(path, value)| set(&id, path, value));
            draft.ops.extend(more);
            all.push(id);
        };
        add(
            &parts.halo,
            false,
            vec![(PropertyPath::FrameGradientFeather, fading())],
        );
        for ray in &parts.rays {
            let thin = (PropertyPath::FrameStrokeWeight, Value::Length(Some(0.5)));
            add(ray, true, vec![thin, opacity(60.0)]);
        }
        for ring in &parts.rings {
            add(ring, false, vec![opacity(25.0)]);
        }
        add(&parts.centre, false, Vec::new());
        draft.group(all);
        Ok(draft.ops)
    }

    pub(super) fn paint_stroke(&self, p: &PaintStroke) -> Ops {
        let op = "paintStroke";
        let run = line_of(op, &p.anchors)?;
        let nib = p.nib.clone().unwrap_or_default();
        let nib = Nib {
            size: f64::from(nib.size.unwrap_or(BRUSH)),
            angle: f64::from(nib.angle.unwrap_or(45.0)).to_radians(),
            roundness: f64::from(nib.roundness.unwrap_or(30.0)) / 100.0,
        };
        let pressures: Vec<f64> = p.pressures.iter().map(|v| f64::from(*v)).collect();
        let widths = nib::widths(&run, &nib, &pressures);
        let fill = p.fill.clone().or(self.document_defaults.fill_color.clone());
        let fill = fill.unwrap_or_else(|| BLACK.to_string());

        let (spread, origin) = self.place_of_page(op, &p.page)?;
        let line = Table::of_run(run, true).map(&translate(origin));
        let mut draft = Draft::new("stroke");
        let id = draft.insert(&p.page, origin, &line);
        if p.live {
            let widest = widths.iter().copied().fold(0.1, f64::max);
            let last = (widths.len() - 1).max(1) as f64;
            let points = widths.iter().enumerate();
            let points = points.map(|(i, w)| [(i as f64 / last) as f32, (w / widest) as f32]);
            let profile = EffectEntrySpec {
                width_points: Some(points.collect()),
                ..EffectEntrySpec::new(EffectKind::WidthProfile)
            };
            draft.paint(&id, None, Some(fill));
            let weight = Value::Length(Some(widest as f32));
            draft
                .ops
                .push(set(&id, PropertyPath::FrameStrokeWeight, weight));
            draft.ops.push(stacked_on(&id, vec![profile]));
            return Ok(draft.ops);
        }
        draft
            .ops
            .push(swept(&id, widths.iter().map(|w| *w as f32).collect()));
        draft.paint(&id, Some(fill.clone()), None);
        let same = p.unite_with.iter().find(|other| {
            is_shape(other)
                && self.drawn(other).is_some_and(|d| d.spread == spread)
                && self.look_of(other).fill.as_deref() == Some(fill.as_str())
        });
        draft
            .ops
            .extend(same.map(|kept| Mutation::PathfinderBoolean {
                kept: kept.clone(),
                others: vec![id],
                kind: PathfinderKind::Union,
            }));
        Ok(draft.ops)
    }

    pub(super) fn erase_stroke(&self, e: &EraseStroke) -> Ops {
        let op = "eraseStroke";
        let run = line_of(op, &e.anchors)?;
        let size = e.size.unwrap_or(BRUSH);
        if size.is_nan() || size <= 0.0 {
            return Err(format!("{op}: size is a number over 0, in points"));
        }
        let (spread, origin) = self.place_of_page(op, &e.page)?;
        let line = Table::of_run(run, true).map(&translate(origin));
        let reach = box_of(flatten(&line.nodes, false, 16));
        let reach = grown(reach.unwrap_or_default(), f64::from(size) / 2.0);
        let mut under = self.along(spread, &e.items, reach);
        under.retain(|d| {
            let there = d.on_spread().bounds();
            is_shape(&d.id) && there.is_some_and(|b| boxes_meet(b, reach))
        });
        if e.items.is_empty() {
            return Err(format!("{op}: takes the shapes to erase from"));
        }
        if under.is_empty() {
            return Err(format!("{op}: the eraser passes over none of the items"));
        }
        // Every item takes a sweep of its own away with it, and all of them
        // are there before the first goes.
        let mut draft = Draft::new("eraser");
        let sweeps: Vec<ElementId> = under
            .iter()
            .map(|_| {
                let id = draft.insert(&e.page, origin, &line);
                draft.ops.push(band(&id, size));
                id
            })
            .collect();
        let cuts = under.iter().zip(sweeps);
        draft
            .ops
            .extend(cuts.map(|(item, sweep)| Mutation::PathfinderBoolean {
                kept: item.id.clone(),
                others: vec![sweep],
                kind: PathfinderKind::Subtract,
            }));
        Ok(draft.ops)
    }
}

fn line_of(op: &str, anchors: &[PathAnchorSpec]) -> Result<Vec<Node>, String> {
    match anchors.len() < 2 {
        true => Err(format!("{op}: a line has at least 2 points")),
        false => Ok(anchors.iter().map(node).collect()),
    }
}

/// The line `id` as the outline of a stroke this wide along it.
fn swept(id: &ElementId, widths: Vec<f32>) -> Mutation {
    let round = || "round".to_string();
    let outline = Value::OutlineStrokeVariable {
        widths,
        cap: round(),
        join: round(),
        miter_limit: 4.0,
        prev_anchors: None,
        prev_subpath_starts: None,
        prev_subpath_open: None,
    };
    set(id, PropertyPath::OutlineStrokeVariable, outline)
}

/// The same with one width.
fn band(id: &ElementId, width: f32) -> Mutation {
    Mutation::OutlineStroke {
        element_id: id.clone(),
        width,
        cap: "round".to_string(),
        join: "round".to_string(),
        miter_limit: 4.0,
    }
}

/// Opaque in the middle, nothing at the rim.
fn fading() -> Value {
    let stop = |location_pct, alpha_pct| GradientFeatherStopSpec {
        stop_color: None,
        location_pct,
        alpha_pct,
        midpoint_pct: 0.0,
    };
    Value::GradientFeather(Some(GradientFeatherSpec {
        gradient_type: Some("Radial".to_string()),
        start_point: None,
        end_point: None,
        angle_deg: None,
        stops: vec![stop(0.0, 100.0), stop(100.0, 0.0)],
    }))
}
