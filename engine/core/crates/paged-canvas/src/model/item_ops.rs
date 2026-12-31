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

//! The operations on a set of page items (engine ADR 1528): `alignItems`,
//! `transformItems`, `resizeItems`, `arrangeItems` and `deleteItems`. Each
//! reads the items where they are when it applies and lowers to one batch of
//! the operations a single item takes, so it is one undo step and passes the
//! same locks and permissions.
//!
//! All of them work in the coordinates of the spread that holds the items: a
//! leaf's stored transform is spread space, a group's is relative to the
//! group around it. What is pasted into an item, and the artwork of its
//! opacity mask, moves with it.

use std::collections::BTreeMap;

use paged_geom::affine64::{apply, invert, multiply, Affine64, IDENTITY};
use paged_model::{Bounds, FrameRef, Page, Spread};
use paged_mutate::group_frame::{composed_transform, parent_frame};
use paged_mutate::{NodeId, Operation, PropertyPath, Value, ZOrderTarget};
use paged_wire::item_ops::{
    AlignItems, AlignKind, AlignTo, BoxAnchor, ItemChange, ReferencePoint, Reflection, ResizeItems,
    TransformItems,
};

use super::*;
use crate::element_selection::ElementId;

/// A move or a matrix this close to nothing changes nothing.
const STILL: f64 = 1e-3;
const SAME: f64 = 1e-6;

/// `[top, left, bottom, right]`.
type Rect = [f64; 4];

fn wide(m: Option<[f32; 6]>) -> Affine64 {
    m.map_or(IDENTITY, |m| m.map(f64::from))
}

fn rect_of(b: Bounds) -> Rect {
    [b.top, b.left, b.bottom, b.right].map(f64::from)
}

/// The upright box around `b` under `m`.
fn through(m: &Affine64, [t, l, b, r]: Rect) -> Rect {
    let mut out = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    for corner in [(l, t), (r, t), (l, b), (r, b)] {
        let (x, y) = apply(m, corner);
        out = [out[0].min(y), out[1].min(x), out[2].max(y), out[3].max(x)];
    }
    out
}

fn union(a: Rect, b: Rect) -> Rect {
    [
        a[0].min(b[0]),
        a[1].min(b[1]),
        a[2].max(b[2]),
        a[3].max(b[3]),
    ]
}

fn union_all(boxes: impl Iterator<Item = Rect>) -> Option<Rect> {
    boxes.reduce(union)
}

fn anchor_on(anchor: BoxAnchor, [t, l, b, r]: Rect) -> (f64, f64) {
    let (x, y) = anchor.fraction();
    (l + f64::from(x) * (r - l), t + f64::from(y) * (b - t))
}

fn translation(dx: f64, dy: f64) -> Affine64 {
    [1.0, 0.0, 0.0, 1.0, dx, dy]
}

fn is_still(m: &Affine64) -> bool {
    m.iter().zip(IDENTITY).all(|(a, b)| (a - b).abs() < SAME)
}

/// One item of an operation, where it is on its spread.
struct Placed {
    slot: FrameRef,
    /// Its own box, before its transform.
    own: Rect,
    /// Its transform in spread space (a group's composed one).
    composed: Affine64,
    /// The upright box around it, in spread space.
    outer: Rect,
}

/// An item's id, its bounds before its transform, and that transform.
type FrameParts<'a> = (Option<&'a str>, Bounds, Option<[f32; 6]>);

pub(super) fn frame_of(spread: &Spread, r: FrameRef) -> Option<FrameParts<'_>> {
    macro_rules! at {
        ($list:ident, $i:expr) => {
            spread
                .$list
                .get($i)
                .map(|f| (f.self_id.as_deref(), f.bounds, f.item_transform))
        };
    }
    match r {
        FrameRef::TextFrame(i) => at!(text_frames, i),
        FrameRef::Rectangle(i) => at!(rectangles, i),
        FrameRef::Oval(i) => at!(ovals, i),
        FrameRef::GraphicLine(i) => at!(graphic_lines, i),
        FrameRef::Polygon(i) => at!(polygons, i),
        FrameRef::Instance(i) => spread
            .instances
            .get(i)
            .map(|f| (f.self_id.as_deref(), f.bounds, Some(f.item_transform))),
        FrameRef::Group(i) => {
            let (bounds, placement) = crate::group_box::group_box(spread, i)?;
            let id = spread.groups[i].self_id.as_deref();
            Some((id, bounds, placement))
        }
    }
}

pub(super) fn self_id(spread: &Spread, r: FrameRef) -> Option<&str> {
    match r {
        FrameRef::Group(i) => spread.groups.get(i)?.self_id.as_deref(),
        leaf => frame_of(spread, leaf)?.0,
    }
}

