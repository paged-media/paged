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

//! Engine ADR 1506 — cut an item into pieces that keep its appearance.
//!
//! The item keeps the first piece, its id, its slot and what modules store
//! on it. Every other piece is a complete copy of the item
//! (`DuplicateNodes`: the whole struct, the pasted-in content) with its own
//! outline and no labels. An oval becomes a polygon first, since it has no
//! path to rewrite. A gradient fill that states no start is given the one it
//! is drawn with before the box changes, so the pieces go on showing the
//! gradient of the whole.

use paged_model::appearance::PaintLayerKind;
use paged_model::{Bounds, GradientKind};
use paged_scene::Document;

use super::duplicate_nodes::{duplicate_demand, refused, DuplicateDemand};
use super::planar_ops::bounds_of;
use crate::appearance_wire::PaintLayerSpec;
use crate::error::OperationError;
use crate::operation::{
    AppliedOperation, InvalidationHint, NodeId, Operation, PathPieceSpec, PropertyPath, Value,
};

/// Whether `node` is of a kind that can be cut.
pub(super) fn splittable(node: &NodeId) -> bool {
    matches!(
        node,
        NodeId::Rectangle(_) | NodeId::Oval(_) | NodeId::Polygon(_) | NodeId::GraphicLine(_)
    )
}

/// The ids cutting `node` into `pieces` pieces mints, or the refusal.
/// Writes nothing.
pub fn split_demand(
    doc: &Document,
    node: &NodeId,
    pieces: usize,
) -> Result<DuplicateDemand, OperationError> {
    if !splittable(node) {
        return Err(refused(
            node.clone(),
            "only a rectangle, an oval, a polygon or a line can be cut into pieces",
        ));
    }
    if pieces == 0 {
        return Err(refused(node.clone(), "no piece to keep was given"));
    }
    if pieces == 1 {
        // Nothing is copied, so nothing a copy cannot carry matters.
        return Ok(DuplicateDemand::default());
    }
    let one = duplicate_demand(doc, std::slice::from_ref(node))?;
    Ok(DuplicateDemand {
        items: one.items * (pieces - 1),
        stories: one.stories * (pieces - 1),
    })
}

/// The pieces a `SplitPath` minted, in piece order.
pub fn split_roots(op: &Operation) -> Vec<NodeId> {
    let Operation::SplitPath {
        node, pieces, ids, ..
    } = op
    else {
        return Vec::new();
    };
    let copies = pieces.len().saturating_sub(1);
    if copies == 0 || ids.len() < copies {
        return Vec::new();
    }
    ids.chunks(ids.len() / copies)
        .filter_map(|chunk| chunk.first())
        .map(|id| renamed(node, id))
        .collect()
}

/// A piece of `node` under `id`: its kind, a polygon for an oval's.
fn renamed(node: &NodeId, id: &str) -> NodeId {
    let id = id.to_string();
    match node {
        NodeId::Rectangle(_) => NodeId::Rectangle(id),
        NodeId::GraphicLine(_) => NodeId::GraphicLine(id),
        _ => NodeId::Polygon(id),
    }
}

fn check_piece(node: &NodeId, piece: &PathPieceSpec) -> Result<(), OperationError> {
    let n = piece.anchors.len();
    let bad = |why: &str| Err(refused(node.clone(), format!("a piece {why}")));
    if n < 2 {
        return bad("has fewer than two points");
    }
    let finite = |a: &crate::operation::PathAnchorSpec| {
        [a.anchor, a.left, a.right]
            .iter()
            .flatten()
            .all(|v| v.is_finite())
    };
    if !piece.anchors.iter().all(finite) {
        return bad("has a point that is not a number");
    }
    let s = &piece.subpath_starts;
    if s.first().is_some_and(|f| *f != 0)
        || s.windows(2).any(|w| w[0] >= w[1])
        || s.last().is_some_and(|l| *l >= n)
    {
        return bad("names contours its points do not have");
    }
    Ok(())
}

