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

//! Envelopes (engine ADR 1553): items bent live by an entry of their effect
//! stack, a warp or a mesh. `paged_vector_fx` draws the entries.

use paged_geom::affine64::invert;
use paged_model::effect_stack::Effect;
use paged_model::vector_effect::EnvelopeParams;
use paged_model::FrameRef;
use paged_mutate::operation::{EffectEntrySpec, EffectKind};
use paged_mutate::{PropertyPath, Value};
use paged_vector_ops::envelope::{part, patch, Patch};
use paged_vector_ops::path::{box_through, map, Box4};
use paged_wire::artwork_ops::MakeEnvelope;
use paged_wire::Mutation;

use super::{deleted, set, Ops};
use crate::element_selection::ElementId;
use crate::model::CanvasModel;

/// The cells of a mesh nobody sized.
const CELLS: u32 = 4;

/// An item that can be bent.
struct Bent {
    id: ElementId,
    /// The box its effects work in, in its own space.
    own: Box4,
    stack: Vec<EffectEntrySpec>,
}

/// Whether an entry bends the path; a brush only strokes it.
fn is_vector(entry: &EffectEntrySpec) -> bool {
    let effect = Effect::vector_default(entry.kind.name());
    effect.is_some_and(|e| !e.is_stroke_style())
}

pub(super) fn stacked_on(id: &ElementId, entries: Vec<EffectEntrySpec>) -> Mutation {
    let entries = Value::EffectStack {
        entries,
        prev: None,
    };
    set(id, PropertyPath::FrameEffectStack, entries)
}

fn meshed(rows: u32, columns: u32, mesh: Vec<[f32; 2]>) -> EffectEntrySpec {
    EffectEntrySpec {
        rows: Some(rows),
        columns: Some(columns),
        mesh: Some(mesh),
        ..EffectEntrySpec::new(EffectKind::Envelope)
    }
}

impl CanvasModel {
    pub(super) fn make_envelope(&self, m: &MakeEnvelope) -> Ops {
        let op = "makeEnvelope";
        let ways = [m.warp.is_some(), m.mesh.is_some(), m.top_object];
        if ways.into_iter().filter(|given| *given).count() > 1 {
            return Err(format!(
                "{op}: warp, mesh and topObject are three ways; name one"
            ));
        }
        if m.top_object {
            return self.bend_into_top(op, &m.items);
        }
        let entry = match &m.mesh {
            Some(mesh) => {
                let cells = |n: Option<u32>| n.unwrap_or(CELLS).clamp(1, EnvelopeParams::MAX_CELLS);
                let (rows, columns) = (cells(mesh.rows), cells(mesh.columns));
                meshed(rows, columns, EnvelopeParams::flat(rows, columns))
            }
            None => {
                let warp = m.warp.clone().unwrap_or_default();
                EffectEntrySpec {
                    style: Some(warp.style.unwrap_or_else(|| "arc".to_string())),
                    horizontal: Some(warp.horizontal.unwrap_or(true)),
                    bend_pct: Some(warp.bend_pct.unwrap_or(50.0)),
                    distort_h_pct: Some(warp.distort_h_pct.unwrap_or(0.0)),
                    distort_v_pct: Some(warp.distort_v_pct.unwrap_or(0.0)),
                    ..EffectEntrySpec::new(EffectKind::Warp)
                }
            }
        };
        let bent = self.to_bend(&m.items);
        if bent.is_empty() {
            return Err(format!(
                "{op}: it bends rectangles, ovals, paths and text frames, not a group"
            ));
        }
        Ok(bent.into_iter().map(|b| b.with(entry.clone())).collect())
    }

    /// The frontmost of `items` gives the outline of one patch over all the
    /// others, and each is bent by the part of it over its own box.
    fn bend_into_top(&self, op: &str, items: &[ElementId]) -> Ops {
        let front = self.topmost_first(items);
        let [top, rest @ ..] = front.as_slice() else {
            return Err(format!("{op}: the document holds none of the items"));
        };
        if rest.is_empty() {
            return Err(format!(
                "{op}: it needs what to bend and, in front of it, the outline to bend it into"
            ));
        }
        let outline = self
            .drawn(top)
            .ok_or_else(|| format!("{op}: {}: it has no path", top.raw_id()))?;
        let contours = outline.table.contours();
        if contours.len() != 1 || contours[0].open {
            return Err(format!("{op}: the frontmost item must be one closed path"));
        }
        let whole = patch(&outline.on_spread().nodes)
            .ok_or_else(|| format!("{op}: the frontmost item has no area"))?;
        let bent: Vec<(Bent, [f64; 6])> = self
            .to_bend(rest)
            .into_iter()
            .filter_map(|b| {
                let at = self.drawn(&b.id).filter(|d| d.spread == outline.spread)?;
                Some((b, at.to_spread))
            })
            .collect();
        let boxes: Vec<Box4> = bent.iter().map(|(b, m)| box_through(b.own, m)).collect();
        let union = |a: Box4, b: Box4| {
            let of = |i: usize, f: fn(f64, f64) -> f64| f(a[i], b[i]);
            [
                of(0, f64::min),
                of(1, f64::min),
                of(2, f64::max),
                of(3, f64::max),
            ]
        };
        let all = boxes
            .iter()
            .copied()
            .reduce(union)
            .ok_or_else(|| format!("{op}: nothing behind the frontmost item can be bent"))?;
        let mut ops: Vec<Mutation> = Vec::new();
        for ((b, m), at) in bent.into_iter().zip(boxes) {
            let within = |from: usize, to: usize| {
                let long = all[to] - all[from];
                [(at[from] - all[from]) / long, (at[to] - all[from]) / long]
            };
            let over = part(&whole, within(1, 3), within(0, 2));
            let net = in_own_box(&over, at, b.own, &m);
            ops.push(b.with(meshed(1, 1, net)));
        }
        ops.push(deleted(top));
        Ok(ops)
    }