fn node_of(spread: &Spread, r: FrameRef) -> Option<NodeId> {
    let id = self_id(spread, r)?.to_string();
    Some(match r {
        FrameRef::TextFrame(_) => NodeId::TextFrame(id),
        FrameRef::Rectangle(_) => NodeId::Rectangle(id),
        FrameRef::Oval(_) => NodeId::Oval(id),
        FrameRef::GraphicLine(_) => NodeId::GraphicLine(id),
        FrameRef::Polygon(_) => NodeId::Polygon(id),
        FrameRef::Group(_) => NodeId::Group(id),
        FrameRef::Instance(_) => NodeId::Instance(id),
    })
}

/// Every page item of the spread, group or leaf, in no particular order.
pub(super) fn slots(spread: &Spread) -> impl Iterator<Item = FrameRef> + '_ {
    (0..spread.text_frames.len())
        .map(FrameRef::TextFrame)
        .chain((0..spread.rectangles.len()).map(FrameRef::Rectangle))
        .chain((0..spread.ovals.len()).map(FrameRef::Oval))
        .chain((0..spread.graphic_lines.len()).map(FrameRef::GraphicLine))
        .chain((0..spread.polygons.len()).map(FrameRef::Polygon))
        .chain((0..spread.groups.len()).map(FrameRef::Group))
        .chain((0..spread.instances.len()).map(FrameRef::Instance))
}

fn same_kind(id: &ElementId, r: FrameRef) -> bool {
    matches!(
        (id, r),
        (ElementId::TextFrame(_), FrameRef::TextFrame(_))
            | (ElementId::Rectangle(_), FrameRef::Rectangle(_))
            | (ElementId::Oval(_), FrameRef::Oval(_))
            | (ElementId::GraphicLine(_), FrameRef::GraphicLine(_))
            | (ElementId::Polygon(_), FrameRef::Polygon(_))
            | (ElementId::Group(_), FrameRef::Group(_))
            | (ElementId::Instance(_), FrameRef::Instance(_))
    )
}

fn placed(spread: &Spread, slot: FrameRef) -> Option<Placed> {
    let (_, bounds, transform) = frame_of(spread, slot)?;
    let own = rect_of(bounds);
    let composed = match slot {
        // The box is measured in the group's own space, singular or not.
        FrameRef::Group(i) => wide(transform.or_else(|| composed_transform(spread, i))),
        _ => wide(transform),
    };
    Some(Placed {
        slot,
        own,
        outer: through(&wide(transform), own),
        composed,
    })
}

/// What holds `r`: the group it is a member of, or the item it is pasted into
/// or masks.
pub(super) fn holder(spread: &Spread, r: FrameRef) -> Option<FrameRef> {
    if let Some(g) = spread.groups.iter().position(|g| g.members.contains(&r)) {
        return Some(FrameRef::Group(g));
    }
    let id = self_id(spread, r);
    let host = spread
        .nested_children
        .iter()
        .find_map(|(host, kids)| kids.contains(&r).then_some(host))
        .or_else(|| {
            spread
                .opacity_masks
                .iter()
                .find_map(|(host, m)| (Some(m.mask_item.as_str()) == id).then_some(host))
        })?;
    slots(spread).find(|s| self_id(spread, *s) == Some(host))
}

/// The alternative text `r` is described by: its own, or that of the
/// nearest thing that holds it.
pub(super) fn description_of(spread: &Spread, r: FrameRef) -> Option<&str> {
    let mut at = r;
    for _ in 0..=slots(spread).count() {
        if let Some(text) = self_id(spread, at).and_then(|id| spread.alt_texts.get(id)) {
            return Some(text);
        }
        at = holder(spread, at)?;
    }
    None
}

/// Whether something that holds `r` is one of `named`.
pub(super) fn held_by(spread: &Spread, r: FrameRef, named: &[FrameRef]) -> bool {
    let mut at = r;
    // As many steps as there are items, in case a file holds a cycle.
    for _ in 0..=slots(spread).count() {
        match holder(spread, at) {
            Some(h) if named.contains(&h) => return true,
            Some(h) => at = h,
            None => return false,
        }
    }
    false
}

/// What moves with `r` without the engine's own write of `r` moving it: the
/// content pasted into it and its opacity mask's artwork, and those of every
/// member of a group.
fn followers(spread: &Spread, r: FrameRef, out: &mut Vec<FrameRef>) {
    if let FrameRef::Group(i) = r {
        for m in spread.groups.get(i).map_or(&[][..], |g| &g.members) {
            followers(spread, *m, out);
        }
        return;
    }
    let Some(id) = self_id(spread, r) else { return };
    let mask = spread.opacity_masks.get(id).map(|m| m.mask_item.as_str());
    let art = mask.and_then(|mask| slots(spread).find(|s| self_id(spread, *s) == Some(mask)));
    let pasted = spread
        .nested_children
        .get(id)
        .into_iter()
        .flatten()
        .copied();
    for f in pasted.chain(art) {
        if !out.contains(&f) {
            out.push(f);
            followers(spread, f, out);
        }
    }
}