pub(super) fn apply_split_path(
    doc: &mut Document,
    node: &NodeId,
    pieces: &[PathPieceSpec],
    ids: &[String],
    story_ids: &[String],
) -> Result<AppliedOperation, OperationError> {
    let demand = split_demand(doc, node, pieces.len())?;
    pieces.iter().try_for_each(|p| check_piece(node, p))?;
    let minted_here = ids.is_empty() && story_ids.is_empty();
    if !minted_here && (ids.len() != demand.items || story_ids.len() != demand.stories) {
        return Err(refused(
            node.clone(),
            format!(
                "the cut needs {} item id(s) and {} story id(s); {} and {} were supplied",
                demand.items,
                demand.stories,
                ids.len(),
                story_ids.len()
            ),
        ));
    }
    let mut undo: Vec<Operation> = Vec::new();
    match cut(doc, node, pieces, ids, story_ids, &mut undo) {
        Ok((ids, story_ids)) => {
            undo.reverse();
            Ok(AppliedOperation {
                op: Operation::SplitPath {
                    node: node.clone(),
                    pieces: pieces.to_vec(),
                    ids,
                    story_ids,
                },
                inverse: Operation::Batch { ops: undo },
                invalidation: InvalidationHint {
                    structural: true,
                    ..Default::default()
                },
            })
        }
        Err(e) => {
            for op in undo.iter().rev() {
                let _ = super::apply_inner(doc, op);
            }
            Err(e)
        }
    }
}

type Minted = (Vec<String>, Vec<String>);

/// The steps, each applied to what the one before left; their inverses go
/// to `undo` in the order they were applied. Answers the ids, piece order.
fn cut(
    doc: &mut Document,
    node: &NodeId,
    pieces: &[PathPieceSpec],
    ids: &[String],
    story_ids: &[String],
    undo: &mut Vec<Operation>,
) -> Result<Minted, OperationError> {
    let mut step = |doc: &mut Document, op: Operation| {
        let done = super::apply_inner(doc, &op)?;
        undo.push(done.inverse);
        Ok::<Operation, OperationError>(done.op)
    };
    for op in held_gradients(doc, node) {
        step(doc, op)?;
    }
    let kept = renamed(node, node.self_id());
    if matches!(node, NodeId::Oval(_)) {
        step(
            doc,
            Operation::ExpandAppearance {
                node: node.clone(),
                restore: None,
            },
        )?;
    }
    let copies = pieces.len() - 1;
    let mut minted: Vec<Minted> = Vec::with_capacity(copies);
    // The last piece first: each copy lands right above the item, so the
    // pieces end up in order.
    for k in (0..copies).rev() {
        let chunk = |all: &[String]| {
            let n = all.len() / copies;
            all[k * n..(k + 1) * n].to_vec()
        };
        let done = step(
            doc,
            Operation::DuplicateNodes {
                sources: vec![kept.clone()],
                dx: 0.0,
                dy: 0.0,
                ids: chunk(ids),
                story_ids: chunk(story_ids),
                bare: true,
            },
        )?;
        if let Operation::DuplicateNodes { ids, story_ids, .. } = done {
            minted.push((ids, story_ids));
        }
    }
    minted.reverse();
    for (k, piece) in pieces.iter().enumerate() {
        let target = match k {
            0 => kept.clone(),
            _ => renamed(node, &minted[k - 1].0[0]),
        };
        step(doc, outline(target.clone(), piece))?;
        let anchors: Vec<_> = piece.anchors.iter().map(|a| a.to_parse()).collect();
        step(
            doc,
            Operation::SetProperty {
                node: target,
                path: PropertyPath::FrameBounds,
                value: Value::Bounds(bounds_of(&anchors)),
            },
        )?;
    }
    let (ids, story_ids): (Vec<_>, Vec<_>) = minted.into_iter().unzip();
    Ok((ids.concat(), story_ids.concat()))
}

pub(super) fn outline(node: NodeId, piece: &PathPieceSpec) -> Operation {
    let starts = if piece.subpath_starts.is_empty() {
        vec![0]
    } else {
        piece.subpath_starts.clone()
    };
    let mut open = piece.subpath_open.clone();
    open.resize(starts.len(), false);
    Operation::SetProperty {
        node,
        path: PropertyPath::ClosePath,
        value: Value::ClosePath {
            subpath: None,
            prev_anchors: Some(piece.anchors.clone()),
            prev_subpath_starts: Some(starts),
            prev_subpath_open: Some(open),
        },
    }
}

