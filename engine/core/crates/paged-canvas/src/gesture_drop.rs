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

//! Where a drag lets go (engine ADR 1011, amendment 3).
//!
//! The pages of a spread share its coordinates, and the canvas lays the
//! spreads out apart from each other, so an item dragged off its spread was
//! drawn where the pointer took it while it still belonged to its spread.
//! InDesign hands it to the spread under the pointer: the page there, or the
//! pasteboard beside that spread's pages. Here that is the page under the
//! pointer, else the page nearest it, and the item keeps its place on the
//! canvas in the coordinates of its new spread. A copy made by an Alt-drag
//! lands by the same rule.

use paged_mutate::{NodeId, Operation};
use paged_renderer::BuiltPage;

use crate::gesture::{
    constrain_to_dominant_axis, gesture_ops, GestureError, GestureSession, GestureType,
    NodeSnapshot,
};
use crate::model::FrameMutationOutcome;
use crate::snap_pages::snapshot_aabb_in_spread;
use crate::CanvasModel;

/// The spread a drag let go over.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct DropTarget {
    /// Its index and `Self` id.
    pub(crate) index: usize,
    pub(crate) spread_id: String,
    /// What carries a point of the dragged items' spread to the same place
    /// on the canvas in this spread's coordinates, pt.
    pub(crate) offset: (f32, f32),
}

/// A duplicate's copies, each with the root it is a copy of.
pub(crate) type Copies = Vec<(NodeId, NodeId)>;

impl CanvasModel {
    /// The commit's op, applied to the scene the gesture started from.
    /// Answers a duplicate's copies, each with the root it is a copy of.
    pub(crate) fn commit_restored(
        &mut self,
        session: &GestureSession,
        delta: (f32, f32),
    ) -> Result<(FrameMutationOutcome, Option<Copies>), GestureError> {
        // Step 2: build the canonical op (Batch when N>1).
        // Phase H — Alt+Translate commits as ONE paste of a copy of the
        // dragged items (`InsertSnippet`, ADR 193); the originals stay put.
        // For all other gesture types, emit per-snapshot SetProperty ops.
        // v80 (engine ADR 1302) — a selection found not to copy was
        // previewed as a move, and commits as one.
        let duplicate = session.modifiers.alt
            && matches!(session.gesture, GestureType::Translate)
            && !matches!(session.duplicate_check, Some(Some(_)));
        let mut copies = None;
        let ops: Vec<Operation> = if duplicate {
            // Track K, engine ADR 1011 amendment 3 — the copy lands on the
            // spread the pointer let go over (`gesture_drop`).
            let destination = self.drop_target(session, delta);
            // K-spec hook: when crossing into a different spread,
            // the JS spec captures this console line to confirm
            // the gesture-spine half of cross-spread routing fired.
            #[cfg(target_arch = "wasm32")]
            if destination.is_some() {
                web_sys::console::log_1(&"[K-debug] dest spread origin = (resolved)".into());
            }
            let duplicate = self
                .alt_duplicate_ops(&session.snapshots, delta, destination.as_ref())
                .map_err(GestureError::DuplicateRefused)?;
            copies = Some(duplicate.copies);
            duplicate.ops
        } else if let Some(ops) = self.moved_onto_drop(session, delta) {
            // Engine ADR 1011, amendment 3 — a move let go over another
            // spread hands its items to that spread.
            ops
        } else {
            gesture_ops(session, delta)
        };
        let op = if ops.len() == 1 {
            ops.into_iter().next().unwrap()
        } else {
            Operation::Batch { ops }
        };
        // Step 3: apply through the canonical bridge so the log entry
        // is `LoggedMutation::Frame(AppliedOperation)`.
        let outcome = self
            .apply_operation(op)
            .map_err(|e| GestureError::Mutate(format!("{e:?}")))?;
        Ok((outcome, copies))
    }

    /// The spread under the pointer once the drag has moved `delta`, when
    /// it is another than the one every dragged item is on; `None` while
    /// the pointer stays over its own spread, for a selection on several
    /// spreads, and from or onto a turned or scaled spread.
    pub(crate) fn drop_target(
        &self,
        session: &GestureSession,
        delta: (f32, f32),
    ) -> Option<DropTarget> {
        let source = session.snapshots.first()?.spread;
        if session.snapshots.iter().any(|s| s.spread != source) {
            return None;
        }
        let delta = effective_delta(session, delta);
        let [t, l, b, r] = union_box(&session.snapshots)?;
        let centre = ((l + r) * 0.5 + delta.0, (t + b) * 0.5 + delta.1);
        // The pointer, from where it went down on the spread; a gesture begun
        // without a press point lets go where the selection's centre is.
        let grip = session
            .anchor_spread
            .map_or(centre, |(x, y)| (x + delta.0, y + delta.1));
        let pages = self.pages_by_spread();
        let near = |spread: usize, at: (f32, f32)| {
            pages
                .iter()
                .filter(|(_, s)| *s == spread)
                .map(|(p, _)| *p)
                .min_by(|a, b| spread_distance(a, at).total_cmp(&spread_distance(b, at)))
        };
        let home = near(source, grip)?;
        let pointer = on_canvas(home, grip);
        let (over, dest) = pages
            .iter()
            .rev()
            .find(|(p, _)| canvas_distance(p, pointer) == 0.0)
            .or_else(|| {
                pages.iter().min_by(|(a, _), (b, _)| {
                    canvas_distance(a, pointer).total_cmp(&canvas_distance(b, pointer))
                })
            })
            .copied()?;
        // A turned or scaled spread keeps what is dragged off it (and takes
        // nothing): its items and the canvas do not share a scale.
        if dest == source || !upright(home) || !upright(over) {
            return None;
        }
        // The page that draws the items where they were let go.
        let from = near(source, centre)?;
        let (a, b) = (shift(from), shift(over));
        Some(DropTarget {
            index: dest,
            spread_id: self.scene.spreads[dest].spread.self_id.clone()?,
            offset: (a.0 - b.0, a.1 - b.1),
        })
    }