/// A transform as the document stores it. What a turn and the turn back
/// leave in the linear part, less than an `f32` holds beside the rest of it,
/// is nothing: the item stands straight again.
fn narrow(m: Affine64) -> [f32; 6] {
    let size = m[..4].iter().fold(0.0, |s: f64, v| s.max(v.abs()));
    let mut out = m.map(|v| v as f32);
    for (kept, v) in out.iter_mut().zip(&m[..4]) {
        if v.abs() < size * f64::from(f32::EPSILON) {
            *kept = 0.0;
        }
    }
    out
}

/// The write that puts `slot` under the spread-space `change`.
fn moved(spread: &Spread, slot: FrameRef, change: &Affine64) -> Result<Operation, String> {
    let node = node_of(spread, slot).ok_or("an item with no id cannot be addressed")?;
    Ok(match slot {
        FrameRef::Group(i) => {
            let composed = wide(composed_transform(spread, i));
            let frame = invert(&wide(parent_frame(spread, i)))
                .ok_or_else(|| format!("{}: the group's frame is singular", node.self_id()))?;
            Operation::SetGroupTransform {
                group: node.self_id().to_string(),
                transform: Some(narrow(multiply(&frame, &multiply(change, &composed)))),
                prev: None,
                leaves: None,
            }
        }
        _ => {
            let stored = wide(frame_of(spread, slot).and_then(|f| f.2));
            Operation::SetProperty {
                node,
                path: PropertyPath::FrameTransform,
                value: Value::Transform(Some(narrow(multiply(change, &stored)))),
            }
        }
    })
}

/// `item` and what moves with it, under `change`.
fn move_item(
    spread: &Spread,
    item: &Placed,
    change: &Affine64,
    out: &mut Vec<Operation>,
) -> Result<(), String> {
    if is_still(change) {
        return Ok(());
    }
    out.push(moved(spread, item.slot, change)?);
    let mut follow = Vec::new();
    followers(spread, item.slot, &mut follow);
    for f in follow {
        out.push(moved(spread, f, change)?);
    }
    Ok(())
}

/// Whether `mutation` is one of the operations here, on the pages or on a
/// master.
pub(super) fn is_item_set(mutation: &Mutation) -> bool {
    match mutation {
        Mutation::OnMaster { mutation, .. } => {
            !matches!(**mutation, Mutation::OnMaster { .. }) && is_item_set(mutation)
        }
        Mutation::AlignItems(_)
        | Mutation::TransformItems(_)
        | Mutation::ResizeItems(_)
        | Mutation::ArrangeItems { .. }
        | Mutation::DeleteItems { .. } => true,
        _ => false,
    }
}

/// Whether `op` changes nothing.
pub(super) fn is_nothing(op: &Operation) -> bool {
    matches!(op, Operation::Batch { ops } if ops.is_empty())
}

/// The named items on one spread, those another named item holds left out.
struct OnSpread<'a> {
    spread: &'a Spread,
    items: Vec<Placed>,
}

/// Where an alignment kind reads and writes: across or down, at which
/// fraction of a box, and whether it lines up, steps or spaces.
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Align,
    Distribute,
    Space,
}

fn edge_of(kind: AlignKind) -> (bool, f64, Mode) {
    use AlignKind::*;
    match kind {
        Left => (true, 0.0, Mode::Align),
        CenterH => (true, 0.5, Mode::Align),
        Right => (true, 1.0, Mode::Align),
        Top => (false, 0.0, Mode::Align),
        CenterV => (false, 0.5, Mode::Align),
        Bottom => (false, 1.0, Mode::Align),
        DistributeLeft => (true, 0.0, Mode::Distribute),
        DistributeH => (true, 0.5, Mode::Distribute),
        DistributeRight => (true, 1.0, Mode::Distribute),
        DistributeTop => (false, 0.0, Mode::Distribute),
        DistributeV => (false, 0.5, Mode::Distribute),
        DistributeBottom => (false, 1.0, Mode::Distribute),
        SpaceH => (true, 0.0, Mode::Space),
        SpaceV => (false, 0.0, Mode::Space),
    }
}