    /// The last envelope of every item and the effects under it are its path
    /// from now on; the ones over it stay live.
    pub(super) fn expand_envelope(&self, items: &[ElementId]) -> Ops {
        let mut ops = Vec::new();
        for Bent { id, stack, .. } in self.to_bend(items) {
            let envelope =
                |e: &EffectEntrySpec| matches!(e.kind, EffectKind::Envelope | EffectKind::Warp);
            let Some(at) = stack.iter().rposition(envelope) else {
                continue;
            };
            let expand = Mutation::ExpandAppearance {
                element_id: id.clone(),
            };
            let over = |(i, e): (usize, &EffectEntrySpec)| i > at && is_vector(e);
            if !stack.iter().enumerate().any(over) {
                ops.push(expand);
                continue;
            }
            let keep = |which: &dyn Fn(usize, &EffectEntrySpec) -> bool| {
                let entries = stack.iter().enumerate();
                let kept = entries.filter(|(i, e)| !is_vector(e) || which(*i, e));
                kept.map(|(_, e)| e.clone()).collect::<Vec<_>>()
            };
            ops.push(stacked_on(&id, keep(&|i, _| i <= at)));
            ops.push(expand);
            // An oval has become a path of the same name.
            let id = match id {
                ElementId::Oval(id) => ElementId::Polygon(id),
                id => id,
            };
            ops.push(stacked_on(&id, keep(&|i, _| i > at)));
        }
        if ops.is_empty() {
            return Err("expandEnvelope: none of the items has an envelope".to_string());
        }
        Ok(ops)
    }

    /// Those of `items` that take an envelope and are not flat.
    fn to_bend(&self, items: &[ElementId]) -> Vec<Bent> {
        let mut out: Vec<Bent> = Vec::new();
        for id in items {
            let bent = self.effect_box(id).filter(|b| {
                let there = out.iter().any(|o| o.id == *id);
                b[3] - b[1] > 1e-9 && b[2] - b[0] > 1e-9 && !there
            });
            out.extend(bent.map(|own| Bent {
                id: id.clone(),
                own,
                stack: self.effect_stack(id),
            }));
        }
        out
    }

    pub(super) fn effect_stack(&self, id: &ElementId) -> Vec<EffectEntrySpec> {
        let read = self.element_properties(id).map(|p| p.entries);
        let stack = read.into_iter().flatten().find_map(|e| match e.value {
            Some(Value::EffectStack { entries, .. })
                if e.path == PropertyPath::FrameEffectStack =>
            {
                Some(entries)
            }
            _ => None,
        });
        stack.unwrap_or_default()
    }

    /// The box the effects of an item work in.
    fn effect_box(&self, id: &ElementId) -> Option<Box4> {
        use paged_vector_fx::bake;
        let found = self.named_slots(std::slice::from_ref(id), None).ok()?;
        let (spread, at) = found.first()?;
        let shape = match *at.first()? {
            FrameRef::Rectangle(i) => bake::rectangle_shape(spread.rectangles.get(i)?),
            FrameRef::Oval(i) => bake::oval_shape(spread.ovals.get(i)?),
            FrameRef::Polygon(i) => bake::polygon_shape(spread.polygons.get(i)?),
            FrameRef::TextFrame(i) => bake::text_frame_shape(spread.text_frames.get(i)?),
            _ => return None,
        };
        let b = shape.bounds()?;
        Some([b.y0, b.x0, b.y1, b.x1])
    }
}

impl Bent {
    fn with(self, entry: EffectEntrySpec) -> Mutation {
        let mut stack = self.stack;
        stack.push(entry);
        stacked_on(&self.id, stack)
    }
}

/// The net of a patch of the spread over the box `at`, in the unit square of
/// the item's own box. An item that is turned by anything but a quarter is
/// bent as if it stood upright, so the shape follows its turn.
fn in_own_box(over: &Patch, at: Box4, own: Box4, m: &[f64; 6]) -> Vec<[f32; 2]> {
    let unit =
        |p: [f64; 2], b: Box4| [(p[0] - b[1]) / (b[3] - b[1]), (p[1] - b[0]) / (b[2] - b[0])];
    let upright = m[1].abs() + m[2].abs() < 1e-9 || m[0].abs() + m[3].abs() < 1e-9;
    let back = invert(m).filter(|_| upright);
    let net = (0..16).map(|k| {
        let Some(back) = &back else {
            return unit(over[k], at);
        };
        // The point of the patch this point of the item's own box lies on.
        let own_at = [
            own[1] + (own[3] - own[1]) * (k % 4) as f64 / 3.0,
            own[0] + (own[2] - own[0]) * (k / 4) as f64 / 3.0,
        ];
        let [u, v] = unit(map(m, own_at), at).map(|t| (t * 3.0).round().clamp(0.0, 3.0) as usize);
        unit(map(back, over[v * 4 + u]), own)
    });
    net.map(|p| p.map(|v| v as f32)).collect()
}