    /// The items a drag onto another spread hands over: the dragged items
    /// at the top of their spread, as `MoveNode`s in their z order there.
    /// `None` when one of them cannot go — a member of a group that stays,
    /// an item pasted into another, an item `MoveNode` does not carry — and
    /// the drag then moves them on their own spread, as before.
    pub(crate) fn handed_over(
        &self,
        snapshots: &[NodeSnapshot],
        target: &DropTarget,
    ) -> Option<Vec<Operation>> {
        let source = &self.scene.spreads.get(snapshots.first()?.spread)?.spread;
        let refs = snapshots
            .iter()
            .map(|s| Some((ref_of_id(source, s.node_id.self_id())?, s)))
            .collect::<Option<Vec<_>>>()?;
        let moving: std::collections::HashSet<_> = refs.iter().map(|(r, _)| *r).collect();
        let mut roots = Vec::new();
        for (r, snap) in &refs {
            match holder(source, *r, snap.node_id.self_id()) {
                // An item goes with what holds it, or not at all.
                Some(h) if moving.contains(&h) => continue,
                Some(_) => return None,
                None => roots.push((*r, snap.node_id.clone())),
            }
        }
        let z = |r: &paged_model::FrameRef| source.frames_in_order.iter().position(|f| f == r);
        roots.sort_by_key(|(r, _)| z(r));
        // Each lands at the end of its kind's list there (a group's place
        // is its members' and is not counted).
        let dest = &self.scene.spreads.get(target.index)?.spread;
        let mut ends = [
            dest.text_frames.len(),
            dest.rectangles.len(),
            dest.ovals.len(),
            dest.graphic_lines.len(),
            dest.polygons.len(),
        ];
        let ops = roots.into_iter().map(|(r, node)| {
            use paged_model::FrameRef as F;
            let kind = match r {
                F::TextFrame(_) => Some(0),
                F::Rectangle(_) => Some(1),
                F::Oval(_) => Some(2),
                F::GraphicLine(_) => Some(3),
                F::Polygon(_) => Some(4),
                _ => None,
            };
            let position = kind.map_or(0, |k| {
                ends[k] += 1;
                ends[k] - 1
            });
            Operation::MoveNode {
                node,
                new_parent: NodeId::Spread(target.spread_id.clone()),
                position,
            }
        });
        Some(ops.collect())
    }

    /// Engine ADR 1011, amendment 3 — the commit of a move let go over
    /// another spread: every dragged item written where it lies there, then
    /// handed over (one batch, so one undo step puts it all back). `None`
    /// when the drag stays on its spread or its items cannot go, and when
    /// the session may not move them across (a template's restack grant).
    pub(crate) fn moved_onto_drop(
        &self,
        session: &GestureSession,
        delta: (f32, f32),
    ) -> Option<Vec<Operation>> {
        if !matches!(session.gesture, GestureType::Translate) {
            return None;
        }
        let target = self.drop_target(session, delta)?;
        let handover = self.handed_over(&session.snapshots, &target)?;
        let (dx, dy) = effective_delta(session, delta);
        let mut there = session.clone();
        there.modifiers.shift = false;
        let delta = (dx + target.offset.0, dy + target.offset.1);
        let mut ops = gesture_ops(&there, delta);
        ops.extend(handover);
        let batch = Operation::Batch { ops };
        paged_mutate::check(&self.scene, &batch, &self.session_policy).ok()?;
        match batch {
            Operation::Batch { ops } => Some(ops),
            _ => None,
        }
    }

    /// Every built page the scene knows, with the index of its spread.
    fn pages_by_spread(&self) -> Vec<(&BuiltPage, usize)> {
        let mut spread_of = std::collections::HashMap::new();
        for (i, parsed) in self.scene.spreads.iter().enumerate() {
            for page in &parsed.spread.pages {
                if let Some(id) = page.self_id.as_deref() {
                    spread_of.insert(id, i);
                }
            }
        }
        self.built
            .pages
            .iter()
            .filter_map(|p| Some((p, *spread_of.get(p.id.as_str())?)))
            .collect()
    }
}