/// How far each of `boxes` (start and end along the axis) moves to be aligned
/// inside `rect`. `key`: the one that stays. `scoped`: `rect` is a page's or a
/// spread's, so the first and last go to its ends.
fn shifts(
    boxes: &[(f64, f64)],
    rect: (f64, f64),
    key: Option<usize>,
    scoped: bool,
    (at, mode): (f64, Mode),
    spacing: Option<f64>,
) -> Vec<f64> {
    let edge = |i: usize| boxes[i].0 + (boxes[i].1 - boxes[i].0) * at;
    let size = |i: usize| boxes[i].1 - boxes[i].0;
    let n = boxes.len();
    let mut out = vec![0.0; n];
    if mode == Mode::Align {
        let target = rect.0 + (rect.1 - rect.0) * at;
        for (i, d) in out.iter_mut().enumerate() {
            *d = target - edge(i);
        }
    } else {
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|a, b| edge(*a).total_cmp(&edge(*b)));
        let (first, last) = (order[0], order[n - 1]);
        let between = (n - 1).max(1) as f64;
        // The one that stays: the key, or the first (in a page scope, flush
        // with the start).
        let anchor = key.map_or(0, |k| order.iter().position(|i| *i == k).unwrap_or(0));
        let start = match key {
            None if scoped => rect.0,
            _ => boxes[order[anchor]].0,
        };
        let mut starts = vec![start; n];
        if mode == Mode::Distribute {
            let step = spacing.unwrap_or_else(|| {
                if scoped {
                    let (a, b) = (rect.0 + size(first) * at, rect.1 - size(last) * (1.0 - at));
                    (b - a) / between
                } else {
                    (edge(last) - edge(first)) / between
                }
            });
            let from = start + size(order[anchor]) * at;
            for (p, i) in order.iter().enumerate() {
                starts[p] = from + (p as f64 - anchor as f64) * step - size(*i) * at;
            }
        } else {
            let filled: f64 = (0..n).map(size).sum();
            let room = if scoped {
                rect.1 - rect.0
            } else {
                boxes[last].1 - boxes[first].0
            };
            let gap = spacing.unwrap_or((room - filled) / between);
            for p in anchor + 1..n {
                starts[p] = starts[p - 1] + size(order[p - 1]) + gap;
            }
            for p in (0..anchor).rev() {
                starts[p] = starts[p + 1] - gap - size(order[p]);
            }
        }
        for (p, i) in order.iter().enumerate() {
            out[*i] = starts[p] - boxes[*i].0;
        }
    }
    if let Some(k) = key {
        out[k] = 0.0;
    }
    out
}

/// mulberry32: a small seeded generator in `[0, 1)`; one seed, one sequence.
struct Draw(u32);

impl Draw {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }

    fn between(&mut self, neutral: f64, value: f64) -> f64 {
        neutral + (value - neutral) * self.next()
    }
}

/// `change` with its scale, move and turn each a part of what was asked.
fn drawn(change: &ItemChange, draw: &mut Draw) -> ItemChange {
    let mut part = |neutral: f32, v: f32| draw.between(neutral.into(), v.into()) as f32;
    let [sx, sy] = change.scale.unwrap_or([1.0, 1.0]);
    let [dx, dy] = change.translate.unwrap_or_default();
    ItemChange {
        scale: Some([part(1.0, sx), part(1.0, sy)]),
        translate: Some([part(0.0, dx), part(0.0, dy)]),
        rotate: Some(part(0.0, change.rotate.unwrap_or_default())),
        ..*change
    }
}

/// The spread-space matrix of `change` about `(px, py)`, for what `outer`
/// surrounds.
fn matrix_of(change: &ItemChange, (px, py): (f64, f64), outer: Rect) -> Result<Affine64, String> {
    let numbers = [
        change.matrix.as_ref().map(|m| &m[..]),
        change.scale.as_ref().map(|m| &m[..]),
        change.shear.as_ref().map(std::slice::from_ref),
        change.rotate.as_ref().map(std::slice::from_ref),
        change.translate.as_ref().map(|m| &m[..]),
        change.move_to.as_ref().map(|m| &m[..]),
    ];
    if numbers
        .into_iter()
        .flatten()
        .flatten()
        .any(|n| !n.is_finite())
    {
        return Err("change: every number must be finite".into());
    }
    // A quarter turn is exactly that.
    let exact = |v: f64| if v.abs() < 1e-12 { 0.0 } else { v };
    let mut linear = change.matrix.map_or(IDENTITY, |m| m.map(f64::from));
    let mut then = |m: Affine64| linear = multiply(&m, &linear);
    if let Some([sx, sy]) = change.scale {
        if change.size.is_some() {
            return Err("change: scale or size, not both".into());
        }
        then([sx.into(), 0.0, 0.0, sy.into(), 0.0, 0.0]);
    }
    if let Some([w, h]) = change.size {
        let side = |to: Option<f32>, from: f64, what: &str| match to {
            None => Ok(1.0),
            Some(to) if to.is_finite() && to > 0.0 && from > 0.0 => Ok(f64::from(to) / from),
            Some(to) if from > 0.0 => Err(format!("size: {to} is no {what}")),
            Some(_) => Err(format!("size: the box has no {what} to scale")),
        };
        let sx = side(w, outer[3] - outer[1], "width")?;
        let sy = side(h, outer[2] - outer[0], "height")?;
        then([sx, 0.0, 0.0, sy, 0.0, 0.0]);
    }
    if let Some(deg) = change.shear {
        // y points down: a positive angle leans the top to the right.
        then([1.0, 0.0, -f64::from(deg).to_radians().tan(), 1.0, 0.0, 0.0]);
    }
    if let Some(deg) = change.rotate {
        let (sin, cos) = f64::from(deg).to_radians().sin_cos();
        let (sin, cos) = (exact(sin), exact(cos));
        then([cos, -sin, sin, cos, 0.0, 0.0]);
    }
    if let Some(axis) = change.reflect {
        let (x, y) = match axis {
            Reflection::Horizontal => (-1.0, 1.0),
            Reflection::Vertical => (1.0, -1.0),
            Reflection::Both => (-1.0, -1.0),
        };
        then([x, 0.0, 0.0, y, 0.0, 0.0]);
    }
    let mut m = multiply(
        &translation(px, py),
        &multiply(&linear, &translation(-px, -py)),
    );
    if let Some([dx, dy]) = change.translate {
        m[4] += f64::from(dx);
        m[5] += f64::from(dy);
    }
    if let Some([x, y]) = change.move_to {
        let (nx, ny) = apply(&m, (px, py));
        m[4] += f64::from(x) - nx;
        m[5] += f64::from(y) - ny;
    }
    Ok(m)
}