/// What decides where an item's gradients lie.
struct Box2 {
    bounds: Bounds,
    transform: Option<[f32; 6]>,
    /// It has a path of its own: the renderer scales a radial default by the
    /// box's shorter side then.
    path: bool,
}

/// The writes that state, for each gradient fill of `node` without a start,
/// the one it is drawn with now.
fn held_gradients(doc: &Document, node: &NodeId) -> Vec<Operation> {
    let id = node.self_id();
    macro_rules! read {
        ($list:ident, $path:expr) => {
            doc.spreads
                .iter()
                .flat_map(|p| p.spread.$list.iter())
                .find(|f| f.self_id.as_deref() == Some(id))
                .map(|f| {
                    (
                        Box2 {
                            bounds: f.bounds,
                            transform: f.item_transform,
                            path: $path(f),
                        },
                        f.fill_color.clone(),
                        f.gradient_fill_start,
                        f.gradient_fill_length,
                        f.appearance.clone(),
                    )
                })
        };
    }
    let found = match node {
        NodeId::Rectangle(_) => read!(rectangles, |f: &paged_model::Rectangle| !f
            .anchors
            .is_empty()),
        NodeId::Polygon(_) => read!(polygons, |f: &paged_model::Polygon| !f.anchors.is_empty()),
        NodeId::Oval(_) => read!(ovals, |_: &paged_model::Oval| false),
        _ => None,
    };
    let Some((at, fill, start, length, mut layers)) = found else {
        return Vec::new();
    };
    let write = |path, value| Operation::SetProperty {
        node: node.clone(),
        path,
        value,
    };
    let mut ops = Vec::new();
    if let Some((start, length)) = drawn_axis(doc, &at, fill.as_deref(), start, length) {
        ops.push(write(
            PropertyPath::FrameGradientFillStart,
            Value::Lengths(start.to_vec()),
        ));
        if length.is_some() {
            ops.push(write(
                PropertyPath::FrameGradientFillLength,
                Value::Length(length),
            ));
        }
    }
    let mut changed = false;
    for layer in &mut layers {
        if layer.kind != PaintLayerKind::Fill {
            continue;
        }
        let stated = (layer.gradient_start, layer.gradient_length);
        if let Some((start, length)) =
            drawn_axis(doc, &at, layer.color.as_deref(), stated.0, stated.1)
        {
            layer.gradient_start = Some(start);
            layer.gradient_length = length.or(layer.gradient_length);
            changed = true;
        }
    }
    if changed {
        ops.push(write(
            PropertyPath::FrameAppearance,
            Value::Appearance {
                layers: layers.iter().map(PaintLayerSpec::from_model).collect(),
                prev: None,
            },
        ));
    }
    ops
}

/// The start and length `fill` is drawn with on an item that states no
/// start; `None` when it states one, or the fill is no gradient.
fn drawn_axis(
    doc: &Document,
    at: &Box2,
    fill: Option<&str>,
    start: Option<[f32; 2]>,
    length: Option<f32>,
) -> Option<([f32; 2], Option<f32>)> {
    let kind = doc.palette.gradients.get(fill?)?.kind;
    let length = length.filter(|l| l.is_finite() && *l > 0.0);
    let b = at.bounds;
    let (w, h) = (b.width(), b.height());
    // A radial fill needs both; a start alone does not move it.
    let stated = start.is_some() && (kind != GradientKind::Radial || length.is_some());
    if stated || !(w > 0.0 && h > 0.0) {
        return None;
    }
    match kind {
        GradientKind::Radial => {
            let radius = if at.path {
                2.0 * w.max(h) * w.min(h) / (w + h)
            } else {
                w.max(h)
            };
            Some(([b.left, b.bottom], Some(radius)))
        }
        GradientKind::Conic => Some(([(b.left + b.right) * 0.5, (b.top + b.bottom) * 0.5], None)),
        _ => {
            let (start, default) =
                paged_geom::gradient_axis::linear_default([b.left, b.top, w, h], at.transform);
            Some((start, Some(length.unwrap_or(default))))
        }
    }
}