/// The move a translate makes of `delta`: along one axis with Shift.
fn effective_delta(session: &GestureSession, delta: (f32, f32)) -> (f32, f32) {
    if session.modifiers.shift && matches!(session.gesture, GestureType::Translate) {
        constrain_to_dominant_axis(delta)
    } else {
        delta
    }
}

/// The box around `snapshots`, `[top, left, bottom, right]` in their
/// spread's coordinates.
fn union_box(snapshots: &[NodeSnapshot]) -> Option<[f32; 4]> {
    snapshots
        .iter()
        .map(snapshot_aabb_in_spread)
        .filter(|b| b.iter().all(|v| v.is_finite()))
        .reduce(|a, b| {
            [
                a[0].min(b[0]),
                a[1].min(b[1]),
                a[2].max(b[2]),
                a[3].max(b[3]),
            ]
        })
}

/// Whether `page`'s spread lies on the canvas unturned and at its size.
fn upright(page: &BuiltPage) -> bool {
    let [a, b, c, d, ..] = page.spread_transform.0;
    (a - 1.0).abs() < 1e-6 && b.abs() < 1e-6 && c.abs() < 1e-6 && (d - 1.0).abs() < 1e-6
}

/// Where the coordinates of `page`'s spread start on the canvas.
fn shift(page: &BuiltPage) -> (f32, f32) {
    (
        page.canvas_origin.0 - page.spread_origin.0,
        page.canvas_origin.1 - page.spread_origin.1,
    )
}

/// A point of `page`'s spread on the canvas.
fn on_canvas(page: &BuiltPage, (x, y): (f32, f32)) -> (f32, f32) {
    let (sx, sy) = shift(page);
    (x + sx, y + sy)
}

fn distance_to(origin: (f32, f32), size: (f32, f32), (x, y): (f32, f32)) -> f32 {
    let dx = (origin.0 - x).max(x - origin.0 - size.0).max(0.0);
    let dy = (origin.1 - y).max(y - origin.1 - size.1).max(0.0);
    dx.hypot(dy)
}

/// How far a point of the page's spread lies from the page.
fn spread_distance(page: &BuiltPage, at: (f32, f32)) -> f32 {
    distance_to(page.spread_origin, (page.width_pt, page.height_pt), at)
}

/// How far a point on the canvas lies from the page.
fn canvas_distance(page: &BuiltPage, at: (f32, f32)) -> f32 {
    distance_to(page.canvas_origin, (page.width_pt, page.height_pt), at)
}

/// The item that holds `r`: its group, the frame it is pasted into, or the
/// item whose opacity mask it is.
fn holder(
    spread: &paged_model::Spread,
    r: paged_model::FrameRef,
    id: &str,
) -> Option<paged_model::FrameRef> {
    if let Some(g) = spread.groups.iter().position(|g| g.members.contains(&r)) {
        return Some(paged_model::FrameRef::Group(g));
    }
    let host = spread
        .nested_children
        .iter()
        .find(|(_, children)| children.contains(&r))
        .map(|(host, _)| host.as_str())
        .or_else(|| {
            let mut masks = spread.opacity_masks.iter();
            masks
                .find(|(_, m)| m.mask_item == id)
                .map(|(target, _)| target.as_str())
        })?;
    // A holder no ref names (malformed input) holds it all the same.
    Some(ref_of_id(spread, host).unwrap_or(paged_model::FrameRef::Instance(usize::MAX)))
}

/// The ref of the page item with `Self` id `id`, of a kind `MoveNode`
/// carries.
fn ref_of_id(spread: &paged_model::Spread, id: &str) -> Option<paged_model::FrameRef> {
    use paged_model::FrameRef;
    fn index<'a>(mut ids: impl Iterator<Item = Option<&'a str>>, id: &str) -> Option<usize> {
        ids.position(|s| s == Some(id))
    }
    index(spread.text_frames.iter().map(|f| f.self_id.as_deref()), id)
        .map(FrameRef::TextFrame)
        .or_else(|| {
            index(spread.rectangles.iter().map(|f| f.self_id.as_deref()), id)
                .map(FrameRef::Rectangle)
        })
        .or_else(|| {
            index(spread.ovals.iter().map(|f| f.self_id.as_deref()), id).map(FrameRef::Oval)
        })
        .or_else(|| {
            index(
                spread.graphic_lines.iter().map(|f| f.self_id.as_deref()),
                id,
            )
            .map(FrameRef::GraphicLine)
        })
        .or_else(|| {
            index(spread.polygons.iter().map(|f| f.self_id.as_deref()), id).map(FrameRef::Polygon)
        })
        .or_else(|| {
            index(spread.groups.iter().map(|g| g.self_id.as_deref()), id).map(FrameRef::Group)
        })
}