/// The list `r` is stacked in.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Stack {
    Spread,
    Group(usize),
    PastedInto(String),
}

pub(super) fn stack_of(spread: &Spread, r: FrameRef) -> (Stack, Vec<FrameRef>) {
    if let Some(i) = spread.groups.iter().position(|g| g.members.contains(&r)) {
        return (Stack::Group(i), spread.groups[i].members.clone());
    }
    if let Some((host, kids)) = spread.nested_children.iter().find(|(_, k)| k.contains(&r)) {
        return (Stack::PastedInto(host.clone()), kids.clone());
    }
    let order = if spread.frames_in_order.is_empty() {
        paged_mutate::implicit_order(spread)
    } else {
        spread.frames_in_order.clone()
    };
    (Stack::Spread, order)
}

/// The reorders that take `picked` (in stacking order) to `to` inside
/// `order`, keeping their order among themselves; none when they are there.
fn restack(
    order: &[FrameRef],
    picked: &[FrameRef],
    to: ZOrderTarget,
) -> Result<Vec<(FrameRef, ZOrderTarget)>, String> {
    let rest: Vec<FrameRef> = order
        .iter()
        .copied()
        .filter(|r| !picked.contains(r))
        .collect();
    // An item at the far end, or behind one that is, has nowhere to go: a
    // step would only swap it with another of `picked`.
    let free = |end: &mut dyn Iterator<Item = &FrameRef>| {
        let stuck = end.take_while(|r| picked.contains(r)).count();
        picked.len() - stuck.min(picked.len())
    };
    Ok(match to {
        ZOrderTarget::Front if order.ends_with(picked) => Vec::new(),
        ZOrderTarget::Front => picked.iter().map(|r| (*r, to)).collect(),
        ZOrderTarget::Back if order.starts_with(picked) => Vec::new(),
        ZOrderTarget::Back => picked.iter().rev().map(|r| (*r, to)).collect(),
        ZOrderTarget::Forward => {
            let n = free(&mut order.iter().rev());
            picked[..n].iter().rev().map(|r| (*r, to)).collect()
        }
        ZOrderTarget::Backward => {
            let n = free(&mut order.iter());
            picked[picked.len() - n..]
                .iter()
                .map(|r| (*r, to))
                .collect()
        }
        ZOrderTarget::Index(at) if at > rest.len() => {
            return Err(format!(
                "slot {at} is past the last one: {} items share the list",
                order.len()
            ));
        }
        ZOrderTarget::Index(at) if order[at..].starts_with(picked) => Vec::new(),
        ZOrderTarget::Index(_) if picked.len() == 1 => vec![(picked[0], to)],
        // Out of the way first, so each slot counts from the others alone.
        ZOrderTarget::Index(at) => picked
            .iter()
            .map(|r| (*r, ZOrderTarget::Front))
            .chain(
                picked
                    .iter()
                    .enumerate()
                    .map(|(i, r)| (*r, ZOrderTarget::Index(at + i))),
            )
            .collect(),
    })
}

fn leaves(spread: &Spread, r: FrameRef, out: &mut Vec<FrameRef>) {
    match r {
        FrameRef::Group(i) => {
            for m in &spread.groups[i].members {
                leaves(spread, *m, out);
            }
        }
        leaf => out.push(leaf),
    }
}

impl CanvasModel {
    /// The operation the item-set `mutation` is, on the pages or (`master`)
    /// on a master spread; an empty batch when it changes nothing.
    pub(super) fn lower_item_set(
        &self,
        mutation: &Mutation,
        master: Option<&str>,
    ) -> Result<Operation, crate::channel::WorkerError> {
        let ops = match mutation {
            Mutation::AlignItems(a) => self.align_items(a, master),
            Mutation::TransformItems(t) => self.transform_items(t, master),
            Mutation::ResizeItems(r) => self.resize_items(r, master),
            Mutation::ArrangeItems { items, to } => self.arrange_items(items, *to, master),
            Mutation::DeleteItems { items } => self.delete_items(items, master),
            _ => Err("not an operation on a set of items".into()),
        };
        let mut ops = ops.map_err(|e| crate::channel::WorkerError::NotImplemented {
            what: format!("{}: {e}", mutation.wire_tag()),
        })?;
        let op = match ops.len() {
            1 => ops.remove(0),
            _ => Operation::Batch { ops },
        };
        Ok(match master {
            Some(id) if !is_nothing(&op) => Operation::OnMaster {
                master_id: id.to_string(),
                op: Box::new(op),
            },
            _ => op,
        })
    }

    /// `items` by spread, in the order they are named, each once; refuses one
    /// that is no page item of these spreads.
    pub(super) fn named_slots(
        &self,
        items: &[ElementId],
        master: Option<&str>,
    ) -> Result<Vec<(&Spread, Vec<FrameRef>)>, String> {
        let spreads: Vec<&Spread> = match master {
            Some(id) => {
                let master = self.scene.master_spreads.get(id);
                vec![
                    &master
                        .ok_or_else(|| format!("{id}: no such master"))?
                        .spread,
                ]
            }
            None => self.scene.spreads.iter().map(|s| &s.spread).collect(),
        };
        let mut found: BTreeMap<usize, Vec<FrameRef>> = BTreeMap::new();
        for id in items {
            let at = spreads.iter().enumerate().find_map(|(i, s)| {
                slots(s)
                    .find(|r| same_kind(id, *r) && self_id(s, *r) == Some(id.raw_id()))
                    .map(|r| (i, r))
            });
            let Some((i, slot)) = at else {
                return Err(format!("{}: no such page item", id.raw_id()));
            };
            let on = found.entry(i).or_default();
            if !on.contains(&slot) {
                on.push(slot);
            }
        }
        Ok(found.into_iter().map(|(i, on)| (spreads[i], on)).collect())
    }

    /// Those items where they are, the ones another named item holds left out.
    fn placed_items(
        &self,
        items: &[ElementId],
        master: Option<&str>,
    ) -> Result<Vec<OnSpread<'_>>, String> {
        self.named_slots(items, master)?
            .into_iter()
            .map(|(spread, named)| {
                let items = named
                    .iter()
                    .filter(|r| !held_by(spread, **r, &named))
                    .map(|r| placed(spread, *r).ok_or("an empty group has no box".to_string()))
                    .collect::<Result<_, _>>()?;
                Ok(OnSpread { spread, items })
            })
            .collect()
    }

    /// How far each item moves under `a`, across and down; one that is where it
    /// belongs is left out.
    fn align_moves(
        &self,
        a: &AlignItems,
        master: Option<&str>,
    ) -> Result<Vec<(&Spread, Placed, f64, f64)>, String> {
        let spacing = match a.spacing {
            Some(s) if !s.is_finite() => return Err("spacing: not a number".into()),
            s => s.map(f64::from),
        };
        if a.key.is_some() && a.to != AlignTo::KeyObject {
            return Err("key: only with to keyObject".into());
        }
        // Every item with its spread, in the order they were named within it.
        let all: Vec<(&Spread, Placed)> = self
            .placed_items(&a.items, master)?
            .into_iter()
            .flat_map(|on| on.items.into_iter().map(move |i| (on.spread, i)))
            .collect();
        let (across, at, mode) = edge_of(a.align);
        let axis = |[t, l, b, r]: Rect| if across { (l, r) } else { (t, b) };
        // What each run of items is aligned in, with the one that stays.
        let mut runs: Vec<(Vec<usize>, Rect, Option<usize>)> = Vec::new();
        let whole: Vec<usize> = (0..all.len()).collect();
        let around = |run: &[usize]| union_all(run.iter().map(|i| all[*i].1.outer));
        let scoped = !matches!(a.to, AlignTo::Selection | AlignTo::KeyObject);
        if !scoped {
            let key = (a.to == AlignTo::KeyObject).then(|| match &a.key {
                None => Ok(0),
                Some(key) => all
                    .iter()
                    .position(|(s, p)| {
                        same_kind(key, p.slot) && self_id(s, p.slot) == Some(key.raw_id())
                    })
                    .ok_or_else(|| format!("key: {} is not one of the items", key.raw_id())),
            });
            let key = key.transpose()?;
            let least = if mode == Mode::Align || spacing.is_some() {
                2
            } else {
                3
            };
            if whole.len() < least {
                return Ok(Vec::new());
            }
            let rect = key.map_or_else(|| around(&whole), |k| Some(all[k].1.outer));
            runs.extend(rect.map(|r| (whole, r, key)));
        } else {
            for (i, (spread, item)) in all.iter().enumerate() {
                let Some(rect) = self.scope_rect(a.to, spread, item.outer) else {
                    continue;
                };
                let same = |run: &&mut (Vec<usize>, Rect, Option<usize>)| {
                    run.1 == rect && std::ptr::eq(all[run.0[0]].0, *spread)
                };
                match runs.iter_mut().find(same) {
                    Some(run) => run.0.push(i),
                    None => runs.push((vec![i], rect, None)),
                }
            }
            runs.retain(|run| mode == Mode::Align || run.0.len() > 1);
        }
        let mut by = vec![0.0; all.len()];
        for (run, rect, key) in runs {
            let boxes: Vec<(f64, f64)> = run.iter().map(|i| axis(all[*i].1.outer)).collect();
            let shifts = shifts(&boxes, axis(rect), key, scoped, (at, mode), spacing);
            for (i, d) in run.into_iter().zip(shifts) {
                by[i] = d;
            }
        }
        Ok(all
            .into_iter()
            .zip(by)
            .filter(|(_, d)| d.abs() >= STILL)
            .map(|((spread, item), d)| match across {
                true => (spread, item, d, 0.0),
                false => (spread, item, 0.0, d),
            })
            .collect())
    }

    fn align_items(&self, a: &AlignItems, master: Option<&str>) -> Result<Vec<Operation>, String> {
        let mut ops = Vec::new();
        for (spread, item, dx, dy) in self.align_moves(a, master)? {
            move_item(spread, &item, &translation(dx, dy), &mut ops)?;
        }
        Ok(ops)
    }

    /// The moves of `a` on the pages; none when it would be refused.
    pub(crate) fn align_preview(&self, a: &AlignItems) -> Vec<paged_wire::item_ops::ItemMove> {
        let moves = self.align_moves(a, None).unwrap_or_default();
        moves
            .iter()
            .filter_map(|(spread, item, dx, dy)| {
                Some(paged_wire::item_ops::ItemMove {
                    item: crate::scope::element_of(spread, item.slot)?,
                    dx: *dx as f32,
                    dy: *dy as f32,
                })
            })
            .collect()
    }

    /// The box `to` names for an item at `outer`: its page, that page inside
    /// its margins, or its spread's pages together. An item on the pasteboard
    /// goes by its spread's first page.
    fn scope_rect(&self, to: AlignTo, spread: &Spread, outer: Rect) -> Option<Rect> {
        let rect = |p: &Page| through(&wide(p.item_transform), rect_of(p.bounds));
        if to == AlignTo::Spread {
            return union_all(spread.pages.iter().map(rect));
        }
        let (x, y) = anchor_on(BoxAnchor::CenterAnchor, outer);
        let page = super::scene_geometry::page_under(spread, x as f32, y as f32)
            .or_else(|| spread.pages.first())?;
        let [t, l, b, r] = rect(page);
        if to == AlignTo::Page {
            return Some([t, l, b, r]);
        }
        let margins = page
            .self_id
            .as_ref()
            .and_then(|id| spread.page_margins.get(id));
        Some(margins.map_or([t, l, b, r], |m| {
            [
                t + f64::from(m.top),
                l + f64::from(m.left),
                b - f64::from(m.bottom),
                r - f64::from(m.right),
            ]
        }))
    }

    /// The point `about` names for one item, or for several as one (`item`
    /// absent) inside `outer`.
    fn about(
        &self,
        about: Option<ReferencePoint>,
        item: Option<(&Spread, &Placed)>,
        outer: Rect,
    ) -> Result<(f64, f64), String> {
        match about {
            None => Ok(anchor_on(BoxAnchor::default(), outer)),
            Some(ReferencePoint::Box(anchor)) => Ok(anchor_on(anchor, outer)),
            Some(ReferencePoint::At([x, y])) if x.is_finite() && y.is_finite() => {
                Ok((x.into(), y.into()))
            }
            Some(ReferencePoint::At(_)) => Err("about: [x, y] of numbers".into()),
            Some(ReferencePoint::Own(own)) if !own.own => {
                Err("about: { anchor, own: true }, an anchor or [x, y]".into())
            }
            Some(ReferencePoint::Own(own)) => {
                let (spread, item) = item.ok_or("about: an item's own box needs one item")?;
                let grown = own.stroke.then(|| {
                    let id = crate::scope::element_of(spread, item.slot)?;
                    self.item_visible_bounds(&id)
                });
                match item.slot {
                    // A group's own box is the one around its members.
                    FrameRef::Group(_) => Ok(anchor_on(own.anchor, item.outer)),
                    _ => {
                        let own_box = grown.flatten().map_or(item.own, |b| b.map(f64::from));
                        Ok(apply(&item.composed, anchor_on(own.anchor, own_box)))
                    }
                }
            }
        }
    }

    fn transform_items(
        &self,
        t: &TransformItems,
        master: Option<&str>,
    ) -> Result<Vec<Operation>, String> {
        if t.random.is_some() && !t.each {
            return Err("random: only with each".into());
        }
        let found = self.placed_items(&t.items, master)?;
        let mut ops = Vec::new();
        let count: usize = found.iter().map(|on| on.items.len()).sum();
        if t.each || count == 1 {
            let mut draw = t.random.map(Draw);
            for on in &found {
                for item in &on.items {
                    let change = match &mut draw {
                        Some(draw) => drawn(&t.change, draw),
                        None => t.change,
                    };
                    let at = self.about(t.about, Some((on.spread, item)), item.outer)?;
                    let m = matrix_of(&change, at, item.outer)?;
                    move_item(on.spread, item, &m, &mut ops)?;
                }
            }
            return Ok(ops);
        }
        let boxes = found.iter().flat_map(|on| on.items.iter().map(|i| i.outer));
        let Some(outer) = union_all(boxes) else {
            return Ok(ops);
        };
        let m = matrix_of(&t.change, self.about(t.about, None, outer)?, outer)?;
        for on in &found {
            for item in &on.items {
                move_item(on.spread, item, &m, &mut ops)?;
            }
        }
        Ok(ops)
    }

    fn resize_items(
        &self,
        r: &ResizeItems,
        master: Option<&str>,
    ) -> Result<Vec<Operation>, String> {
        for (side, what) in [(r.width, "width"), (r.height, "height")] {
            if side.is_some_and(|v| !v.is_finite() || v <= 0.0) {
                return Err(format!("{what}: a size above nothing"));
            }
        }
        if r.width.is_none() && r.height.is_none() {
            return Err("a width or a height".into());
        }
        let anchor = r.anchor.unwrap_or(BoxAnchor::CenterAnchor);
        let mut ops = Vec::new();
        for on in &self.placed_items(&r.items, master)? {
            for item in &on.items {
                if matches!(item.slot, FrameRef::Group(_) | FrameRef::Instance(_)) {
                    let change = ItemChange {
                        size: Some([r.width, r.height]),
                        ..Default::default()
                    };
                    let m = matrix_of(&change, anchor_on(anchor, item.outer), item.outer)?;
                    move_item(on.spread, item, &m, &mut ops)?;
                    continue;
                }
                let [t, l, b, rt] = item.own;
                let w = r.width.map_or(rt - l, f64::from);
                let h = r.height.map_or(b - t, f64::from);
                let ((x, y), (fx, fy)) = (anchor_on(anchor, item.own), anchor.fraction());
                let (left, top) = (x - f64::from(fx) * w, y - f64::from(fy) * h);
                let to = [top, left, top + h, left + w];
                if to.iter().zip(item.own).all(|(a, b)| (a - b).abs() < SAME) {
                    continue;
                }
                let node = node_of(on.spread, item.slot)
                    .ok_or("an item with no id cannot be addressed")?;
                ops.push(Operation::SetProperty {
                    node,
                    path: PropertyPath::FrameBounds,
                    value: Value::Bounds(to.map(|v| v as f32)),
                });
            }
        }
        Ok(ops)
    }

    fn arrange_items(
        &self,
        items: &[ElementId],
        to: ZOrderTarget,
        master: Option<&str>,
    ) -> Result<Vec<Operation>, String> {
        let mut ops = Vec::new();
        for (spread, named) in &self.named_slots(items, master)? {
            let mut stacks: BTreeMap<Stack, (Vec<FrameRef>, Vec<FrameRef>)> = BTreeMap::new();
            for r in named {
                let (stack, order) = stack_of(spread, *r);
                stacks
                    .entry(stack)
                    .or_insert_with(|| (order, Vec::new()))
                    .1
                    .push(*r);
            }
            for (order, mut picked) in stacks.into_values() {
                // One in no list (a mask's artwork) is the engine's to refuse.
                picked.sort_by_key(|r| order.iter().position(|o| o == r));
                for (r, target) in restack(&order, &picked, to)? {
                    let node =
                        node_of(spread, r).ok_or("an item with no id cannot be addressed")?;
                    ops.push(Operation::ReorderNode { node, target });
                }
            }
        }
        Ok(ops)
    }

    fn delete_items(
        &self,
        items: &[ElementId],
        master: Option<&str>,
    ) -> Result<Vec<Operation>, String> {
        let mut ops = Vec::new();
        for (spread, named) in &self.named_slots(items, master)? {
            for r in named.iter().filter(|r| !held_by(spread, **r, named)) {
                // Leaf by leaf: a group goes with its last member, and undo
                // brings it back whole. An empty one goes by itself.
                let mut gone = Vec::new();
                leaves(spread, *r, &mut gone);
                if gone.is_empty() {
                    gone.push(*r);
                }
                for leaf in gone.into_iter().rev() {
                    let node =
                        node_of(spread, leaf).ok_or("an item with no id cannot be addressed")?;
                    ops.push(Operation::RemoveNode { node });
                }
            }
        }
        Ok(ops)
    }
}
