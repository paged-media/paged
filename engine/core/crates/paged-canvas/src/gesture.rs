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

//! Direct-manipulation gesture spine.
//!
//! A gesture has a four-phase lifecycle that mirrors
//! `docs/design/canvas-interaction.md` §2.1: **begin** snapshots the
//! committed state, **update** mutates a preview in place and returns
//! the dirty pages, **commit** reverts the preview and re-applies the
//! diff through `paged_mutate::apply` so the unified undo log gets a
//! single canonical entry (AC-E-13). **cancel** restores the snapshot.
//!
//! Phase B ships **Translate only**. Resize/Rotate/Scale variants of
//! `GestureType` are reserved for Phases C/D — the discriminant is
//! present so the channel envelope stays stable.
//!
//! Preview rendering model: the simplest viable approach for v1 is to
//! mutate `CanvasModel::scene` directly + rebuild on every update.
//! That's already what `apply_mutation` does for text edits, so the
//! rebuild path is well-trodden. A future v2 will swap in an
//! ephemeral overlay (`docs/design/canvas-interaction.md` §3.4) that the
//! display-list build composes — only worth the complexity once
//! per-update rebuild perf hits a wall.

use paged_model::Bounds;
use paged_mutate::{NodeId, Operation, PropertyPath, Value};
use paged_renderer::PageId;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tsify_next::Tsify;

use crate::element_selection::ElementId;
use crate::model::{CanvasModel, FrameMutationOutcome};

// ---------------------------------------------------------------------------
// SharedArrayBuffer layout for raw gesture updates.
//
// The gesture SAB is the one-slot mailbox the main thread writes
// pointer deltas into and the worker drains every tick. The producer
// (main thread) writes the slot atomically and bumps the generation
// counter; the consumer (worker) coalesces — only the latest record
// per drain matters. Mirrors the camera SAB pattern in
// `crate::camera`.
//
// Layout (little-endian, 32-byte buffer, eight u32 words):
//
//   word 0:  handle_lo  (u32) — gesture handle low word
//   word 1:  handle_hi  (u32) — gesture handle high word
//   word 2:  dx         (f32) — pointer-delta x (page-local pt)
//   word 3:  dy         (f32) — pointer-delta y (page-local pt)
//   word 4:  modifiers  (u32) — bit 0 = shift, bit 1 = alt, bit 2 = disable_snap
//   word 5:  seq        (u32) — bumps on every producer write
//   word 6:  gen_lo     (u32) — generation low (Atomics.add target)
//   word 7:  gen_hi     (u32) — generation high
//
// This is the canonical layout. The TS-side mirror in
// `packages/client/src/sab/gesture.ts` consumes the byte size
// via `gestureSabBytes()` on the wasm module and asserts the offsets
// match at worker init; any drift fires a `protocolMismatch` warning
// like the `PROTOCOL_VERSION` check next door.

/// Total bytes the gesture SAB occupies. The producer (JS) allocates
/// `new SharedArrayBuffer(GESTURE_SAB_BYTES)`; the consumer maps the
/// same buffer.
pub const GESTURE_SAB_BYTES: usize = 32;

/// u32 word index of the gesture handle's low 32 bits.
pub const GESTURE_OFFSET_HANDLE_LO: usize = 0;
/// u32 word index of the gesture handle's high 32 bits.
pub const GESTURE_OFFSET_HANDLE_HI: usize = 1;
/// u32 word index of the pointer-delta x (f32 reinterpreted).
pub const GESTURE_OFFSET_DX: usize = 2;
/// u32 word index of the pointer-delta y (f32 reinterpreted).
pub const GESTURE_OFFSET_DY: usize = 3;
/// u32 word index of the modifier bit-mask.
pub const GESTURE_OFFSET_MODIFIERS: usize = 4;
/// u32 word index of the producer's monotone seq counter.
pub const GESTURE_OFFSET_SEQ: usize = 5;
/// u32 word index of the generation counter's low 32 bits.
pub const GESTURE_OFFSET_GEN_LO: usize = 6;
/// u32 word index of the generation counter's high 32 bits.
pub const GESTURE_OFFSET_GEN_HI: usize = 7;

/// Bit mask: shift held during this update.
pub const GESTURE_MODIFIER_SHIFT: u32 = 1 << 0;
/// Bit mask: alt held during this update.
pub const GESTURE_MODIFIER_ALT: u32 = 1 << 1;
/// Bit mask: ctrl (snap-bypass) held during this update.
/// Plan-2 §8.4 — passing this bit short-circuits the snap pass.
pub const GESTURE_MODIFIER_DISABLE_SNAP: u32 = 1 << 2;

/// Tsify-exposed snapshot of the SAB layout. The TS-side worker glue
/// reads this once at startup and asserts its own hardcoded mirror
/// matches; any drift triggers a `protocolMismatch` warning identical
/// to the `PROTOCOL_VERSION` reconciliation. Keeping the layout in
/// Rust lets a single edit drive both sides — TS sees the new value
/// the next time wasm rebuilds.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GestureSabLayout {
    pub bytes: u32,
    pub offset_handle_lo: u32,
    pub offset_handle_hi: u32,
    pub offset_dx: u32,
    pub offset_dy: u32,
    pub offset_modifiers: u32,
    pub offset_seq: u32,
    pub offset_gen_lo: u32,
    pub offset_gen_hi: u32,
    pub modifier_shift: u32,
    pub modifier_alt: u32,
    pub modifier_disable_snap: u32,
}

impl GestureSabLayout {
    /// Canonical layout — single source of truth for the gesture SAB
    /// contract. The wasm wrapper hands this value to the TS side
    /// (see `paged-canvas-wasm::gestureSabLayout`).
    pub const fn canonical() -> Self {
        Self {
            bytes: GESTURE_SAB_BYTES as u32,
            offset_handle_lo: GESTURE_OFFSET_HANDLE_LO as u32,
            offset_handle_hi: GESTURE_OFFSET_HANDLE_HI as u32,
            offset_dx: GESTURE_OFFSET_DX as u32,
            offset_dy: GESTURE_OFFSET_DY as u32,
            offset_modifiers: GESTURE_OFFSET_MODIFIERS as u32,
            offset_seq: GESTURE_OFFSET_SEQ as u32,
            offset_gen_lo: GESTURE_OFFSET_GEN_LO as u32,
            offset_gen_hi: GESTURE_OFFSET_GEN_HI as u32,
            modifier_shift: GESTURE_MODIFIER_SHIFT,
            modifier_alt: GESTURE_MODIFIER_ALT,
            modifier_disable_snap: GESTURE_MODIFIER_DISABLE_SNAP,
        }
    }
}

/// Opaque, monotone handle returned by `begin_gesture`. Callers pass
/// it back to `update_gesture` / `commit_gesture` / `cancel_gesture`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
pub struct GestureHandle(pub u64);

/// Phase A→F gesture taxonomy. Translate ships in Phase B, Resize in
/// Phase C; Rotate / Scale stay reserved for Phase D.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum GestureType {
    /// Drag the node(s) by the pointer delta. Un-rotated frames edit
    /// `FrameBounds`. Rotated frames are rejected in Phase B and pick
    /// up `FrameTransform` support in Phase D.
    Translate,
    /// Phase C — resize via an edge / corner handle. The handle id
    /// identifies which of the eight handles the pointer grabbed.
    Resize { handle: ResizeHandle },
    /// Reserved (Phase D). Rotate about a pivot.
    Rotate,
    /// Phase D — scale about a pivot, by the ratio of the pointer's and
    /// the anchor's offsets from it. InDesign's rule for the axes
    /// (`tooling/oracle/indesign/scale-frame-probe.jsx`): ONE target — a
    /// frame or a group — scales along its own axes, so a rotated one
    /// stays a rectangle at its angle and a side handle changes only the
    /// dimension along its axis; SEVERAL targets scale as one unit along
    /// the page axes, even when they share a rotation, which shears the
    /// rotated ones exactly as InDesign does.
    Scale,
    /// Editor-ops — horizontal shear about the selection pivot (the
    /// Shear tool). The drag's x-delta, normalised by the grabbed
    /// point's lever arm from the pivot, becomes the shear factor
    /// `k` in `x' = x + k·(y − pivot.y)`; Shift snaps the shear
    /// angle to 15° steps. Commits as `FrameTransform`, like
    /// Rotate/Scale.
    Shear,
    /// Phase F — translate the image content *inside* a frame. Edits
    /// the Rectangle's `image_item_transform`'s tx/ty by the pointer
    /// delta; the frame's own bounds + ItemTransform stay put. This
    /// is the "content grabber" pattern InDesign exposes when the
    /// user dives into an image frame.
    TranslateContent,
    /// Phase G — rotate the placed image inside its frame about the
    /// frame's centroid. Edits `image_item_transform`'s 2×2 + tx/ty.
    /// The frame itself stays still.
    RotateContent,
    /// Phase G — scale the placed image inside its frame about the
    /// anchor's pivot (the opposite content handle a handle drag names;
    /// the frame's centroid when it names none). Like one selected item
    /// under [`GestureType::Scale`], the image scales along its own axes
    /// (the frame's transform composed with its own), so it stays a
    /// rectangle at its angle. Edits `image_item_transform`; the frame
    /// stays still.
    ScaleContent,
    /// Phase H — drag a single Bezier control point on a `Polygon`'s
    /// path. The address picks which anchor + which role (anchor,
    /// left, right). The delta moves the point in the polygon's
    /// inner coordinate system; for un-rotated polygons that equals
    /// world coords, so the gesture math passes through.
    PathEdit {
        address: paged_mutate::PathPointAddress,
    },
}

/// Phase C — one of the eight handles on a selection rectangle's
/// oriented bbox. Cardinal handles move a single edge; diagonal
/// handles move two edges at once. Naming follows the compass
/// convention every creative tool uses (NW / N / NE / W / E / SW /
/// S / SE).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum ResizeHandle {
    North,
    South,
    East,
    West,
    NorthEast,
    NorthWest,
    SouthEast,
    SouthWest,
}

impl ResizeHandle {
    pub(crate) fn moves_north(self) -> bool {
        matches!(self, Self::North | Self::NorthEast | Self::NorthWest)
    }
    pub(crate) fn moves_south(self) -> bool {
        matches!(self, Self::South | Self::SouthEast | Self::SouthWest)
    }
    pub(crate) fn moves_west(self) -> bool {
        matches!(self, Self::West | Self::NorthWest | Self::SouthWest)
    }
    pub(crate) fn moves_east(self) -> bool {
        matches!(self, Self::East | Self::NorthEast | Self::SouthEast)
    }
    fn is_corner(self) -> bool {
        matches!(
            self,
            Self::NorthEast | Self::NorthWest | Self::SouthEast | Self::SouthWest
        )
    }
    fn is_horizontal_edge(self) -> bool {
        matches!(self, Self::North | Self::South)
    }
}

/// Modifier state captured on each pointer event. `shift` constrains
/// the gesture (snap rotation to 15°, lock aspect on resize / scale).
/// `alt` resizes from centre.
///
/// `disable_snap` (Ctrl) makes the snap pass an identity transform on
/// the delta — InDesign-style "temporarily disable snap" affordance
/// per plan-2 §8.4. Optional on the wire so older callers keep
/// compiling (defaults to `false`).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GestureModifiers {
    pub shift: bool,
    pub alt: bool,
    #[serde(default)]
    #[tsify(optional)]
    pub disable_snap: bool,
}

/// Phase D — anchor point passed at `begin_gesture` for gestures that
/// need to know where the user started dragging (rotate / scale; also
/// rotated-frame translate to support world-space delta math).
/// Page-local coords + the page id; the model converts to spread
/// coords by adding the page's spread origin.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GestureAnchor {
    pub page_id: PageId,
    pub point_in_page: (f32, f32),
    /// C-67 — the point Rotate / Scale / Shear turn about, page-local on
    /// the same page as `point_in_page`. Absent (every caller before it
    /// existed) keeps the union centroid of the targets — Illustrator's
    /// default reference point; a click-to-set pivot, a reference-point
    /// grid or "about a corner" pass it. Additive (`serde(default)`), so
    /// it needs no protocol bump.
    #[serde(default)]
    #[tsify(optional)]
    pub pivot_in_page: Option<(f32, f32)>,
    /// Free Transform (editor ADR 295) — the axis a `Shear` slants along.
    /// Absent (every caller before it existed) is [`ShearAxis::X`], the
    /// horizontal shear the Shear tool has always made; `Y` is the
    /// vertical shear a side handle of the Free Transform box drives
    /// (`y' = y + k·(x − pivot.x)`). Ignored by every other gesture.
    /// Additive (`serde(default)`), so it needs no protocol bump.
    #[serde(default)]
    #[tsify(optional)]
    pub shear_axis: Option<ShearAxis>,
}

/// The axis a [`GestureType::Shear`] slants along (see
/// [`GestureAnchor::shear_axis`]).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ShearAxis {
    /// `x' = x + k·(y − pivot.y)`: the drag's x-delta over the grabbed
    /// point's vertical lever arm.
    #[default]
    X,
    /// `y' = y + k·(x − pivot.x)`: the drag's y-delta over the grabbed
    /// point's horizontal lever arm.
    Y,
}

/// Pre-gesture snapshot of one node. Captured at `begin_gesture` so
/// `commit_gesture` can revert + re-apply for a clean inverse, and
/// `cancel_gesture` can restore byte-for-byte.
/// Phase E — result of one `update_gesture` call. Carries dirty
/// pages + the active snap lines for the overlay.
#[derive(Debug, Clone, Default)]
pub struct GestureUpdateResult {
    pub page_ids: Vec<PageId>,
    pub snap_lines: Vec<crate::snap::SnapLine>,
    /// v80 (engine ADR 1302) — Alt is held in a Translate whose selection
    /// cannot be duplicated: the drag moves the selection, as its commit
    /// will, and this says why no copy is made.
    pub duplicate_refused: Option<DuplicateRefusal>,
}

/// v80 (engine ADR 1302) — why an Alt-drag cannot copy its selection
/// (`UXI-SEL-007`, D-16): the item that stops the copy and the reason, in
/// words a user can read. The copy is all or nothing: one item that cannot
/// be copied stops it whole.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateRefusal {
    pub id: ElementId,
    pub reason: String,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct NodeSnapshot {
    /// Kept for diagnostics: the channel envelope echoes the element
    /// id back on every gesture reply, and tests assert against it.
    pub(crate) id: ElementId,
    pub(crate) node_id: NodeId,
    pub(crate) bounds: Bounds,
    pub(crate) item_transform: Option<[f32; 6]>,
    /// Phase F — Rectangle's inner image transform at gesture start.
    /// `None` for TextFrames or for Rectangles that aren't image
    /// frames. Used only by `TranslateContent`.
    pub(crate) image_item_transform: Option<[f32; 6]>,
    /// Phase H — Polygon's `PathAnchor` array at gesture start.
    /// Empty for non-Polygon shapes. Used by `PathEdit` so the
    /// preview can recompute the new point from snapshot + delta on
    /// every update.
    pub(crate) path_anchors: Vec<paged_model::PathAnchor>,
    /// C-78 — whether the renderer draws this item from its PATH rather
    /// than from its box (the renderer's own answer, per kind: a line or
    /// a pen path with anchors, a `<Rectangle>` with more than four, a
    /// text frame whose path is not a plain box). Such an item cannot be
    /// translated by moving its `bounds` — nothing painted follows — so
    /// `Translate` writes its `ItemTransform` instead.
    pub(crate) drawn_from_path: bool,
    /// v80 (engine ADR 1302) — where each subpath of `path_anchors` starts
    /// (a compound path's), kept by a resize that carries the path.
    pub(crate) path_starts: Vec<usize>,
    /// The spread that holds the item (its index in the document): the
    /// pages of every spread share the same coordinates, so a place alone
    /// does not name a page.
    pub(crate) spread: usize,
}

/// One active gesture. Lives on `CanvasModel`. Only one gesture is
/// active at a time — the channel rejects `begin_gesture` when
/// `active_gesture` is `Some`.
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub(crate) struct GestureSession {
    pub(crate) handle: GestureHandle,
    pub(crate) gesture: GestureType,
    pub(crate) snapshots: Vec<NodeSnapshot>,
    /// Cumulative (dx, dy) in document-space pt since `begin_gesture`.
    /// `None` until the first `update_gesture` call so a begin+commit
    /// pair with no pointer motion is a clean no-op.
    pub(crate) current_delta: Option<(f32, f32)>,
    pub(crate) modifiers: GestureModifiers,
    /// Phase D — anchor point in spread coords (resolved at begin
    /// from the caller's page-local input). Used by rotate / scale.
    pub anchor_spread: Option<(f32, f32)>,
    /// Phase D — pivot in spread coords. For rotate / scale / shear this
    /// is the centre of the selection's box (ADR 191): one item's or one
    /// group's own box, the axis-aligned box of several.
    pub pivot_spread: Option<(f32, f32)>,
    /// The axis a `Shear` slants along (from the anchor; X when absent).
    pub(crate) shear_axis: ShearAxis,
    /// Phase G — camera scale (px/pt) at begin time, used by the
    /// snap pass to convert its CSS-px tolerance to doc-space pt.
    /// `None` defaults to `1.0` (legacy behavior).
    pub camera_scale: Option<f32>,
    /// The axes a `Scale` works along, as the 2×2 linear part of a
    /// spread-space transform: a single target's own (see
    /// [`GestureType::Scale`]). `None` is the page axes.
    pub(crate) scale_frame: Option<[f32; 4]>,
    /// Every snapshotted GROUP's place, keyed by its `Self` id: the
    /// spread-space frame of its parent group (`None` at top level) and
    /// whether that parent moves in this session too. A group's stored
    /// transform is relative to its parent, so a group whose parent moves
    /// keeps it, and one whose parent stays takes the move seen from the
    /// parent's frame (see `paged_mutate::group_frame`).
    pub(crate) group_frames: std::collections::HashMap<String, GroupFrame>,
    /// R6 (GF-1) — a `Resize` of a selection holding a GROUP resizes the
    /// selection's box, not each item's bounds: a group has no bounds of
    /// its own to write. The box is scaled about the handle opposite the
    /// one dragged (the centre with Alt) along its own axes, and that
    /// scale is composed into every leaf's transform, the groups keeping
    /// theirs (ADR 191). `None` for a selection of leaves,
    /// which resize their bounds.
    pub(crate) resize_box: Option<SelectionBox>,
    /// v79 (engine ADR 193, amendment 1) — while Alt is held in a
    /// Translate the preview is the duplicate the commit will make: the
    /// originals at rest and a copy at the dragged position. These are the
    /// inverse ops that take the copy out of the scene again, newest last;
    /// `None` while the preview moves the originals.
    pub(crate) preview_copies: Option<Vec<Operation>>,
    /// v79 (engine ADR 125, amendment 2) — the snap targets the gesture
    /// holds, for the release hysteresis.
    pub(crate) snap_hold: crate::snap::SnapHold,
    /// v80 (engine ADR 1302) — whether the selection can be duplicated,
    /// once an Alt-drag asked: `None` until then, `Some(None)` when it can,
    /// `Some(Some(why))` when it cannot. A property of the selection, not
    /// of the pointer, so it is decided once.
    pub(crate) duplicate_check: Option<Option<DuplicateRefusal>>,
}

/// The box a transform of the selection works on: `bounds` in the box's
/// own space, placed in spread space by `placement` (`None` = the page
/// axes). One item's own box, one group's box (its members' outlines in
/// the group's space, `group_box`), or the axis-aligned union of several.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct SelectionBox {
    pub(crate) bounds: Bounds,
    pub(crate) placement: Option<[f32; 6]>,
}

impl SelectionBox {
    /// The box's centre, spread space: the default reference point.
    fn centre(&self) -> (f32, f32) {
        let b = self.bounds;
        paged_geom::affine::apply(
            &self.placement.unwrap_or(IDENTITY),
            (b.left + b.right) * 0.5,
            (b.top + b.bottom) * 0.5,
        )
    }

    /// The box's four corners, spread space.
    fn corners(&self) -> [(f32, f32); 4] {
        let b = self.bounds;
        let m = self.placement.unwrap_or(IDENTITY);
        [
            paged_geom::affine::apply(&m, b.left, b.top),
            paged_geom::affine::apply(&m, b.right, b.top),
            paged_geom::affine::apply(&m, b.right, b.bottom),
            paged_geom::affine::apply(&m, b.left, b.bottom),
        ]
    }

    /// The spread-space matrix a handle drag of `delta` applies: the box
    /// resized in its own space by the frame resize rule
    /// ([`apply_resize`]: the dragged edges move, Alt from the centre,
    /// Shift keeps the aspect), as the scale + shift that maps the old box
    /// onto the new one, conjugated by the placement.
    pub(crate) fn resize_matrix(
        &self,
        handle: ResizeHandle,
        delta: (f32, f32),
        modifiers: GestureModifiers,
    ) -> [f32; 6] {
        use paged_mutate::path_math::{affine_inverse, affine_multiply};
        let b = self.bounds;
        let local = inverse_rotate_delta(self.placement, delta);
        let nb = apply_resize(b, handle, local, modifiers);
        // A box with no extent along an axis (a group of one straight
        // line) cannot be scaled along it; it keeps that size.
        let ratio = |new: f32, old: f32| {
            if old.abs() < 1e-6 {
                1.0
            } else {
                new / old
            }
        };
        let sx = ratio(nb.right - nb.left, b.right - b.left);
        let sy = ratio(nb.bottom - nb.top, b.bottom - b.top);
        let local_m = [sx, 0.0, 0.0, sy, nb.left - b.left * sx, nb.top - b.top * sy];
        match self
            .placement
            .and_then(|p| affine_inverse(p).map(|pi| (p, pi)))
        {
            Some((p, pi)) => affine_multiply(p, affine_multiply(local_m, pi)),
            None => local_m,
        }
    }
}

/// See [`GestureSession::group_frames`].
#[derive(Debug, Clone, Copy)]
pub(crate) struct GroupFrame {
    pub(crate) parent_frame: Option<[f32; 6]>,
    pub(crate) parent_moves: bool,
}

/// Phase D — the effect a gesture has on one node, dispatched per
/// `GestureType`. `update_gesture` writes it to the scene as a
/// preview; `commit_gesture` converts it to the canonical
/// `paged_mutate::Operation`. Splitting bounds vs transform here means
/// the rest of the spine doesn't have to branch on the gesture kind
/// at every step.
#[derive(Debug, Clone)]
enum NodeMutation {
    /// FrameBounds change (un-rotated translate, resize). Transform
    /// stays at its snapshot value.
    Bounds(Bounds),
    /// FrameTransform change (rotate, scale, rotated-frame translate).
    /// Bounds stay at their snapshot value.
    Transform(Option<[f32; 6]>),
    /// Phase F — Rectangle's inner image transform (content grabber).
    /// Frame's own bounds + ItemTransform stay put.
    ImageTransform(Option<[f32; 6]>),
    /// Phase H — single Bezier handle on a Polygon's PathPointArray.
    PathPoint {
        address: paged_mutate::PathPointAddress,
        position: [f32; 2],
    },
    /// v80 (engine ADR 1302) — the resize of an item drawn from its path:
    /// the new box and the path carried into it, so the drawing follows
    /// the handles and the box keeps describing the path.
    Reshape {
        bounds: Bounds,
        anchors: Vec<paged_model::PathAnchor>,
    },
}

#[derive(Debug, Error)]
pub enum GestureError {
    #[error("no document loaded")]
    NoDocument,
    #[error("gesture {0:?} not supported in Phase B")]
    UnsupportedGesture(GestureType),
    #[error("a gesture is already active (handle={0:?})")]
    AlreadyActive(GestureHandle),
    #[error("gesture handle does not match the active gesture")]
    HandleMismatch,
    #[error("element not found: {0:?}")]
    ElementNotFound(ElementId),
    #[error("element is rotated; resize on rotated frames is deferred to a later phase")]
    RotatedFrameUnsupported,
    #[error("no nodes selected for the gesture")]
    EmptySelection,
    #[error("frame mutation failed: {0}")]
    Mutate(String),
    #[error("gesture requires an anchor point (begin_gesture's anchor was None)")]
    MissingAnchor,
    #[error("anchor refers to a page not in the document: {0:?}")]
    UnknownAnchorPage(PageId),
    /// C-77 — a locked item is not dragged, resized, rotated or
    /// reshaped. Refused at `begin_gesture`: its commit would be refused
    /// by the engine anyway, after the preview had moved it.
    #[error("element is locked — unlock it (elementLocked = false) to transform it: {0:?}")]
    Locked(ElementId),
    /// v75 — the session's template policy does not permit this transform
    /// of the element; refused at the start, as a lock is.
    #[error("not permitted: {1} on {0:?}")]
    NotPermitted(ElementId, String),
    /// v80 (engine ADR 1302) — an Alt-drag begun with Alt held whose
    /// selection cannot be duplicated: refused at the press, whole, before
    /// anything moves (`UXI-SEL-007`, D-16).
    #[error("the selection cannot be duplicated: {} ({:?})", .0.reason, .0.id)]
    DuplicateRefused(DuplicateRefusal),
}

impl CanvasModel {
    /// Begin a gesture against the listed elements. Snapshots their
    /// committed `(bounds, item_transform)`. Returns a handle; only
    /// one gesture may be active at a time.
    ///
    /// `anchor` is required for Rotate / Scale (the rotation pivot is
    /// implicit; the anchor is where the user's pointer was at the
    /// start of the gesture). For Translate / Resize the anchor is
    /// optional — translate uses cumulative deltas regardless and
    /// resize derives bounds-edge math from the delta alone.
    pub fn begin_gesture(
        &mut self,
        nodes: Vec<ElementId>,
        gesture: GestureType,
        anchor: Option<GestureAnchor>,
    ) -> Result<GestureHandle, GestureError> {
        self.begin_gesture_with_scale(nodes, gesture, anchor, None)
    }

    /// Phase G — explicit `camera_scale` (px/pt) so the snap pass can
    /// keep its tolerance constant in screen px. `None` falls back to
    /// `1.0` (the legacy fixed doc-space tolerance).
    pub fn begin_gesture_with_scale(
        &mut self,
        nodes: Vec<ElementId>,
        gesture: GestureType,
        anchor: Option<GestureAnchor>,
        camera_scale: Option<f32>,
    ) -> Result<GestureHandle, GestureError> {
        self.begin_gesture_with(
            nodes,
            gesture,
            anchor,
            camera_scale,
            GestureModifiers::default(),
        )
    }

    /// v79 (engine ADR 193, amendment 1) — begin with the modifiers held
    /// at the press (`UXI-GST-008`, D-06): the session starts from them,
    /// and every update replaces them with the live ones, so a gesture
    /// whose first update comes with its commit still knows Alt was down.
    pub fn begin_gesture_with(
        &mut self,
        nodes: Vec<ElementId>,
        gesture: GestureType,
        anchor: Option<GestureAnchor>,
        camera_scale: Option<f32>,
        modifiers: GestureModifiers,
    ) -> Result<GestureHandle, GestureError> {
        if let Some(active) = self.active_gesture.as_ref() {
            return Err(GestureError::AlreadyActive(active.handle));
        }
        if !matches!(
            gesture,
            GestureType::Translate
                | GestureType::Resize { .. }
                | GestureType::Rotate
                | GestureType::Scale
                | GestureType::Shear
                | GestureType::TranslateContent
                | GestureType::RotateContent
                | GestureType::ScaleContent
                | GestureType::PathEdit { .. }
        ) {
            return Err(GestureError::UnsupportedGesture(gesture));
        }
        if nodes.is_empty() {
            return Err(GestureError::EmptySelection);
        }
        // v67 — take the snap targets now, before the preview starts
        // rebuilding; `update_gesture` holds this index to the end.
        self.ensure_snap_index(false);
        // Whether the selection is ONE item, before the expansion below
        // adds a group's members: one item scales along its own axes.
        let single_target = match nodes.split_first() {
            Some((first, rest)) if rest.iter().all(|id| id.raw_id() == first.raw_id()) => {
                Some(first.raw_id().to_string())
            }
            _ => None,
        };
        // Track L — when a Group element is in the selection,
        // expand it to (Group itself, every member recursively).
        // The Group's own item_transform mutates alongside each
        // member's so the IDML reserializes with the grouped
        // transform structure intact. Members include sub-groups,
        // which expand recursively — each sub-group also has its
        // transform updated.
        let targets = nodes;
        let nodes = self.expand_group_ids(&targets);
        // C-77 — the engine refuses to move a locked item; refuse the
        // drag before its preview moves one. A group's members are in
        // `nodes` now, so a locked member stops the group too.
        if let Some(locked) = nodes.iter().find(|id| {
            self.resolve_frame_node_id(id.raw_id())
                .is_some_and(|node| paged_mutate::is_locked(&self.scene, &node))
        }) {
            return Err(GestureError::Locked(locked.clone()));
        }
        // Template permissions (engine ADR 1000): a drag the session may
        // not commit is refused before its preview moves anything.
        {
            use paged_template::Permission as P;
            let permission = match gesture {
                GestureType::Translate => P::ItemMove,
                GestureType::Rotate => P::ItemRotate,
                GestureType::TranslateContent
                | GestureType::RotateContent
                | GestureType::ScaleContent => P::ImageCrop,
                _ => P::ItemResize,
            };
            for id in &nodes {
                let requirement =
                    paged_mutate::apply::permit::Requirement::on_item(permission, id.raw_id());
                if paged_mutate::apply::permit::check_requirements(
                    &self.scene,
                    &[requirement],
                    &self.session_policy,
                )
                .is_err()
                {
                    return Err(GestureError::NotPermitted(
                        id.clone(),
                        permission.name().to_string(),
                    ));
                }
            }
        }
        let snapshots = nodes
            .iter()
            .map(|id| self.snapshot_for(id))
            .collect::<Result<Vec<_>, _>>()?;
        // v80 (engine ADR 1302) — a press with Alt held asks for a copy: a
        // selection that cannot be copied whole is refused now, with the
        // reason, instead of at the release.
        let duplicate_check = if modifiers.alt && matches!(gesture, GestureType::Translate) {
            if let Err(refusal) = self.alt_duplicate_ops(&snapshots, (0.0, 0.0), None) {
                return Err(GestureError::DuplicateRefused(refusal));
            }
            Some(None)
        } else {
            None
        };
        // Phase G — rotated-frame resize is now supported. The
        // world-space pointer delta is inverse-rotated through each
        // node's `item_transform` linear part inside
        // `compute_node_mutation` so the existing bounds-edge math
        // continues to operate in content-box space.
        // Phase D — resolve anchor to spread coords, compute pivot
        // from the union of snapshot centroids. Both are required for
        // Rotate / Scale; for Translate / Resize they're carried but
        // unused.
        let needs_anchor = matches!(
            gesture,
            GestureType::Rotate
                | GestureType::Scale
                | GestureType::Shear
                | GestureType::RotateContent
                | GestureType::ScaleContent
        );
        let anchor_spread = if let Some(a) = anchor.as_ref() {
            let origin = self
                .page(&a.page_id)
                .map(|bp| bp.spread_origin)
                .ok_or_else(|| GestureError::UnknownAnchorPage(a.page_id.clone()))?;
            Some((a.point_in_page.0 + origin.0, a.point_in_page.1 + origin.1))
        } else {
            None
        };
        if needs_anchor && anchor_spread.is_none() {
            return Err(GestureError::MissingAnchor);
        }
        let pivot_spread = if needs_anchor {
            // C-67 — an explicit pivot wins; else the union centroid.
            let explicit = match anchor.as_ref() {
                Some(a) => match a.pivot_in_page {
                    Some(p) => {
                        let origin = self
                            .page(&a.page_id)
                            .map(|bp| bp.spread_origin)
                            .ok_or_else(|| GestureError::UnknownAnchorPage(a.page_id.clone()))?;
                        Some((p.0 + origin.0, p.1 + origin.1))
                    }
                    None => None,
                },
                None => None,
            };
            // R6 (GM-1) — else the centre of the selection's box, the
            // reference point InDesign defaults to. It was the mean of
            // the snapshots' centres, where a group's zero-bounds
            // snapshot stood for a phantom point at its origin.
            Some(explicit.unwrap_or_else(|| {
                self.selection_box(&targets, &snapshots)
                    .map(|b| b.centre())
                    .unwrap_or_else(|| union_centroid_in_spread(&snapshots))
            }))
        } else {
            None
        };
        let resize_box = match gesture {
            GestureType::Resize { .. }
                if snapshots
                    .iter()
                    .any(|s| matches!(s.node_id, NodeId::Group(_))) =>
            {
                self.selection_box(&targets, &snapshots)
            }
            _ => None,
        };
        let group_frames = self.group_frames_of(&snapshots);
        let scale_frame = match (gesture, single_target) {
            (GestureType::Scale, Some(target)) => snapshots
                .iter()
                .find(|s| s.id.raw_id() == target)
                .and_then(|s| own_axes(s, &group_frames)),
            _ => None,
        };
        self.next_gesture_handle += 1;
        let handle = GestureHandle(self.next_gesture_handle);
        self.active_gesture = Some(GestureSession {
            handle,
            gesture,
            snapshots,
            current_delta: None,
            modifiers,
            anchor_spread,
            pivot_spread,
            shear_axis: anchor
                .as_ref()
                .and_then(|a| a.shear_axis)
                .unwrap_or_default(),
            camera_scale: camera_scale.filter(|s| s.is_finite() && *s > 0.0),
            scale_frame,
            group_frames,
            resize_box,
            preview_copies: None,
            snap_hold: Default::default(),
            duplicate_check,
        });
        Ok(handle)
    }

    /// Apply a pointer-delta update. Rewrites the previewed state on
    /// every snapshotted node and runs a full rebuild. Phase E — the
    /// returned result includes any active snap lines so the overlay
    /// can render them.
    pub fn update_gesture(
        &mut self,
        handle: GestureHandle,
        delta: (f32, f32),
        modifiers: GestureModifiers,
    ) -> Result<GestureUpdateResult, GestureError> {
        self.update_gesture_with_scale(handle, delta, modifiers, None)
    }

    /// v79 (engine ADR 125, amendment 2) — an update at the camera scale
    /// (px/pt) the host shows now: the snap tolerances follow a zoom made
    /// during the drag. `None` keeps the scale the session has.
    ///
    /// The preview is a function of the snapshot taken at begin, this
    /// delta and these modifiers (`UXI-GST-008`, `UXI-GST-011`): nothing
    /// accumulates across updates. With Alt held, a Translate previews the
    /// duplicate its commit makes (engine ADR 193, amendment 1).
    pub fn update_gesture_with_scale(
        &mut self,
        handle: GestureHandle,
        delta: (f32, f32),
        modifiers: GestureModifiers,
        camera_scale: Option<f32>,
    ) -> Result<GestureUpdateResult, GestureError> {
        let (session_clone, pages) = {
            let session = self
                .active_gesture
                .as_mut()
                .ok_or(GestureError::HandleMismatch)?;
            if session.handle != handle {
                return Err(GestureError::HandleMismatch);
            }
            session.modifiers = modifiers;
            if let Some(scale) = camera_scale.filter(|s| s.is_finite() && *s > 0.0) {
                session.camera_scale = Some(scale);
            }
            let session_clone = session.clone();
            // Build a page_id → (vertical_guides, horizontal_guides)
            // lookup once per gesture tick. Walks each parsed spread,
            // bucketing each guide by its `page_index` into the
            // spread's pages. Plan-2 §8.3.
            let mut guides_by_page: std::collections::HashMap<String, (Vec<f32>, Vec<f32>)> =
                std::collections::HashMap::new();
            for parsed in &self.scene.spreads {
                for g in &parsed.spread.guides {
                    let page = g.page_of(&parsed.spread.pages);
                    let Some(sid) = page.and_then(|p| p.self_id.clone()) else {
                        continue;
                    };
                    let entry = guides_by_page.entry(sid).or_default();
                    match g.orientation {
                        paged_model::GuideOrientation::Vertical => entry.0.push(g.location),
                        paged_model::GuideOrientation::Horizontal => entry.1.push(g.location),
                    }
                }
            }
            let mut margins_by_page: std::collections::HashMap<
                &str,
                &paged_model::MarginPreference,
            > = std::collections::HashMap::new();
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
            let pages = self
                .built
                .pages
                .iter()
                .map(|p| {
                    let (vertical_guides, horizontal_guides) = guides_by_page
                        .get(p.id.as_str())
                        .cloned()
                        .unwrap_or_default();
                    crate::snap::PageInfo {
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
                .collect::<Vec<_>>();
            (session_clone, pages)
        };
        // Phase E snap: adjusts the raw pointer delta so the candidate
        // edges land on snap targets within tolerance. The
        // adjusted delta is stored on the session so commit picks up
        // the same value.
        //
        // v67 (RFI C-68) — the targets come from the snap index taken at
        // `begin_gesture` (held for the whole gesture: the preview below
        // rebuilds every tick), so every visible leaf kind is a sibling,
        // and the session's snap settings and the document grid apply.
        // Resize snaps its moving edges; a path edit snaps the dragged
        // point through the same resolver `RequestSnapPoint` answers with.
        self.ensure_snap_index(true);
        let index = self.snap_index.as_ref().expect("just ensured");
        let env = crate::snap::SnapEnv {
            settings: self.snap_settings,
            grid: self.snap_settings.effective_grid(index.grid),
        };
        let adjustment = match session_clone.gesture {
            GestureType::Translate => {
                let siblings = crate::snap_point::frame_rects(index);
                crate::snap::compute_snap_adjustment_with(
                    &session_clone,
                    delta,
                    &pages,
                    &siblings,
                    &env,
                )
            }
            GestureType::Resize { .. } => {
                let siblings = crate::snap_point::frame_rects(index);
                crate::snap::compute_resize_snap(&session_clone, delta, &pages, &siblings, &env)
            }
            GestureType::PathEdit { address } => {
                path_edit_snap(index, &env, &session_clone, delta, &pages, address)
            }
            // v77 (editor ADR 287) — scale snaps the dragged handle like a
            // resize edge; rotate snaps to the axes, the diagonals and the
            // other items' angles.
            GestureType::Scale => {
                let siblings = crate::snap_point::frame_rects(index);
                crate::snap::compute_scale_snap(&session_clone, delta, &pages, &siblings, &env)
            }
            GestureType::Rotate => {
                let moving: Vec<crate::element_selection::ElementId> = session_clone
                    .snapshots
                    .iter()
                    .map(|s| s.id.clone())
                    .collect();
                let angles = crate::snap_point::element_angles(index, &moving);
                crate::snap::compute_rotate_snap(&session_clone, delta, &pages, &angles, &env)
            }
            _ => crate::snap::SnapAdjustment::pass(delta),
        };
        let snapped_delta = adjustment.delta;
        let stale_copies = {
            let session = self.active_gesture.as_mut().expect("session still present");
            session.current_delta = Some(snapped_delta);
            session.snap_hold = adjustment.hold.clone();
            session.preview_copies.take()
        };
        // Re-write previewed state from the snapshot + snapped delta. The
        // previous tick's copies go first, so every tick starts from the
        // snapshot (`UXI-GST-011`).
        let structural = stale_copies.is_some();
        if let Some(inverses) = stale_copies {
            self.remove_preview_copies(&inverses);
        }
        let wants_copy = modifiers.alt && matches!(session_clone.gesture, GestureType::Translate);
        // v80 (engine ADR 1302) — a selection found not to copy stays so
        // for the gesture: it does not depend on where the pointer is.
        let mut refused = match &session_clone.duplicate_check {
            Some(Some(why)) if wants_copy => Some(why.clone()),
            _ => None,
        };
        let mut copies = None;
        if wants_copy && refused.is_none() {
            // D-02 — the originals stay where they were and the copy the
            // commit will paste follows the pointer.
            for snap in &session_clone.snapshots {
                restore_snapshot_in_scene(&mut self.scene, snap);
            }
            match self.insert_preview_copies(&session_clone, snapped_delta) {
                Ok(inverses) => copies = Some(inverses),
                Err(why) => refused = Some(why),
            }
        }
        if copies.is_none() {
            // No copy: the selection moves. With Alt held on a selection
            // that cannot be copied (D-16: all or nothing, said why), the
            // drag stays a move, and its commit moves as this shows.
            for snap in &session_clone.snapshots {
                let mutation = compute_node_mutation(snap, &session_clone, snapped_delta);
                write_mutation_to_scene(&mut self.scene, &snap.node_id, mutation);
            }
        }
        let structural = structural || copies.is_some();
        if let Some(session) = self.active_gesture.as_mut() {
            session.preview_copies = copies;
            if wants_copy {
                session.duplicate_check = Some(refused.clone());
            }
        }
        let rebuilt = if structural {
            self.rebuild_after_structural_preview()
        } else {
            self.rebuild_after_mutation()
        };
        rebuilt.map_err(|e| GestureError::Mutate(e.to_string()))?;
        let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
        Ok(GestureUpdateResult {
            page_ids,
            snap_lines: adjustment.lines,
            duplicate_refused: refused,
        })
    }

    /// v79 (engine ADR 193, amendment 1) — put the copy an Alt-drag's
    /// commit pastes into the scene as the preview: the same ops
    /// [`Self::alt_duplicate_ops`] builds for the commit, from the same
    /// scene (originals at rest, no copy), so the preview and the commit
    /// agree on the items, their ids and their place. Returns the inverse
    /// ops, or why the copy cannot be made (v80, engine ADR 1302: the drag
    /// then moves the selection, and so does its commit).
    fn insert_preview_copies(
        &mut self,
        session: &GestureSession,
        delta: (f32, f32),
    ) -> Result<Vec<Operation>, DuplicateRefusal> {
        let destination = self.resolve_destination_spread(session, delta);
        let ops = self.alt_duplicate_ops(&session.snapshots, delta, destination)?;
        let mut inverses = Vec::with_capacity(ops.len());
        for op in &ops {
            match paged_mutate::apply_checked(&mut self.scene, op, &self.session_policy) {
                Ok(applied) => inverses.push(applied.inverse),
                Err(e) => {
                    self.remove_preview_copies(&inverses);
                    return Err(refusal_of(&session.snapshots, &e));
                }
            }
        }
        Ok(inverses)
    }

    /// Take a preview's copies out of the scene again, newest first. No
    /// rebuild: the caller rebuilds once it has written the next preview.
    fn remove_preview_copies(&mut self, inverses: &[Operation]) {
        for op in inverses.iter().rev() {
            let _ = paged_mutate::apply(&mut self.scene, op);
        }
    }

    /// Commit the gesture: revert the preview, re-apply the final
    /// delta through `paged_mutate::apply` so the unified undo log
    /// captures one canonical `AppliedOperation` (or `Batch` for
    /// multi-select). Returns the resulting `FrameMutationOutcome`.
    pub fn commit_gesture(
        &mut self,
        handle: GestureHandle,
    ) -> Result<FrameMutationOutcome, GestureError> {
        let session = self
            .active_gesture
            .take()
            .ok_or(GestureError::HandleMismatch)?;
        if session.handle != handle {
            // Wrong handle — restore the session so a stale message
            // doesn't silently drop an active gesture.
            self.active_gesture = Some(session);
            return Err(GestureError::HandleMismatch);
        }
        // The preview's copies leave with the preview: the commit below
        // pastes the same copy as its one undo step.
        let structural = session.preview_copies.is_some();
        if let Some(inverses) = session.preview_copies.as_deref() {
            self.remove_preview_copies(inverses);
        }
        let Some(delta) = session.current_delta else {
            // No pointer motion: revert (no-op restore) and exit with
            // an empty-batch outcome so the caller can update the UI.
            self.restore_from_snapshots(&session.snapshots, structural)
                .map_err(|e| GestureError::Mutate(e.to_string()))?;
            let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
            // Synthesise an empty Batch so the channel's reply shape
            // stays uniform.
            let empty = paged_mutate::AppliedOperation {
                op: Operation::Batch { ops: vec![] },
                inverse: Operation::Batch { ops: vec![] },
                invalidation: Default::default(),
            };
            let applied_seq = self.bump_applied_seq();
            return Ok(FrameMutationOutcome {
                applied_seq,
                page_ids,
                applied: empty,
                reflow: None,
            });
        };
        // v0.71.13 — a resize of ONE frame by its handles is `resizeFrame` by
        // another door, so it reports the reflow that mutation reports
        // (`MutationApplied.reflow`), read back from the committed scene by
        // the same lookup. A resize of several frames is a batch, which
        // reports none as a mutation either; every other gesture changes
        // display geometry only.
        let resized_frame = match (session.gesture, session.snapshots.as_slice()) {
            (GestureType::Resize { .. }, [only]) => Some(only.id.raw_id().to_string()),
            _ => None,
        };
        // Step 1: revert the scene to the snapshot. The previewed
        // mutations no longer exist as far as `paged_mutate::apply` is
        // concerned, so the inverse it captures will be the correct
        // "back to original" value.
        self.restore_from_snapshots(&session.snapshots, structural)
            .map_err(|e| GestureError::Mutate(e.to_string()))?;
        // Step 2: build the canonical op (Batch when N>1).
        // Phase H — Alt+Translate commits as ONE paste of a copy of the
        // dragged items (`InsertSnippet`, ADR 193); the originals stay put.
        // For all other gesture types, emit per-snapshot SetProperty ops.
        // v80 (engine ADR 1302) — a selection found not to copy was
        // previewed as a move, and commits as one.
        let duplicate = session.modifiers.alt
            && matches!(session.gesture, GestureType::Translate)
            && !matches!(session.duplicate_check, Some(Some(_)));
        let ops: Vec<Operation> = if duplicate {
            // Track K — resolve destination spread from the world
            // pointer position. World pointer = source spread
            // origin + anchor in spread-local coords + delta.
            // When the pointer is over a page on a different
            // spread, route the clone there with a corrected
            // delta accounting for the spread-origin offset.
            // Falls back to source-spread behaviour (None) when
            // the pointer landed in the pasteboard between spreads.
            let dest_spread_id = self.resolve_destination_spread(&session, delta);
            // K-spec hook: when crossing into a different spread,
            // the JS spec captures this console line to confirm
            // the gesture-spine half of cross-spread routing fired.
            #[cfg(target_arch = "wasm32")]
            if dest_spread_id.is_some() {
                web_sys::console::log_1(&"[K-debug] dest spread origin = (resolved)".into());
            }
            self.alt_duplicate_ops(&session.snapshots, delta, dest_spread_id)
                .map_err(GestureError::DuplicateRefused)?
        } else {
            session
                .snapshots
                .iter()
                .flat_map(|snap| {
                    let mutation = compute_node_mutation(snap, &session, delta);
                    build_ops_from_mutation(snap, mutation)
                })
                .collect()
        };
        let op = if ops.len() == 1 {
            ops.into_iter().next().unwrap()
        } else {
            Operation::Batch { ops }
        };
        // Step 3: apply through the canonical bridge so the log entry
        // is `LoggedMutation::Frame(AppliedOperation)`.
        let mut outcome = self
            .apply_operation(op)
            .map_err(|e| GestureError::Mutate(format!("{e:?}")))?;
        // Engine ADR 1030 — the step is named after the gesture ("Move",
        // "Rotate"), not after the property ops it lowered to.
        self.set_step_label(
            outcome.applied_seq,
            crate::undo_label::for_gesture(&session.gesture, duplicate),
        );
        outcome.reflow = resized_frame.and_then(|frame_id| {
            self.frame_content_box(&frame_id)
                .map(|content_box| crate::channel::FrameReflowInfo {
                    frame_id,
                    content_box,
                })
        });
        Ok(outcome)
    }

    /// Track K — resolve which spread the gesture's pointer is
    /// currently over. World pointer position is reconstructed as
    /// `source_spread_origin + anchor_spread + delta`; we then walk
    /// every spread's pages (composing page item_transform on
    /// page.bounds → spread coords, then adding the spread's own
    /// translation origin to reach world) and report the spread
    /// whose page contains the point. Returns `None` when the
    /// pointer landed on the pasteboard (between spreads) — the
    /// apply layer falls back to source-spread behaviour, which
    /// matches the typical "drop into nothing" UX.
    fn resolve_destination_spread(
        &self,
        session: &GestureSession,
        delta: (f32, f32),
    ) -> Option<String> {
        // We need an anchor + a source spread. Without these we
        // can't compute the world pointer; the gesture must have
        // been entered without the begin_gesture path's anchor
        // resolution (unusual). Bail to None.
        let anchor_spread = session.anchor_spread?;
        // The source spread is the one hosting snapshots[0]. We
        // index by raw_id across all spreads. Snapshots can't be
        // empty here (caller ensures it before invoking this).
        let snap_raw = session.snapshots.first()?.id.raw_id().to_string();
        let source_spread = self
            .scene
            .spreads
            .iter()
            .find(|s| spread_contains_frame(&s.spread, &snap_raw))?;
        let src_origin = match &source_spread.spread.item_transform {
            Some(m) => (m[4], m[5]),
            None => (0.0, 0.0),
        };
        // World pointer position.
        let world = (
            src_origin.0 + anchor_spread.0 + delta.0,
            src_origin.1 + anchor_spread.1 + delta.1,
        );
        // Walk every spread; for each page, compute its world
        // AABB (item_transform-mapped page.bounds plus the
        // spread's origin) and test containment.
        for parsed in &self.scene.spreads {
            let s = &parsed.spread;
            let spread_origin = match &s.item_transform {
                Some(m) => (m[4], m[5]),
                None => (0.0, 0.0),
            };
            for page in &s.pages {
                let aabb = transformed_aabb(page.bounds, page.item_transform);
                // aabb = [top, left, bottom, right] in spread coords.
                let wl = spread_origin.0 + aabb[1];
                let wr = spread_origin.0 + aabb[3];
                let wt = spread_origin.1 + aabb[0];
                let wb = spread_origin.1 + aabb[2];
                if world.0 >= wl && world.0 <= wr && world.1 >= wt && world.1 <= wb {
                    return s.self_id.clone();
                }
            }
        }
        None
    }

    /// Drop the in-flight gesture. Restores the snapshot, rebuilds,
    /// returns the dirty page set so the overlay clears.
    pub fn cancel_gesture(&mut self, handle: GestureHandle) -> Result<Vec<PageId>, GestureError> {
        let session = self
            .active_gesture
            .take()
            .ok_or(GestureError::HandleMismatch)?;
        if session.handle != handle {
            self.active_gesture = Some(session);
            return Err(GestureError::HandleMismatch);
        }
        // `UXI-GST-006` — no copy outlives a cancelled duplicate-drag.
        let structural = session.preview_copies.is_some();
        if let Some(inverses) = session.preview_copies.as_deref() {
            self.remove_preview_copies(inverses);
        }
        self.restore_from_snapshots(&session.snapshots, structural)
            .map_err(|e| GestureError::Mutate(e.to_string()))?;
        let page_ids: Vec<PageId> = self.built.pages.iter().map(|p| p.id.clone()).collect();
        Ok(page_ids)
    }

    /// Read-only access to the current gesture handle, for tests +
    /// the channel envelope's idempotency checks.
    pub fn active_gesture_handle(&self) -> Option<GestureHandle> {
        self.active_gesture.as_ref().map(|s| s.handle)
    }

    fn snapshot_for(&self, id: &ElementId) -> Result<NodeSnapshot, GestureError> {
        let raw = id.raw_id();
        for (spread, parsed) in self.scene.spreads.iter().enumerate() {
            let s = &parsed.spread;
            if let ElementId::TextFrame(_) = id {
                if let Some(f) = s
                    .text_frames
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                {
                    return Ok(NodeSnapshot {
                        id: id.clone(),
                        node_id: NodeId::TextFrame(raw.to_string()),
                        bounds: f.bounds,
                        item_transform: f.item_transform,
                        image_item_transform: None,
                        // v80 — a shaped frame's path, for its resize.
                        path_anchors: if paged_renderer::text_frame_drawn_from_path(f) {
                            f.anchors.clone()
                        } else {
                            Vec::new()
                        },
                        drawn_from_path: paged_renderer::text_frame_drawn_from_path(f),
                        path_starts: f.subpath_starts.clone(),
                        spread,
                    });
                }
            }
            if let ElementId::Rectangle(_) = id {
                if let Some(f) = s
                    .rectangles
                    .iter()
                    .find(|f| f.self_id.as_deref() == Some(raw))
                {
                    return Ok(NodeSnapshot {
                        id: id.clone(),
                        node_id: NodeId::Rectangle(raw.to_string()),
                        bounds: f.bounds,
                        item_transform: f.item_transform,
                        image_item_transform: f.image_item_transform,
                        // v80 — a many-anchored rectangle's path, for its
                        // resize.
                        path_anchors: if paged_renderer::rectangle_drawn_from_path(f) {
                            f.anchors.clone()
                        } else {
                            Vec::new()
                        },
                        drawn_from_path: paged_renderer::rectangle_drawn_from_path(f),
                        path_starts: f.subpath_starts.clone(),
                        spread,
                    });
                }
            }
            if let ElementId::Polygon(_) = id {
                if let Some(p) = s
                    .polygons
                    .iter()
                    .find(|p| p.self_id.as_deref() == Some(raw))
                {
                    return Ok(NodeSnapshot {
                        id: id.clone(),
                        node_id: NodeId::Polygon(raw.to_string()),
                        bounds: p.bounds,
                        item_transform: p.item_transform,
                        image_item_transform: None,
                        path_anchors: p.anchors.clone(),
                        drawn_from_path: paged_renderer::polygon_drawn_from_path(p),
                        path_starts: p.subpath_starts.clone(),
                        spread,
                    });
                }
            }
            // Editor-ops — Ovals + GraphicLines join the transform
            // gestures (Rotate / Scale / Shear) now that their
            // FrameTransform apply arms exist.
            if let ElementId::Oval(_) = id {
                if let Some(o) = s.ovals.iter().find(|o| o.self_id.as_deref() == Some(raw)) {
                    return Ok(NodeSnapshot {
                        id: id.clone(),
                        node_id: NodeId::Oval(raw.to_string()),
                        bounds: o.bounds,
                        item_transform: o.item_transform,
                        image_item_transform: None,
                        path_anchors: Vec::new(),
                        drawn_from_path: false,
                        path_starts: Vec::new(),
                        spread,
                    });
                }
            }
            if let ElementId::GraphicLine(_) = id {
                if let Some(l) = s
                    .graphic_lines
                    .iter()
                    .find(|l| l.self_id.as_deref() == Some(raw))
                {
                    return Ok(NodeSnapshot {
                        id: id.clone(),
                        node_id: NodeId::GraphicLine(raw.to_string()),
                        bounds: l.bounds,
                        item_transform: l.item_transform,
                        image_item_transform: None,
                        path_anchors: l.anchors.clone(),
                        drawn_from_path: paged_renderer::graphic_line_drawn_from_path(l),
                        path_starts: l.subpath_starts.clone(),
                        spread,
                    });
                }
            }
            if let ElementId::Group(_) = id {
                if let Some(g) = s.groups.iter().find(|g| g.self_id.as_deref() == Some(raw)) {
                    // Track L — Groups don't carry geometric
                    // bounds; the snapshot uses a sentinel zero
                    // bounds value. `compute_node_mutation` checks
                    // `snap.node_id` and forces the transform path
                    // for Translate so the unused bounds never
                    // matters at apply time.
                    return Ok(NodeSnapshot {
                        id: id.clone(),
                        node_id: NodeId::Group(raw.to_string()),
                        bounds: paged_model::Bounds {
                            top: 0.0,
                            left: 0.0,
                            bottom: 0.0,
                            right: 0.0,
                        },
                        item_transform: g.item_transform,
                        image_item_transform: None,
                        path_anchors: Vec::new(),
                        drawn_from_path: false,
                        path_starts: Vec::new(),
                        spread,
                    });
                }
            }
        }
        // Engine ADR 1096 (amendment 1) — a Word shape anchored in text
        // (its outline in its own box) resizes through `frameBounds`, which
        // keeps the box where the text flow placed it and refits the
        // outline; a move of it is the text flow's, so a drag keeps it.
        if let ElementId::Rectangle(_) = id {
            let shape = self.scene.stories.iter().find_map(|s| {
                paged_model::anchored_frame_in(&s.story.paragraphs, raw)
                    .filter(|f| !f.anchors.is_empty())
            });
            if let Some(f) = shape {
                let bounds = f.bounds.unwrap_or(paged_model::Bounds {
                    top: 0.0,
                    left: 0.0,
                    bottom: 0.0,
                    right: 0.0,
                });
                return Ok(NodeSnapshot {
                    id: id.clone(),
                    node_id: NodeId::Rectangle(raw.to_string()),
                    bounds,
                    item_transform: None,
                    image_item_transform: None,
                    path_anchors: Vec::new(),
                    drawn_from_path: false,
                    path_starts: Vec::new(),
                    spread: 0,
                });
            }
        }
        Err(GestureError::ElementNotFound(id.clone()))
    }

    /// The box a transform of `targets` (the selection as given, before
    /// its groups expand) works on: one target's own box — a group's is
    /// the box InDesign draws around it ([`crate::group_box`]) — or the
    /// axis-aligned box of several, as InDesign's selection box is for
    /// several items (`tooling/oracle/indesign/scale-frame-probe.json`,
    /// cases 1c–1e). `None` when a target has no geometry.
    fn selection_box(
        &self,
        targets: &[ElementId],
        snapshots: &[NodeSnapshot],
    ) -> Option<SelectionBox> {
        let mut seen = std::collections::HashSet::new();
        let mut boxes = Vec::new();
        for t in targets {
            if !seen.insert(t.raw_id()) {
                continue;
            }
            let own = match t {
                ElementId::Group(raw) => self.scene.spreads.iter().find_map(|parsed| {
                    let spread = &parsed.spread;
                    let gi = spread
                        .groups
                        .iter()
                        .position(|g| g.self_id.as_deref() == Some(raw.as_str()))?;
                    crate::group_box::group_box(spread, gi)
                        .map(|(bounds, placement)| SelectionBox { bounds, placement })
                }),
                _ => snapshots
                    .iter()
                    .find(|s| s.id.raw_id() == t.raw_id())
                    .map(|s| SelectionBox {
                        bounds: s.bounds,
                        placement: s.item_transform,
                    }),
            };
            boxes.push(own?);
        }
        match boxes.as_slice() {
            [] => None,
            [one] => Some(*one),
            many => {
                let (mut l, mut t, mut r, mut b) = (
                    f32::INFINITY,
                    f32::INFINITY,
                    f32::NEG_INFINITY,
                    f32::NEG_INFINITY,
                );
                for (x, y) in many.iter().flat_map(|bx| bx.corners()) {
                    l = l.min(x);
                    r = r.max(x);
                    t = t.min(y);
                    b = b.max(y);
                }
                Some(SelectionBox {
                    bounds: Bounds {
                        top: t,
                        left: l,
                        bottom: b,
                        right: r,
                    },
                    placement: None,
                })
            }
        }
    }

    /// Where every snapshotted group sits: its parent's spread-space
    /// frame and whether the parent is snapshotted (moves) too.
    fn group_frames_of(
        &self,
        snapshots: &[NodeSnapshot],
    ) -> std::collections::HashMap<String, GroupFrame> {
        let moving: std::collections::HashSet<&str> = snapshots
            .iter()
            .filter_map(|s| match &s.node_id {
                NodeId::Group(id) => Some(id.as_str()),
                _ => None,
            })
            .collect();
        let mut out = std::collections::HashMap::new();
        for id in &moving {
            for parsed in &self.scene.spreads {
                let spread = &parsed.spread;
                let Some(gi) = spread
                    .groups
                    .iter()
                    .position(|g| g.self_id.as_deref() == Some(*id))
                else {
                    continue;
                };
                let parent_moves = paged_mutate::group_frame::parent_group(spread, gi)
                    .and_then(|p| spread.groups[p].self_id.as_deref())
                    .is_some_and(|p| moving.contains(p));
                out.insert(
                    id.to_string(),
                    GroupFrame {
                        parent_frame: paged_mutate::group_frame::parent_frame(spread, gi),
                        parent_moves,
                    },
                );
                break;
            }
        }
        out
    }

    /// Track L — recursively expand any `Group` id in `ids` into
    /// `[group, member, ...]`, where members are walked through any
    /// nested sub-groups. Non-group ids pass through unchanged.
    /// Order preserves the input + adds expansion after each Group
    /// id so the snapshot list keeps the same prefix the caller
    /// supplied (useful when tests rely on snapshots\[0\] being
    /// the originally-selected element).
    fn expand_group_ids(&self, ids: &[ElementId]) -> Vec<ElementId> {
        let mut out = Vec::with_capacity(ids.len());
        let mut visited = std::collections::HashSet::new();
        for id in ids {
            if visited.contains(id.raw_id()) {
                continue;
            }
            visited.insert(id.raw_id().to_string());
            out.push(id.clone());
            if let ElementId::Group(raw) = id {
                self.collect_group_members(raw, &mut out, &mut visited);
            }
        }
        out
    }

    fn collect_group_members(
        &self,
        group_id: &str,
        out: &mut Vec<ElementId>,
        visited: &mut std::collections::HashSet<String>,
    ) {
        // Find the group across all spreads (groups are
        // spread-local but ids are document-unique).
        for parsed in &self.scene.spreads {
            let s = &parsed.spread;
            let Some(g) = s
                .groups
                .iter()
                .find(|g| g.self_id.as_deref() == Some(group_id))
            else {
                continue;
            };
            for fr in &g.members {
                let member_id = match fr {
                    paged_model::FrameRef::TextFrame(idx) => s
                        .text_frames
                        .get(*idx)
                        .and_then(|f| f.self_id.clone())
                        .map(ElementId::TextFrame),
                    paged_model::FrameRef::Rectangle(idx) => s
                        .rectangles
                        .get(*idx)
                        .and_then(|r| r.self_id.clone())
                        .map(ElementId::Rectangle),
                    paged_model::FrameRef::Oval(idx) => s
                        .ovals
                        .get(*idx)
                        .and_then(|o| o.self_id.clone())
                        .map(ElementId::Oval),
                    paged_model::FrameRef::GraphicLine(idx) => s
                        .graphic_lines
                        .get(*idx)
                        .and_then(|l| l.self_id.clone())
                        .map(ElementId::GraphicLine),
                    paged_model::FrameRef::Polygon(idx) => s
                        .polygons
                        .get(*idx)
                        .and_then(|p| p.self_id.clone())
                        .map(ElementId::Polygon),
                    paged_model::FrameRef::Group(idx) => s
                        .groups
                        .get(*idx)
                        .and_then(|g| g.self_id.clone())
                        .map(ElementId::Group),
                    paged_model::FrameRef::Instance(idx) => s
                        .instances
                        .get(*idx)
                        .and_then(|g| g.self_id.clone())
                        .map(ElementId::Instance),
                };
                let Some(mid) = member_id else { continue };
                if visited.contains(mid.raw_id()) {
                    continue;
                }
                visited.insert(mid.raw_id().to_string());
                out.push(mid.clone());
                if let ElementId::Group(sub_raw) = &mid {
                    self.collect_group_members(sub_raw, out, visited);
                }
            }
            return;
        }
    }

    /// Phase H / ADR 193 — the op an Alt+Translate commits: a copy of the
    /// dragged items pasted at the dragged position, on top of the
    /// destination spread's z-order (as InDesign's Alt-drag stacks it). A
    /// copy is WHOLE (`paged_mutate::extract_snippet`): a group with its
    /// members, a frame with its story. It replaced one `CloneTranslate`
    /// per snapshot, which reached a text frame or a rectangle only — a
    /// group failed at commit (GF-2) — and named its clones `<id>_dup_…`
    /// outside the document's id line, so they could collide (GF-3).
    ///
    /// The snapshots are the selection with every group's members added
    /// (Track L); the copy is of the ROOTS, the items no snapshot group
    /// holds. Track K — `destination_spread_id` is the spread under the
    /// pointer at commit; the offset then carries the two spreads' origin
    /// difference, so the copy lands where the pointer is.
    ///
    /// v80 (engine ADR 1302) — a selection on several spreads is copied
    /// spread by spread: one snippet per spread, each pasted on the spread
    /// its items came from, all moved by the same offset, so the copies
    /// keep the originals' places relative to each other (a snippet is one
    /// spread's coordinate space and cannot hold items of two). The copy
    /// is all or nothing: an item no snippet can carry refuses the whole
    /// copy, with its reason.
    fn alt_duplicate_ops(
        &self,
        snapshots: &[NodeSnapshot],
        delta: (f32, f32),
        destination_spread_id: Option<String>,
    ) -> Result<Vec<Operation>, DuplicateRefusal> {
        let Some(first) = snapshots.first() else {
            return Err(DuplicateRefusal {
                id: ElementId::Group(String::new()),
                reason: "nothing is selected".to_string(),
            });
        };
        let mut inner = std::collections::HashSet::new();
        for snap in snapshots {
            if let ElementId::Group(raw) = &snap.id {
                let mut members = Vec::new();
                let mut visited = std::collections::HashSet::new();
                self.collect_group_members(raw, &mut members, &mut visited);
                inner.extend(members.iter().map(|m| m.raw_id().to_string()));
            }
        }
        // The roots, by the spread that holds each, spreads in document
        // order and roots in selection order within each.
        let mut by_spread: Vec<(usize, Vec<&NodeSnapshot>)> = Vec::new();
        for snap in snapshots.iter().filter(|s| !inner.contains(s.id.raw_id())) {
            let raw = snap.id.raw_id();
            let Some(si) = self.scene.spreads.iter().position(|p| {
                spread_contains_frame(&p.spread, raw)
                    || p.spread
                        .groups
                        .iter()
                        .any(|g| g.self_id.as_deref() == Some(raw))
            }) else {
                return Err(DuplicateRefusal {
                    id: snap.id.clone(),
                    reason: "the item is on no spread — it cannot be copied".to_string(),
                });
            };
            match by_spread.iter_mut().find(|(i, _)| *i == si) {
                Some((_, roots)) => roots.push(snap),
                None => by_spread.push((si, vec![snap])),
            }
        }
        by_spread.sort_by_key(|(si, _)| *si);
        if by_spread.is_empty() {
            return Err(DuplicateRefusal {
                id: first.id.clone(),
                reason: "nothing is selected".to_string(),
            });
        }
        // One spread: the pointer may carry the copy to another. Several:
        // each copy stays on its own spread.
        let destination = match by_spread.len() {
            1 => destination_spread_id,
            _ => None,
        };
        let mut ops = Vec::with_capacity(by_spread.len());
        let mut item_offset = 0u64;
        let mut story_offset = 0u64;
        for (si, roots) in &by_spread {
            ops.extend(self.duplicate_ops_on_spread(
                *si,
                roots,
                delta,
                destination.as_deref(),
                &mut item_offset,
                &mut story_offset,
            )?);
        }
        Ok(ops)
    }

    /// The copy of `roots`, all on the spread at `source_index`: one
    /// `InsertSnippet`, or the clones a snippet-refused lone text frame or
    /// rectangle keeps. Ids are minted past `item_offset` / `story_offset`,
    /// which move on, so the copies of several spreads never share one.
    fn duplicate_ops_on_spread(
        &self,
        source_index: usize,
        roots: &[&NodeSnapshot],
        delta: (f32, f32),
        destination_spread_id: Option<&str>,
        item_offset: &mut u64,
        story_offset: &mut u64,
    ) -> Result<Vec<Operation>, DuplicateRefusal> {
        let sources: Vec<NodeId> = roots.iter().map(|s| s.node_id.clone()).collect();
        let source_spread = &self.scene.spreads[source_index];
        let snippet = match paged_mutate::extract_snippet(&self.scene, &sources) {
            Ok(s) => s,
            // A copy the snippet refuses (a threaded text frame: a copy of
            // one frame's part of a story is not defined) keeps the old
            // drag-a-copy of a lone text frame or rectangle, which shares
            // the story, rather than failing the gesture. Its ids come off
            // the document's id line all the same.
            Err(_)
                if sources
                    .iter()
                    .all(|n| matches!(n, NodeId::TextFrame(_) | NodeId::Rectangle(_))) =>
            {
                return Ok(sources
                    .iter()
                    .map(|source| Operation::InsertNode {
                        parent: NodeId::Spread(String::new()),
                        position: usize::MAX,
                        node: paged_mutate::NodeSpec::CloneTranslate {
                            self_id: self.mint_page_item_id_with_offset(item_offset),
                            source: source.clone(),
                            dx: delta.0,
                            dy: delta.1,
                            destination_spread_id: destination_spread_id.map(str::to_string),
                        },
                        z_slot: None,
                    })
                    .collect());
            }
            Err(e) => return Err(refusal_of_nodes(roots, &e)),
        };
        let spread_id_of = |p: &paged_scene::ParsedSpread| {
            p.spread.self_id.clone().unwrap_or_else(|| p.src.clone())
        };
        let origin = |p: &paged_scene::ParsedSpread| match &p.spread.item_transform {
            Some(m) => (m[4], m[5]),
            None => (0.0, 0.0),
        };
        let (spread, dx, dy) = match destination_spread_id.and_then(|id| {
            self.scene
                .spreads
                .iter()
                .find(|p| p.spread.self_id.as_deref() == Some(id))
        }) {
            Some(dest) if !std::ptr::eq(dest, source_spread) => {
                let (so, d) = (origin(source_spread), origin(dest));
                (
                    spread_id_of(dest),
                    delta.0 + so.0 - d.0,
                    delta.1 + so.1 - d.1,
                )
            }
            _ => (spread_id_of(source_spread), delta.0, delta.1),
        };
        let demand = paged_mutate::snippet_demand(&snippet);
        let ids = (0..demand.items)
            .map(|_| self.mint_page_item_id_with_offset(item_offset))
            .collect();
        let story_ids = self.mint_story_ids(demand.stories, *story_offset);
        // `mint_story_ids` skips ids the document holds; the next spread's
        // copy starts past the last one handed out here.
        if let Some(n) = story_ids
            .last()
            .and_then(|last: &String| last.strip_prefix("Story/u"))
            .and_then(|n| n.parse::<u64>().ok())
        {
            *story_offset = (n + 1).saturating_sub(self.story_id_floor() as u64);
        }
        let json = serde_json::to_string(&snippet).map_err(|e| DuplicateRefusal {
            id: roots[0].id.clone(),
            reason: e.to_string(),
        })?;
        Ok(vec![Operation::InsertSnippet {
            snippet: json,
            spread,
            dx,
            dy,
            ids,
            story_ids,
            added: Vec::new(),
        }])
    }

    /// Put every snapshotted node back as it was at begin and rebuild —
    /// `structural` when a preview's copies just left the scene.
    fn restore_from_snapshots(
        &mut self,
        snapshots: &[NodeSnapshot],
        structural: bool,
    ) -> Result<(), crate::channel::LoadError> {
        for snap in snapshots {
            restore_snapshot_in_scene(&mut self.scene, snap);
        }
        if structural {
            self.rebuild_after_structural_preview()
        } else {
            self.rebuild_after_mutation()
        }
    }
}

fn is_pure_translate_or_identity(m: Option<[f32; 6]>) -> bool {
    match m {
        None => true,
        // Identity 2×2 (a=d=1, b=c=0) — tx/ty are pure translation.
        // Small epsilon to absorb the floating-point ItemTransform
        // strings InDesign emits ("1 0 0 1 0 0" is exact, but parsed
        // rotations like 90° round-trip through f32).
        Some([a, b, c, d, _, _]) => {
            (a - 1.0).abs() < 1e-4 && (d - 1.0).abs() < 1e-4 && b.abs() < 1e-4 && c.abs() < 1e-4
        }
    }
}

/// Phase D — dispatch a snapshot + gesture to its `NodeMutation`.
/// Pure function; both `update_gesture` (to write the preview) and
/// `commit_gesture` (to build the canonical op) call into this so
/// they always agree on what the gesture does.
///
/// A GROUP's stored transform is relative to its parent group, while
/// the gesture's matrices are spread space: a group whose parent moves
/// too keeps its transform (its frame rides the parent's), and one in a
/// parent that stays is moved as its spread-space transform and stored
/// back relative to the parent.
fn compute_node_mutation(
    snap: &NodeSnapshot,
    session: &GestureSession,
    delta: (f32, f32),
) -> NodeMutation {
    use paged_mutate::group_frame::{compose, stored_in_frame};
    let NodeId::Group(id) = &snap.node_id else {
        return compute_node_mutation_in_spread(snap, session, delta);
    };
    // ADR 191 — a resize changes the members, never a group's own frame:
    // the leaves (spread space) take the matrix and every group keeps its
    // stored transform, so the scale is written once, on the leaves. Put
    // on the group, a box collapsed to a sliver stored a scale of 0.0007,
    // and the IDML writer's four decimals (GF-4) moved every member by
    // points on save → load.
    if session.resize_box.is_some() {
        return NodeMutation::Transform(snap.item_transform);
    }
    let Some(place) = session.group_frames.get(id).copied() else {
        return compute_node_mutation_in_spread(snap, session, delta);
    };
    if place.parent_moves {
        return NodeMutation::Transform(snap.item_transform);
    }
    if place.parent_frame.is_none() {
        return compute_node_mutation_in_spread(snap, session, delta);
    }
    let in_spread = NodeSnapshot {
        item_transform: compose(place.parent_frame, snap.item_transform),
        ..snap.clone()
    };
    match compute_node_mutation_in_spread(&in_spread, session, delta) {
        NodeMutation::Transform(Some(m)) => {
            NodeMutation::Transform(stored_in_frame(place.parent_frame, m).or(snap.item_transform))
        }
        NodeMutation::Transform(None) => NodeMutation::Transform(snap.item_transform),
        other => other,
    }
}

/// [`compute_node_mutation`] for a node whose transform is spread space.
fn compute_node_mutation_in_spread(
    snap: &NodeSnapshot,
    session: &GestureSession,
    delta: (f32, f32),
) -> NodeMutation {
    match session.gesture {
        GestureType::Translate => {
            // Phase E — Shift constrains translate to the dominant
            // axis; the user gets a strict horizontal or vertical
            // move regardless of pointer noise on the off-axis. The
            // snap pass already ran upstream so `delta` here is the
            // snap-adjusted value.
            let d = if session.modifiers.shift {
                constrain_to_dominant_axis(delta)
            } else {
                delta
            };
            // Phase D — rotated frames translate through their
            // ItemTransform's tx/ty; an un-rotated item DRAWN FROM ITS
            // BOX stays on the bounds path so text reflow continues to
            // track the bbox.
            // Track L — two new constraints:
            //   * Groups carry no geometric bounds, so a translate
            //     ALWAYS mutates their item_transform.
            //   * Leaves inside a Group-targeted gesture also must
            //     translate via item_transform (not bounds): the
            //     parser pre-bakes the group's transform into each
            //     leaf's item_transform (paged-parse spread.rs:141),
            //     so on reserialization the leaves' positions read
            //     from item_transform. Mutating bounds inside a
            //     group session would diverge from the group's
            //     transform on the next reparse.
            let is_group = matches!(snap.node_id, NodeId::Group(_));
            let session_targets_group = session
                .snapshots
                .iter()
                .any(|s| matches!(s.node_id, NodeId::Group(_)));
            // C-78 — a third constraint: an item drawn from its PATH.
            // A line, a pen path, a many-anchored rectangle and a shaped
            // text frame paint their anchors, which a bounds write does
            // not touch — the drag committed, the box moved and the
            // drawing stayed where it was. They translate through the
            // transform, which moves box and path together and undoes
            // exactly. (Their anchors and box are left alone, so they
            // still agree with each other afterwards.)
            let force_transform_path = is_group || session_targets_group || snap.drawn_from_path;
            if !force_transform_path && is_pure_translate_or_identity(snap.item_transform) {
                NodeMutation::Bounds(translate_bounds(snap.bounds, d))
            } else {
                NodeMutation::Transform(Some(translate_transform(
                    snap.item_transform.unwrap_or(IDENTITY),
                    d,
                )))
            }
        }
        GestureType::Resize { handle } if session.resize_box.is_some() => {
            // R6 (GF-1) — the selection holds a group: the box is
            // resized and every leaf takes the same spread-space matrix
            // (the groups keep theirs, `compute_node_mutation`).
            let m = session.resize_box.expect("guarded").resize_matrix(
                handle,
                delta,
                session.modifiers,
            );
            NodeMutation::Transform(Some(paged_mutate::path_math::affine_multiply(
                m,
                snap.item_transform.unwrap_or(IDENTITY),
            )))
        }
        GestureType::Resize { handle } => {
            // Phase G — for a rotated/scaled frame, the world-space
            // delta must be expressed in content-box (pre-transform)
            // space before the bounds-edge math fires; otherwise the
            // user's drag would move the edge along the world axes
            // instead of the frame's local axes.
            let local_delta = inverse_rotate_delta(snap.item_transform, delta);
            let bounds = apply_resize(snap.bounds, handle, local_delta, session.modifiers);
            // v80 (engine ADR 1302) — an item drawn from its path paints
            // its anchors, which a box write leaves where they were: the
            // drawing stayed put while the box moved, and a copy written
            // afresh took its box from the stale path (fuzz seed 31). The
            // path is carried into the new box with it.
            if snap.drawn_from_path && !snap.path_anchors.is_empty() {
                NodeMutation::Reshape {
                    bounds,
                    anchors: map_path_into(&snap.path_anchors, snap.bounds, bounds),
                }
            } else {
                NodeMutation::Bounds(bounds)
            }
        }
        GestureType::Rotate => {
            let pivot = session.pivot_spread.unwrap_or((0.0, 0.0));
            let anchor = session.anchor_spread.unwrap_or(pivot);
            let new_m = rotate_about_pivot(
                snap.item_transform.unwrap_or(IDENTITY),
                anchor,
                delta,
                pivot,
                session.modifiers,
            );
            NodeMutation::Transform(Some(new_m))
        }
        GestureType::Scale => {
            let pivot = session.pivot_spread.unwrap_or((0.0, 0.0));
            let anchor = session.anchor_spread.unwrap_or(pivot);
            let new_m = scale_about_pivot(
                snap.item_transform.unwrap_or(IDENTITY),
                anchor,
                delta,
                pivot,
                session.scale_frame,
                session.modifiers,
            );
            NodeMutation::Transform(Some(new_m))
        }
        GestureType::Shear => {
            let pivot = session.pivot_spread.unwrap_or((0.0, 0.0));
            let anchor = session.anchor_spread.unwrap_or(pivot);
            let new_m = shear_about_pivot(
                snap.item_transform.unwrap_or(IDENTITY),
                anchor,
                delta,
                pivot,
                session.shear_axis,
                session.modifiers,
            );
            NodeMutation::Transform(Some(new_m))
        }
        GestureType::TranslateContent => {
            // Phase F — translate the placed image inside the frame.
            // The image_item_transform's tx/ty live in *frame-inner*
            // coords, so the world-space pointer delta is
            // inverse-rotated through the frame's item_transform's
            // linear part before being added to tx/ty. Phase G fix —
            // Phase F v1 used world-space delta directly which
            // drifted on rotated frames.
            let local_delta = inverse_rotate_delta(snap.item_transform, delta);
            let prev = snap.image_item_transform.unwrap_or(IDENTITY);
            let next = translate_transform(prev, local_delta);
            NodeMutation::ImageTransform(Some(next))
        }
        GestureType::RotateContent => {
            // Phase G — rotate the placed image about the frame's
            // centroid. The rotation angle is computed in world
            // space (invariant to frame rotation), but the
            // `image_item_transform` lives in frame-inner space, so
            // its rotation pivot is the bounds centroid in that
            // frame-inner coordinate system.
            let pivot_world = session.pivot_spread.unwrap_or((0.0, 0.0));
            let anchor_world = session.anchor_spread.unwrap_or(pivot_world);
            let pivot_local = (
                (snap.bounds.left + snap.bounds.right) * 0.5,
                (snap.bounds.top + snap.bounds.bottom) * 0.5,
            );
            // For the angle, we use world-space anchor/current; this
            // gives the rotation magnitude the user perceives, which
            // equals the rotation magnitude that should be applied
            // to image_item_transform.
            let new_m = rotate_about_pivot(
                snap.image_item_transform.unwrap_or(IDENTITY),
                anchor_world,
                delta,
                pivot_world,
                session.modifiers,
            );
            // The rotate_about_pivot above produces a transform that
            // pivots about `pivot_world`. But image_item_transform's
            // output is in frame-inner space — we need to pivot
            // about `pivot_local` instead. Rebuild using the
            // computed θ + local pivot.
            let theta = signed_angle_between(
                (
                    anchor_world.0 - pivot_world.0,
                    anchor_world.1 - pivot_world.1,
                ),
                (
                    anchor_world.0 + delta.0 - pivot_world.0,
                    anchor_world.1 + delta.1 - pivot_world.1,
                ),
            );
            let theta = if session.modifiers.shift {
                snap_angle_to_15deg(theta)
            } else {
                theta
            };
            let _ = new_m;
            let next = rotate_matrix_about_pivot_local(
                snap.image_item_transform.unwrap_or(IDENTITY),
                theta,
                pivot_local,
            );
            NodeMutation::ImageTransform(Some(next))
        }
        GestureType::PathEdit { address } => {
            // Phase H — path points live in the polygon's inner
            // coordinate system, so the world-space pointer delta
            // gets inverse-rotated through the polygon's
            // item_transform (same trick as Phase G's resize).
            let local_delta = inverse_rotate_delta(snap.item_transform, delta);
            let anchor =
                snap.path_anchors
                    .get(address.index)
                    .copied()
                    .unwrap_or(paged_model::PathAnchor {
                        anchor: (0.0, 0.0),
                        left: (0.0, 0.0),
                        right: (0.0, 0.0),
                    });
            let original = match address.role {
                paged_mutate::PathPointRole::Anchor => anchor.anchor,
                paged_mutate::PathPointRole::Left => anchor.left,
                paged_mutate::PathPointRole::Right => anchor.right,
            };
            let new_pos = [original.0 + local_delta.0, original.1 + local_delta.1];
            NodeMutation::PathPoint {
                address,
                position: new_pos,
            }
        }
        GestureType::ScaleContent => {
            // The placed image is one item: it scales along its OWN axes
            // (the frame's transform composed with its own, so an image
            // turned inside a turned frame stays a rectangle), about the
            // session's pivot — the opposite content handle a handle drag
            // names, or the frame's centre (the default). The result goes
            // back into the frame's inner space.
            let pivot = session.pivot_spread.unwrap_or((0.0, 0.0));
            let anchor = session.anchor_spread.unwrap_or(pivot);
            let frame = snap.item_transform.unwrap_or(IDENTITY);
            let Some(frame_inverse) = paged_mutate::path_math::affine_inverse(frame) else {
                return NodeMutation::ImageTransform(snap.image_item_transform);
            };
            let placed = paged_mutate::path_math::affine_multiply(
                frame,
                snap.image_item_transform.unwrap_or(IDENTITY),
            );
            let [a, b, c, d, _, _] = placed;
            let det = a * d - b * c;
            let axes = (det.is_finite() && det.abs() > 1e-6).then_some([a, b, c, d]);
            let scaled = scale_about_pivot(placed, anchor, delta, pivot, axes, session.modifiers);
            NodeMutation::ImageTransform(Some(paged_mutate::path_math::affine_multiply(
                frame_inverse,
                scaled,
            )))
        }
    }
}

const IDENTITY: [f32; 6] = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// v67 (RFI C-68) — snap a path-edit drag: the dragged anchor (or
/// handle), moved by `delta`, goes through the point resolver with
/// itself left out of the targets (and its element's outline, which the
/// drag is changing). The returned delta lands it on what it snapped to.
fn path_edit_snap(
    index: &crate::snap_point::SnapIndex,
    env: &crate::snap::SnapEnv,
    session: &GestureSession,
    delta: (f32, f32),
    pages: &[crate::snap::PageInfo],
    address: paged_mutate::PathPointAddress,
) -> crate::snap::SnapAdjustment {
    let pass = crate::snap::SnapAdjustment::pass(delta);
    if !env.settings.enabled || session.modifiers.disable_snap {
        return pass;
    }
    let Some(snap) = session.snapshots.first() else {
        return pass;
    };
    let Some(a) = snap.path_anchors.get(address.index) else {
        return pass;
    };
    let local = match address.role {
        paged_mutate::PathPointRole::Anchor => a.anchor,
        paged_mutate::PathPointRole::Left => a.left,
        paged_mutate::PathPointRole::Right => a.right,
    };
    let m = snap.item_transform.unwrap_or(IDENTITY);
    let world = (
        m[0] * local.0 + m[2] * local.1 + m[4],
        m[1] * local.0 + m[3] * local.1 + m[5],
    );
    // The page the point is over now, else the one it started on.
    let moved = (world.0 + delta.0, world.1 + delta.1);
    let Some(page) = crate::snap::page_at(pages, snap.spread, moved)
        .or_else(|| crate::snap::page_at(pages, snap.spread, world))
    else {
        return pass;
    };
    let start = (
        world.0 - page.spread_origin.0,
        world.1 - page.spread_origin.1,
    );
    let query = crate::snap_point::SnapPointQuery {
        page_id: page.page_id.clone(),
        point: [start.0 + delta.0, start.1 + delta.1],
        camera_scale: session.camera_scale,
        exclude: vec![crate::snap_point::SnapExclude {
            id: snap.id.clone(),
            anchors: Some(vec![address.index as u32]),
        }],
        extra_points: Vec::new(),
    };
    let r = crate::snap_point::resolve(index, &env.settings, &query);
    if !r.snapped {
        return pass;
    }
    crate::snap::SnapAdjustment {
        delta: (r.point[0] - start.0, r.point[1] - start.1),
        lines: r.lines,
        hold: Default::default(),
    }
}

/// Phase E — lock a translate delta to the dominant axis. If
/// |dx| ≥ |dy|, drop the y component; otherwise drop the x. Equal
/// magnitudes break toward the x axis (matches industry convention —
/// horizontal lock dominates for the same-distance edge case).
fn constrain_to_dominant_axis(delta: (f32, f32)) -> (f32, f32) {
    if delta.0.abs() >= delta.1.abs() {
        (delta.0, 0.0)
    } else {
        (0.0, delta.1)
    }
}

fn translate_bounds(snap: Bounds, delta: (f32, f32)) -> Bounds {
    Bounds {
        top: snap.top + delta.1,
        left: snap.left + delta.0,
        bottom: snap.bottom + delta.1,
        right: snap.right + delta.0,
    }
}

fn translate_transform(m: [f32; 6], delta: (f32, f32)) -> [f32; 6] {
    [m[0], m[1], m[2], m[3], m[4] + delta.0, m[5] + delta.1]
}

/// Phase G — transform a world-space delta vector into the local
/// (content-box) frame by multiplying with the inverse of the
/// transform's 2×2 linear part. For an un-rotated / identity matrix,
/// returns the delta unchanged. Translation components don't affect
/// vectors.
pub(crate) fn inverse_rotate_delta(
    item_transform: Option<[f32; 6]>,
    delta: (f32, f32),
) -> (f32, f32) {
    let m = match item_transform {
        Some(m) => m,
        None => return delta,
    };
    let [a, b, c, d, _, _] = m;
    let det = a * d - b * c;
    if det.abs() < 1e-6 || !det.is_finite() {
        return delta;
    }
    let inv = 1.0 / det;
    // Inverse 2×2: ((d, -c), (-b, a)) * (1/det).
    let lx = (d * delta.0 - c * delta.1) * inv;
    let ly = (-b * delta.0 + a * delta.1) * inv;
    (lx, ly)
}

/// Rotate the matrix `m` by the angle between two rays from `pivot`:
/// from `pivot → anchor` (gesture start) to `pivot → (anchor + delta)`
/// (current pointer). All coords in spread / world frame.
///
/// IDML matrix packing: a point `(x, y)` becomes
///   `(a*x + c*y + tx, b*x + d*y + ty)`.
/// Composing rotation `R(θ) = [[cos, -sin], [sin, cos]]` with `m`'s
/// linear part yields the new linear coefficients; the translation
/// captures both the rotation of the old translation and the
/// pivot-preservation correction.
pub(crate) fn rotate_about_pivot(
    m: [f32; 6],
    anchor: (f32, f32),
    delta: (f32, f32),
    pivot: (f32, f32),
    modifiers: GestureModifiers,
) -> [f32; 6] {
    let current = (anchor.0 + delta.0, anchor.1 + delta.1);
    let mut theta = (current.1 - pivot.1).atan2(current.0 - pivot.0)
        - (anchor.1 - pivot.1).atan2(anchor.0 - pivot.0);
    if modifiers.shift {
        // Snap to the nearest 15°. The plan calls this out as the
        // Shift constraint on rotate.
        let step = std::f32::consts::PI / 12.0; // 15° in radians
        theta = (theta / step).round() * step;
    }
    let (s, c) = theta.sin_cos();
    let [a, b, cc, d, tx, ty] = m;
    let new_a = c * a - s * b;
    let new_b = s * a + c * b;
    let new_c = c * cc - s * d;
    let new_d = s * cc + c * d;
    let new_tx = c * tx - s * ty + (1.0 - c) * pivot.0 + s * pivot.1;
    let new_ty = s * tx + c * ty - s * pivot.0 + (1.0 - c) * pivot.1;
    [new_a, new_b, new_c, new_d, new_tx, new_ty]
}

/// Editor-ops — compose a shear about `pivot` onto `m` (horizontal for
/// [`ShearAxis::X`]; the Y case mirrors it on the other axis).
/// The shear factor is the pointer's x-delta normalised by the
/// grabbed point's vertical lever arm from the pivot (so the grabbed
/// edge follows the pointer); points on the pivot's horizontal axis
/// can't shear (eps guard). Shift snaps the shear ANGLE — atan(k) —
/// to 15° steps, mirroring Rotate's constraint. Shear-about-pivot:
/// `x' = x + k·(y − pivot.y)`, `y' = y`, composed onto the IDML
/// packing the same way `rotate_about_pivot` does.
pub(crate) fn shear_about_pivot(
    m: [f32; 6],
    anchor: (f32, f32),
    delta: (f32, f32),
    pivot: (f32, f32),
    axis: ShearAxis,
    modifiers: GestureModifiers,
) -> [f32; 6] {
    // X slants along x by the vertical lever; Y along y by the
    // horizontal one (Free Transform's side handles, editor ADR 295).
    let (lever, drag) = match axis {
        ShearAxis::X => (anchor.1 - pivot.1, delta.0),
        ShearAxis::Y => (anchor.0 - pivot.0, delta.1),
    };
    if lever.abs() < 1e-3 {
        return m;
    }
    let mut k = drag / lever;
    if modifiers.shift {
        let step = std::f32::consts::PI / 12.0; // 15° in radians
        let angle = k.atan();
        k = ((angle / step).round() * step).tan();
    }
    let [a, b, c, d, tx, ty] = m;
    match axis {
        // S·M with S = [1 k; 0 1] (row form on column vectors), then the
        // pivot correction keeps `pivot` a fixed point.
        ShearAxis::X => [a + k * b, b, c + k * d, d, tx + k * ty - k * pivot.1, ty],
        // S = [1 0; k 1]: y' = y + k·(x − pivot.x).
        ShearAxis::Y => [a, b + k * a, c, d + k * c, tx, ty + k * tx - k * pivot.0],
    }
}

/// Phase G — signed angle (radians) from `from` to `to` about the
/// origin. Used by RotateContent to compute the user-perceived
/// rotation in world space.
fn signed_angle_between(from: (f32, f32), to: (f32, f32)) -> f32 {
    to.1.atan2(to.0) - from.1.atan2(from.0)
}

/// Phase G — snap a rotation angle to the nearest 15° increment.
/// Matches Phase D's Shift behavior.
fn snap_angle_to_15deg(theta: f32) -> f32 {
    let step = std::f32::consts::PI / 12.0;
    (theta / step).round() * step
}

/// Phase G — apply a rotation by `theta` to `m` about a pivot
/// expressed in `m`'s OUTPUT coord frame (i.e. the same frame `m`'s
/// translation lands in). Used for content gestures where the
/// pivot is the frame-inner bounds centroid.
fn rotate_matrix_about_pivot_local(m: [f32; 6], theta: f32, pivot: (f32, f32)) -> [f32; 6] {
    let (s, c) = theta.sin_cos();
    let [a, b, cc, d, tx, ty] = m;
    let new_a = c * a - s * b;
    let new_b = s * a + c * b;
    let new_c = c * cc - s * d;
    let new_d = s * cc + c * d;
    let new_tx = c * tx - s * ty + (1.0 - c) * pivot.0 + s * pivot.1;
    let new_ty = s * tx + c * ty - s * pivot.0 + (1.0 - c) * pivot.1;
    [new_a, new_b, new_c, new_d, new_tx, new_ty]
}

/// The axes a single `Scale` target works along: the linear part of its
/// spread-space transform (a group's composed through its parents).
/// `None` — the page axes — for an untransformed or degenerate one.
fn own_axes(
    snap: &NodeSnapshot,
    group_frames: &std::collections::HashMap<String, GroupFrame>,
) -> Option<[f32; 4]> {
    let m = match &snap.node_id {
        NodeId::Group(id) => paged_mutate::group_frame::compose(
            group_frames.get(id).and_then(|g| g.parent_frame),
            snap.item_transform,
        ),
        _ => snap.item_transform,
    }?;
    let [a, b, c, d, _, _] = m;
    let det = a * d - b * c;
    (det.is_finite() && det.abs() > 1e-6).then_some([a, b, c, d])
}

/// Scale the matrix `m` about `pivot` along the axes of `frame` (the
/// page's when `None`), by per-axis factors: the ratio of the pointer's
/// offset from the pivot (`anchor + delta`) to the anchor's, both read in
/// that frame. An offset with no component along an axis (a side handle)
/// leaves that axis alone, whatever the pointer does across it. With
/// `modifiers.shift` the scale locks to the dominant axis.
pub(crate) fn scale_about_pivot(
    m: [f32; 6],
    anchor: (f32, f32),
    delta: (f32, f32),
    pivot: (f32, f32),
    frame: Option<[f32; 4]>,
    modifiers: GestureModifiers,
) -> [f32; 6] {
    let [fa, fb, fc, fd] = frame.unwrap_or([1.0, 0.0, 0.0, 1.0]);
    let det = fa * fd - fb * fc;
    let into_frame = |(x, y): (f32, f32)| ((fd * x - fc * y) / det, (fa * y - fb * x) / det);
    let held = into_frame((anchor.0 - pivot.0, anchor.1 - pivot.1));
    let now = into_frame((anchor.0 + delta.0 - pivot.0, anchor.1 + delta.1 - pivot.1));
    // Relative, not absolute: in a turned frame a side handle's offset
    // carries rounding noise across the axis, and a ratio of two noises
    // is not a scale.
    let reach = held.0.hypot(held.1);
    let ratio = |now: f32, held: f32| {
        if held.abs() <= 1e-3 * reach {
            1.0
        } else {
            now / held
        }
    };
    let (sx, sy) = (ratio(now.0, held.0), ratio(now.1, held.1));
    let (sx, sy) = if modifiers.shift {
        // Lock aspect → drive both axes by the dominant scale.
        let dom = if (sx.abs() - 1.0).abs() > (sy.abs() - 1.0).abs() {
            sx
        } else {
            sy
        };
        (dom, dom)
    } else {
        (sx, sy)
    };
    // K = F · diag(sx, sy) · F⁻¹, the scale in spread space; the identity
    // frame reduces it to diag(sx, sy).
    let k00 = (fa * sx * fd - fc * sy * fb) / det;
    let k01 = fa * fc * (sy - sx) / det;
    let k10 = fb * fd * (sx - sy) / det;
    let k11 = (fd * sy * fa - fb * sx * fc) / det;
    let [a, b, c, d, tx, ty] = m;
    let (ox, oy) = (tx - pivot.0, ty - pivot.1);
    [
        k00 * a + k01 * b,
        k10 * a + k11 * b,
        k00 * c + k01 * d,
        k10 * c + k11 * d,
        k00 * ox + k01 * oy + pivot.0,
        k10 * ox + k11 * oy + pivot.1,
    ]
}

/// Track K — does a parsed spread host the frame identified by
/// `raw_id`? Walks every per-kind vec until one is found. Returns
/// false for unknown ids.
/// v80 (engine ADR 1302) — the refusal a failed copy stands for: the item
/// the error names (the first root when it names none of them) and the
/// error's own words.
fn refusal_of_nodes(roots: &[&NodeSnapshot], e: &paged_mutate::OperationError) -> DuplicateRefusal {
    let (node, reason) = match e {
        paged_mutate::OperationError::InvalidValue { node, reason, .. } => {
            (Some(node), reason.clone())
        }
        other => (None, other.to_string()),
    };
    let id = node
        .and_then(|n| roots.iter().find(|s| &s.node_id == n))
        .or(roots.first())
        .map_or(ElementId::Group(String::new()), |s| s.id.clone());
    DuplicateRefusal { id, reason }
}

fn refusal_of(snapshots: &[NodeSnapshot], e: &paged_mutate::OperationError) -> DuplicateRefusal {
    let roots: Vec<&NodeSnapshot> = snapshots.iter().collect();
    refusal_of_nodes(&roots, e)
}

fn spread_contains_frame(spread: &paged_model::Spread, raw_id: &str) -> bool {
    if spread
        .text_frames
        .iter()
        .any(|f| f.self_id.as_deref() == Some(raw_id))
    {
        return true;
    }
    if spread
        .rectangles
        .iter()
        .any(|r| r.self_id.as_deref() == Some(raw_id))
    {
        return true;
    }
    if spread
        .polygons
        .iter()
        .any(|p| p.self_id.as_deref() == Some(raw_id))
    {
        return true;
    }
    if spread
        .ovals
        .iter()
        .any(|o| o.self_id.as_deref() == Some(raw_id))
    {
        return true;
    }
    if spread
        .graphic_lines
        .iter()
        .any(|g| g.self_id.as_deref() == Some(raw_id))
    {
        return true;
    }
    false
}

fn transformed_aabb(b: Bounds, m: Option<[f32; 6]>) -> [f32; 4] {
    let m = m.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let corners = [
        (
            m[0] * b.left + m[2] * b.top + m[4],
            m[1] * b.left + m[3] * b.top + m[5],
        ),
        (
            m[0] * b.right + m[2] * b.top + m[4],
            m[1] * b.right + m[3] * b.top + m[5],
        ),
        (
            m[0] * b.right + m[2] * b.bottom + m[4],
            m[1] * b.right + m[3] * b.bottom + m[5],
        ),
        (
            m[0] * b.left + m[2] * b.bottom + m[4],
            m[1] * b.left + m[3] * b.bottom + m[5],
        ),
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
    // Return [top, left, bottom, right] in SPREAD coords.
    [min_y, min_x, max_y, max_x]
}

/// Phase D — average of every snapshot's transformed centroid in
/// spread coords. The pivot only when the selection has no box (a
/// target without geometry); see [`CanvasModel::selection_box`].
fn union_centroid_in_spread(snapshots: &[NodeSnapshot]) -> (f32, f32) {
    let mut sx = 0.0_f32;
    let mut sy = 0.0_f32;
    let mut n = 0_f32;
    for snap in snapshots {
        let cx = (snap.bounds.left + snap.bounds.right) * 0.5;
        let cy = (snap.bounds.top + snap.bounds.bottom) * 0.5;
        let (wx, wy) = match snap.item_transform {
            Some(m) => (m[0] * cx + m[2] * cy + m[4], m[1] * cx + m[3] * cy + m[5]),
            None => (cx, cy),
        };
        sx += wx;
        sy += wy;
        n += 1.0;
    }
    if n == 0.0 {
        (0.0, 0.0)
    } else {
        (sx / n, sy / n)
    }
}

/// Resize math. Each handle moves the corresponding edge(s); `alt`
/// mirrors the delta on the opposite edge (resize from centre);
/// `shift` constrains the resize to the snapshot's aspect ratio.
fn apply_resize(
    snap: Bounds,
    handle: ResizeHandle,
    delta: (f32, f32),
    modifiers: GestureModifiers,
) -> Bounds {
    let (dx, dy) = delta;
    let mut top = snap.top;
    let mut left = snap.left;
    let mut bottom = snap.bottom;
    let mut right = snap.right;
    if handle.moves_north() {
        top += dy;
    }
    if handle.moves_south() {
        bottom += dy;
    }
    if handle.moves_west() {
        left += dx;
    }
    if handle.moves_east() {
        right += dx;
    }
    if modifiers.alt {
        // Mirror the delta on the opposite edge so the box grows /
        // shrinks symmetrically about its centre.
        if handle.moves_north() {
            bottom -= dy;
        }
        if handle.moves_south() {
            top -= dy;
        }
        if handle.moves_west() {
            right -= dx;
        }
        if handle.moves_east() {
            left -= dx;
        }
    }
    if modifiers.shift {
        let orig_w = snap.right - snap.left;
        let orig_h = snap.bottom - snap.top;
        if orig_w.abs() < 1e-6 || orig_h.abs() < 1e-6 {
            return Bounds {
                top,
                left,
                bottom,
                right,
            };
        }
        let new_w = right - left;
        let new_h = bottom - top;
        if handle.is_corner() {
            // Pick the dominant scale (whichever axis the user drove
            // hardest) and propagate to the other axis.
            let scale_w = new_w / orig_w;
            let scale_h = new_h / orig_h;
            let s = if (scale_w.abs() - 1.0).abs() > (scale_h.abs() - 1.0).abs() {
                scale_w
            } else {
                scale_h
            };
            let w = orig_w * s;
            let h = orig_h * s;
            if modifiers.alt {
                let cx = (snap.left + snap.right) * 0.5;
                let cy = (snap.top + snap.bottom) * 0.5;
                left = cx - w * 0.5;
                right = cx + w * 0.5;
                top = cy - h * 0.5;
                bottom = cy + h * 0.5;
            } else {
                // Anchor on the fixed corner.
                if handle.moves_north() {
                    top = bottom - h;
                } else {
                    bottom = top + h;
                }
                if handle.moves_west() {
                    left = right - w;
                } else {
                    right = left + w;
                }
            }
        } else {
            // Edge handle + Shift: propagate the dominant axis to the
            // perpendicular dimension, anchored on the centre of the
            // perpendicular axis so the locked-aspect resize doesn't
            // visibly drift sideways.
            if handle.is_horizontal_edge() {
                let scale = new_h / orig_h;
                let w = orig_w * scale;
                let cx = (snap.left + snap.right) * 0.5;
                left = cx - w * 0.5;
                right = cx + w * 0.5;
            } else {
                let scale = new_w / orig_w;
                let h = orig_h * scale;
                let cy = (snap.top + snap.bottom) * 0.5;
                top = cy - h * 0.5;
                bottom = cy + h * 0.5;
            }
        }
    }
    Bounds {
        top,
        left,
        bottom,
        right,
    }
}

fn write_mutation_to_scene(
    scene: &mut paged_scene::Document,
    node: &NodeId,
    mutation: NodeMutation,
) {
    match node {
        NodeId::TextFrame(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(f) = parsed
                    .spread
                    .text_frames
                    .iter_mut()
                    .find(|f| f.self_id.as_deref() == Some(id.as_str()))
                {
                    match mutation {
                        NodeMutation::Bounds(b) => f.bounds = b,
                        NodeMutation::Reshape { bounds, anchors } => {
                            f.bounds = bounds;
                            f.anchors = anchors;
                        }
                        NodeMutation::Transform(m) => f.item_transform = m,
                        // TextFrames don't carry an image content
                        // transform — silently ignore (the caller's
                        // snapshot would have refused at begin time
                        // for TranslateContent on a non-image node
                        // if that guard lands; for now it's a no-op).
                        NodeMutation::ImageTransform(_) => {}
                        // TextFrames don't have a path either —
                        // PathEdit on a TextFrame is a no-op.
                        NodeMutation::PathPoint { .. } => {}
                    }
                    return;
                }
            }
        }
        NodeId::Rectangle(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(r) = parsed
                    .spread
                    .rectangles
                    .iter_mut()
                    .find(|r| r.self_id.as_deref() == Some(id.as_str()))
                {
                    match mutation {
                        NodeMutation::Bounds(b) => r.bounds = b,
                        NodeMutation::Reshape { bounds, anchors } => {
                            r.bounds = bounds;
                            r.anchors = anchors;
                        }
                        NodeMutation::Transform(m) => r.item_transform = m,
                        NodeMutation::ImageTransform(m) => r.image_item_transform = m,
                        // Rectangles don't carry path points — no-op.
                        NodeMutation::PathPoint { .. } => {}
                    }
                    return;
                }
            }
        }
        NodeId::Polygon(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(p) = parsed
                    .spread
                    .polygons
                    .iter_mut()
                    .find(|p| p.self_id.as_deref() == Some(id.as_str()))
                {
                    match mutation {
                        NodeMutation::PathPoint { address, position } => {
                            if let Some(anchor) = p.anchors.get_mut(address.index) {
                                match address.role {
                                    paged_mutate::PathPointRole::Anchor => {
                                        let dx = position[0] - anchor.anchor.0;
                                        let dy = position[1] - anchor.anchor.1;
                                        anchor.anchor = (position[0], position[1]);
                                        anchor.left = (anchor.left.0 + dx, anchor.left.1 + dy);
                                        anchor.right = (anchor.right.0 + dx, anchor.right.1 + dy);
                                    }
                                    paged_mutate::PathPointRole::Left => {
                                        anchor.left = (position[0], position[1]);
                                    }
                                    paged_mutate::PathPointRole::Right => {
                                        anchor.right = (position[0], position[1]);
                                    }
                                }
                            }
                        }
                        // C-78 — a polygon is dragged, rotated and
                        // scaled like any other item. These two were
                        // dropped here, so a path never followed the
                        // pointer: the preview showed nothing until
                        // (and, for a translate, not even after) the
                        // commit.
                        NodeMutation::Bounds(b) => p.bounds = b,
                        NodeMutation::Reshape { bounds, anchors } => {
                            p.bounds = bounds;
                            p.anchors = anchors;
                        }
                        NodeMutation::Transform(m) => p.item_transform = m,
                        NodeMutation::ImageTransform(_) => {}
                    }
                    return;
                }
            }
        }
        // C-78 — ovals and lines had no arm at all (they fell to the
        // catch-all below), so neither previewed any gesture.
        NodeId::Oval(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(o) = parsed
                    .spread
                    .ovals
                    .iter_mut()
                    .find(|o| o.self_id.as_deref() == Some(id.as_str()))
                {
                    match mutation {
                        NodeMutation::Bounds(b) | NodeMutation::Reshape { bounds: b, .. } => {
                            o.bounds = b
                        }
                        NodeMutation::Transform(m) => o.item_transform = m,
                        // The snapshot does not carry an oval's image
                        // transform, so the content gestures stay off
                        // this kind rather than write one it could not
                        // put back.
                        NodeMutation::ImageTransform(_) | NodeMutation::PathPoint { .. } => {}
                    }
                    return;
                }
            }
        }
        NodeId::GraphicLine(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(l) = parsed
                    .spread
                    .graphic_lines
                    .iter_mut()
                    .find(|l| l.self_id.as_deref() == Some(id.as_str()))
                {
                    match mutation {
                        NodeMutation::Bounds(b) => l.bounds = b,
                        NodeMutation::Reshape { bounds, anchors } => {
                            l.bounds = bounds;
                            l.anchors = anchors;
                        }
                        NodeMutation::Transform(m) => l.item_transform = m,
                        NodeMutation::ImageTransform(_) | NodeMutation::PathPoint { .. } => {}
                    }
                    return;
                }
            }
        }
        NodeId::Group(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(g) = parsed
                    .spread
                    .groups
                    .iter_mut()
                    .find(|g| g.self_id.as_deref() == Some(id.as_str()))
                {
                    if let NodeMutation::Transform(m) = mutation {
                        g.item_transform = m;
                    }
                    return;
                }
            }
        }
        // Every page-item kind is handled above; what remains (pages,
        // stories, layers…) is never a gesture target.
        _ => {}
    }
}

fn restore_snapshot_in_scene(scene: &mut paged_scene::Document, snap: &NodeSnapshot) {
    match &snap.node_id {
        NodeId::TextFrame(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(f) = parsed
                    .spread
                    .text_frames
                    .iter_mut()
                    .find(|f| f.self_id.as_deref() == Some(id.as_str()))
                {
                    f.bounds = snap.bounds;
                    f.item_transform = snap.item_transform;
                    // v80 — a shaped frame's resize wrote its path.
                    if snap.drawn_from_path && !snap.path_anchors.is_empty() {
                        f.anchors = snap.path_anchors.clone();
                    }
                    return;
                }
            }
        }
        NodeId::Rectangle(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(r) = parsed
                    .spread
                    .rectangles
                    .iter_mut()
                    .find(|r| r.self_id.as_deref() == Some(id.as_str()))
                {
                    r.bounds = snap.bounds;
                    r.item_transform = snap.item_transform;
                    r.image_item_transform = snap.image_item_transform;
                    // v80 — a many-anchored rectangle's resize wrote its
                    // path.
                    if snap.drawn_from_path && !snap.path_anchors.is_empty() {
                        r.anchors = snap.path_anchors.clone();
                    }
                    return;
                }
            }
        }
        NodeId::Polygon(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(p) = parsed
                    .spread
                    .polygons
                    .iter_mut()
                    .find(|p| p.self_id.as_deref() == Some(id.as_str()))
                {
                    p.bounds = snap.bounds;
                    p.item_transform = snap.item_transform;
                    p.anchors = snap.path_anchors.clone();
                    return;
                }
            }
        }
        NodeId::Group(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(g) = parsed
                    .spread
                    .groups
                    .iter_mut()
                    .find(|g| g.self_id.as_deref() == Some(id.as_str()))
                {
                    g.item_transform = snap.item_transform;
                    return;
                }
            }
        }
        // C-78 — the two kinds the preview now writes must be put back
        // by the same snapshot, or a cancelled drag would leave them
        // where the pointer was.
        NodeId::Oval(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(o) = parsed
                    .spread
                    .ovals
                    .iter_mut()
                    .find(|o| o.self_id.as_deref() == Some(id.as_str()))
                {
                    o.bounds = snap.bounds;
                    o.item_transform = snap.item_transform;
                    return;
                }
            }
        }
        NodeId::GraphicLine(id) => {
            for parsed in scene.spreads.iter_mut() {
                if let Some(l) = parsed
                    .spread
                    .graphic_lines
                    .iter_mut()
                    .find(|l| l.self_id.as_deref() == Some(id.as_str()))
                {
                    l.bounds = snap.bounds;
                    l.item_transform = snap.item_transform;
                    // v80 — a line's resize wrote its path.
                    l.anchors = snap.path_anchors.clone();
                    return;
                }
            }
        }
        _ => {}
    }
}

/// Test helper — convenience wrapper around `compute_node_mutation`
/// that lets Phase B/C unit tests stay focused on the bounds math
/// without constructing a full `GestureSession`. Returns the new
/// bounds only; transform-emitting gestures (rotate / scale / rotated
/// translate) need the full `compute_node_mutation` path.
#[cfg(test)]
pub(crate) fn compute_new_bounds(
    snapshot: Bounds,
    gesture: GestureType,
    delta: (f32, f32),
    modifiers: GestureModifiers,
) -> Bounds {
    let snap = NodeSnapshot {
        id: ElementId::TextFrame("test".to_string()),
        node_id: NodeId::TextFrame("test".to_string()),
        bounds: snapshot,
        item_transform: None,
        image_item_transform: None,
        path_anchors: Vec::new(),
        drawn_from_path: false,
        path_starts: Vec::new(),
        spread: 0,
    };
    let session = GestureSession {
        handle: GestureHandle(0),
        gesture,
        snapshots: vec![snap.clone()],
        current_delta: Some(delta),
        modifiers,
        anchor_spread: None,
        pivot_spread: None,
        shear_axis: ShearAxis::X,
        camera_scale: None,
        scale_frame: None,
        group_frames: std::collections::HashMap::new(),
        resize_box: None,
        preview_copies: None,
        snap_hold: Default::default(),
        duplicate_check: None,
    };
    match compute_node_mutation(&snap, &session, delta) {
        NodeMutation::Bounds(b) | NodeMutation::Reshape { bounds: b, .. } => b,
        NodeMutation::Transform(_)
        | NodeMutation::ImageTransform(_)
        | NodeMutation::PathPoint { .. } => snapshot,
    }
}

fn build_ops_from_mutation(snap: &NodeSnapshot, mutation: NodeMutation) -> Vec<Operation> {
    let op = match mutation {
        NodeMutation::Bounds(b) => Operation::SetProperty {
            node: snap.node_id.clone(),
            path: PropertyPath::FrameBounds,
            value: Value::Bounds([b.top, b.left, b.bottom, b.right]),
        },
        // v80 (engine ADR 1302) — box, then path, in one step; subpaths keep their starts.
        NodeMutation::Reshape { bounds: b, anchors } => {
            return vec![
                Operation::SetProperty {
                    node: snap.node_id.clone(),
                    path: PropertyPath::FrameBounds,
                    value: Value::Bounds([b.top, b.left, b.bottom, b.right]),
                },
                Operation::SetProperty {
                    node: snap.node_id.clone(),
                    path: PropertyPath::FramePath,
                    value: Value::FramePath {
                        anchors: anchors
                            .iter()
                            .map(paged_mutate::operation::PathAnchorSpec::from_parse)
                            .collect(),
                        subpath_starts: snap.path_starts.clone(),
                        subpath_open: None,
                    },
                },
            ];
        }
        NodeMutation::Transform(m) => Operation::SetProperty {
            node: snap.node_id.clone(),
            path: PropertyPath::FrameTransform,
            value: Value::Transform(m),
        },
        NodeMutation::ImageTransform(m) => Operation::SetProperty {
            node: snap.node_id.clone(),
            path: PropertyPath::ImageContentTransform,
            value: Value::Transform(m),
        },
        NodeMutation::PathPoint { address, position } => Operation::SetProperty {
            node: snap.node_id.clone(),
            path: PropertyPath::FramePathPoint,
            value: Value::PathPoint { address, position },
        },
    };
    vec![op]
}

/// v80 (engine ADR 1302) — a resized item's path, carried from its old box
/// to its new one (both in the item's own space): every point keeps its
/// place relative to the box. An axis the old box has no extent along (a
/// straight line) moves with the box's edge instead of scaling.
fn map_path_into(
    anchors: &[paged_model::PathAnchor],
    from: Bounds,
    to: Bounds,
) -> Vec<paged_model::PathAnchor> {
    let axis = |v: f32, a0: f32, a1: f32, b0: f32, b1: f32| {
        let span = a1 - a0;
        if span.abs() < 1e-6 {
            v + (b0 - a0)
        } else {
            b0 + (v - a0) * (b1 - b0) / span
        }
    };
    let map = |(x, y): (f32, f32)| {
        (
            axis(x, from.left, from.right, to.left, to.right),
            axis(y, from.top, from.bottom, to.top, to.bottom),
        )
    };
    anchors
        .iter()
        .map(|a| paged_model::PathAnchor {
            anchor: map(a.anchor),
            left: map(a.left),
            right: map(a.right),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gesture_sab_layout_constants_match_spec() {
        // Locked-down byte size + u32-word offsets. The TS-side mirror
        // in `packages/client/src/sab/gesture.ts` reads
        // `gestureSabBytes()` from wasm at worker init and asserts its
        // own `OFFSET_*` constants against
        // `GestureSabLayout::canonical()` — any drift here will fire
        // a `protocolMismatch` warning on the canvas.
        assert_eq!(GESTURE_SAB_BYTES, 32);
        assert_eq!(GESTURE_OFFSET_HANDLE_LO, 0);
        assert_eq!(GESTURE_OFFSET_HANDLE_HI, 1);
        assert_eq!(GESTURE_OFFSET_DX, 2);
        assert_eq!(GESTURE_OFFSET_DY, 3);
        assert_eq!(GESTURE_OFFSET_MODIFIERS, 4);
        assert_eq!(GESTURE_OFFSET_SEQ, 5);
        assert_eq!(GESTURE_OFFSET_GEN_LO, 6);
        assert_eq!(GESTURE_OFFSET_GEN_HI, 7);
        assert_eq!(GESTURE_MODIFIER_SHIFT, 0b001);
        assert_eq!(GESTURE_MODIFIER_ALT, 0b010);
        assert_eq!(GESTURE_MODIFIER_DISABLE_SNAP, 0b100);
        // Total bytes = 8 u32 words.
        assert_eq!(GESTURE_SAB_BYTES, 8 * std::mem::size_of::<u32>());
    }

    #[test]
    fn gesture_sab_layout_canonical_matches_constants() {
        let lo = GestureSabLayout::canonical();
        assert_eq!(lo.bytes, GESTURE_SAB_BYTES as u32);
        assert_eq!(lo.offset_handle_lo, GESTURE_OFFSET_HANDLE_LO as u32);
        assert_eq!(lo.offset_handle_hi, GESTURE_OFFSET_HANDLE_HI as u32);
        assert_eq!(lo.offset_dx, GESTURE_OFFSET_DX as u32);
        assert_eq!(lo.offset_dy, GESTURE_OFFSET_DY as u32);
        assert_eq!(lo.offset_modifiers, GESTURE_OFFSET_MODIFIERS as u32);
        assert_eq!(lo.offset_seq, GESTURE_OFFSET_SEQ as u32);
        assert_eq!(lo.offset_gen_lo, GESTURE_OFFSET_GEN_LO as u32);
        assert_eq!(lo.offset_gen_hi, GESTURE_OFFSET_GEN_HI as u32);
        assert_eq!(lo.modifier_shift, GESTURE_MODIFIER_SHIFT);
        assert_eq!(lo.modifier_alt, GESTURE_MODIFIER_ALT);
        assert_eq!(lo.modifier_disable_snap, GESTURE_MODIFIER_DISABLE_SNAP);
    }

    fn b(top: f32, left: f32, bottom: f32, right: f32) -> Bounds {
        Bounds {
            top,
            left,
            bottom,
            right,
        }
    }

    fn assert_close(a: Bounds, e: Bounds) {
        let d = |x: f32, y: f32| (x - y).abs() < 1e-3;
        assert!(d(a.top, e.top), "top: got {} expected {}", a.top, e.top);
        assert!(
            d(a.left, e.left),
            "left: got {} expected {}",
            a.left,
            e.left
        );
        assert!(
            d(a.bottom, e.bottom),
            "bottom: got {} expected {}",
            a.bottom,
            e.bottom
        );
        assert!(
            d(a.right, e.right),
            "right: got {} expected {}",
            a.right,
            e.right
        );
    }

    const NONE: GestureModifiers = GestureModifiers {
        shift: false,
        alt: false,
        disable_snap: false,
    };
    const ALT: GestureModifiers = GestureModifiers {
        shift: false,
        alt: true,
        disable_snap: false,
    };
    const SHIFT: GestureModifiers = GestureModifiers {
        shift: true,
        alt: false,
        disable_snap: false,
    };

    #[test]
    fn inverse_rotate_delta_passes_through_identity() {
        let d = inverse_rotate_delta(None, (3.0, -5.0));
        assert!((d.0 - 3.0).abs() < 1e-4);
        assert!((d.1 - -5.0).abs() < 1e-4);
        let d2 = inverse_rotate_delta(Some(IDENTITY), (10.0, 7.0));
        assert!((d2.0 - 10.0).abs() < 1e-4);
        assert!((d2.1 - 7.0).abs() < 1e-4);
    }

    #[test]
    fn inverse_rotate_delta_undoes_90_rotation() {
        // 90° rotation: (1, 0) → (0, 1); inverse takes (0, 1) → (1, 0).
        let m = [0.0, 1.0, -1.0, 0.0, 50.0, 50.0];
        let d = inverse_rotate_delta(Some(m), (0.0, 1.0));
        assert!((d.0 - 1.0).abs() < 1e-3, "x={}", d.0);
        assert!(d.1.abs() < 1e-3, "y={}", d.1);
    }

    #[test]
    fn shift_constrains_translate_to_dominant_axis() {
        // |dx| > |dy| → y is dropped.
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Translate,
            (30.0, 5.0),
            GestureModifiers {
                shift: true,
                alt: false,
                disable_snap: false,
            },
        );
        assert_close(out, b(0.0, 30.0, 100.0, 130.0));
        // |dy| > |dx| → x is dropped.
        let out = compute_new_bounds(
            snap,
            GestureType::Translate,
            (3.0, -40.0),
            GestureModifiers {
                shift: true,
                alt: false,
                disable_snap: false,
            },
        );
        assert_close(out, b(-40.0, 0.0, 60.0, 100.0));
    }

    #[test]
    fn translate_shifts_all_four_edges() {
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(snap, GestureType::Translate, (5.0, 7.0), NONE);
        assert_close(out, b(7.0, 5.0, 107.0, 105.0));
    }

    #[test]
    fn resize_north_moves_only_top() {
        let snap = b(100.0, 100.0, 200.0, 200.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::North,
            },
            (15.0, -20.0),
            NONE,
        );
        // Only top changed. dx is ignored for a cardinal vertical edge
        // — that's industry convention; cardinal handles only move
        // their own edge regardless of perpendicular motion.
        assert_close(out, b(80.0, 100.0, 200.0, 200.0));
    }

    #[test]
    fn resize_east_moves_only_right() {
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::East,
            },
            (25.0, 10.0),
            NONE,
        );
        assert_close(out, b(0.0, 0.0, 100.0, 125.0));
    }

    #[test]
    fn resize_southeast_moves_two_edges() {
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::SouthEast,
            },
            (10.0, 20.0),
            NONE,
        );
        assert_close(out, b(0.0, 0.0, 120.0, 110.0));
    }

    #[test]
    fn resize_northwest_moves_two_edges() {
        let snap = b(50.0, 50.0, 150.0, 150.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::NorthWest,
            },
            (-5.0, -10.0),
            NONE,
        );
        assert_close(out, b(40.0, 45.0, 150.0, 150.0));
    }

    #[test]
    fn alt_resize_mirrors_about_centre() {
        // SE handle + Alt: right and bottom each move by (dx, dy);
        // left and top each move by (-dx, -dy). The centre stays put.
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::SouthEast,
            },
            (10.0, 20.0),
            ALT,
        );
        assert_close(out, b(-20.0, -10.0, 120.0, 110.0));
    }

    #[test]
    fn alt_north_edge_mirrors_top_and_bottom() {
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::North,
            },
            (0.0, -15.0),
            ALT,
        );
        // North edge moves up by 15; bottom mirrors down by 15.
        assert_close(out, b(-15.0, 0.0, 115.0, 100.0));
    }

    #[test]
    fn shift_corner_locks_aspect_ratio() {
        // Original is 100×100 (square). Drag SE by (40, 20): without
        // Shift you'd get 140×120 (non-square). With Shift the
        // dominant axis wins → 140×140.
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::SouthEast,
            },
            (40.0, 20.0),
            SHIFT,
        );
        assert_close(out, b(0.0, 0.0, 140.0, 140.0));
    }

    #[test]
    fn shift_corner_preserves_aspect_for_non_square_snapshot() {
        // 100 wide × 50 tall. Drag SE by (50, 10): scale_w = 1.5,
        // scale_h = 1.2. Dominant is scale_w; new bounds = 150 × 75.
        let snap = b(0.0, 0.0, 50.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::SouthEast,
            },
            (50.0, 10.0),
            SHIFT,
        );
        // The aspect ratio is preserved (100:50 = 2:1).
        let w = out.right - out.left;
        let h = out.bottom - out.top;
        assert!((w / h - 2.0).abs() < 1e-3, "w/h={}", w / h);
        // Anchored at NW: top + left unchanged.
        assert!(out.top.abs() < 1e-3);
        assert!(out.left.abs() < 1e-3);
    }

    #[test]
    fn shift_corner_with_alt_anchors_centre() {
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::SouthEast,
            },
            (50.0, 30.0),
            GestureModifiers {
                shift: true,
                alt: true,
                disable_snap: false,
            },
        );
        // Centre stays at (50, 50); dominant scale_w = 1.5 → 150×150.
        // Centre-anchored: bounds = (-25, -25, 125, 125).
        let cx = (out.left + out.right) * 0.5;
        let cy = (out.top + out.bottom) * 0.5;
        assert!((cx - 50.0).abs() < 1e-3);
        assert!((cy - 50.0).abs() < 1e-3);
        let w = out.right - out.left;
        let h = out.bottom - out.top;
        assert!((w - h).abs() < 1e-3);
    }

    #[test]
    fn shift_edge_propagates_to_perpendicular_axis() {
        // East edge with Shift. Drag right by 50 (scale_w = 1.5).
        // Height also scales by 1.5 → 150, anchored on centre.
        let snap = b(0.0, 0.0, 100.0, 100.0);
        let out = compute_new_bounds(
            snap,
            GestureType::Resize {
                handle: ResizeHandle::East,
            },
            (50.0, 0.0),
            SHIFT,
        );
        let h = out.bottom - out.top;
        assert!((h - 150.0).abs() < 1e-3, "h={h}");
        // Centre on the perpendicular axis stays at 50.
        let cy = (out.top + out.bottom) * 0.5;
        assert!((cy - 50.0).abs() < 1e-3, "cy={cy}");
    }

    // ---- Phase G — content-transform gestures (RotateContent /
    //      ScaleContent) -----------------------------------------------------

    #[test]
    fn rotate_content_pivot_is_fixed_under_rotation() {
        // Rotating about a pivot must leave the pivot point itself
        // unmoved: applying the resulting transform to `pivot` returns
        // `pivot`.
        let m = IDENTITY;
        let pivot = (40.0, 60.0);
        let out = rotate_matrix_about_pivot_local(m, std::f32::consts::FRAC_PI_2, pivot);
        // Map pivot through `out`: (a*x + c*y + tx, b*x + d*y + ty).
        let [a, bb, c, d, tx, ty] = out;
        let px = a * pivot.0 + c * pivot.1 + tx;
        let py = bb * pivot.0 + d * pivot.1 + ty;
        assert!((px - pivot.0).abs() < 1e-3, "px={px}");
        assert!((py - pivot.1).abs() < 1e-3, "py={py}");
    }

    #[test]
    fn rotate_content_90_maps_basis_correctly() {
        // 90° CCW about the origin: x-basis (1,0) → (0,1).
        let out =
            rotate_matrix_about_pivot_local(IDENTITY, std::f32::consts::FRAC_PI_2, (0.0, 0.0));
        let [a, b, _c, _d, _tx, _ty] = out;
        assert!(a.abs() < 1e-3, "a={a}");
        assert!((b - 1.0).abs() < 1e-3, "b={b}");
    }

    #[test]
    fn scale_factors_ratio_from_anchor_and_delta() {
        // Anchor 100 right of the pivot, dragged +50 → sx = 1.5; 50 below
        // it with no y delta → sy = 1.0.
        let out = scale_about_pivot(IDENTITY, (100.0, 50.0), (50.0, 0.0), (0.0, 0.0), None, NONE);
        assert!((out[0] - 1.5).abs() < 1e-3, "sx={}", out[0]);
        assert!((out[3] - 1.0).abs() < 1e-3, "sy={}", out[3]);
    }

    #[test]
    fn scale_factors_shift_locks_to_dominant_axis() {
        // sx = 1.5 (|Δ|=0.5), sy = 1.2 (|Δ|=0.2): Shift picks the
        // dominant (sx) for both axes — uniform scale.
        let out = scale_about_pivot(
            IDENTITY,
            (100.0, 100.0),
            (50.0, 20.0),
            (0.0, 0.0),
            None,
            SHIFT,
        );
        assert!((out[0] - 1.5).abs() < 1e-3, "sx={}", out[0]);
        assert!((out[3] - 1.5).abs() < 1e-3, "sy={}", out[3]);
    }

    #[test]
    fn scale_in_the_page_frame_is_a_diagonal_scale_about_the_pivot() {
        // Anchor 100 right of and 50 below the pivot, dragged +50, +25:
        // ×1.5 on both page axes, the pivot fixed.
        let m = [1.0, 0.0, 0.0, 1.0, 10.0, 20.0];
        let pivot = (40.0, 60.0);
        let out = scale_about_pivot(m, (140.0, 110.0), (50.0, 25.0), pivot, None, NONE);
        let expect = [
            1.5,
            0.0,
            0.0,
            1.5,
            1.5 * 10.0 - 0.5 * 40.0,
            1.5 * 20.0 - 0.5 * 60.0,
        ];
        for (a, e) in out.iter().zip(expect) {
            assert!((a - e).abs() < 1e-4, "{out:?} vs {expect:?}");
        }
    }

    #[test]
    fn scale_in_a_turned_frame_stays_a_rotation_times_a_diagonal() {
        // A 30° frame; the anchor 100 along its x axis from the pivot,
        // dragged 50 further along it and 20 across it: ×1.5 along the
        // frame's x, ×1 along its y (a side handle ignores the wobble).
        let (s, c) = 30.0_f32.to_radians().sin_cos();
        let m = [c, -s, s, c, 100.0, 200.0];
        let pivot = (100.0, 200.0);
        let x = (c, -s);
        let y = (s, c);
        let anchor = (pivot.0 + 100.0 * x.0, pivot.1 + 100.0 * x.1);
        let delta = (50.0 * x.0 + 20.0 * y.0, 50.0 * x.1 + 20.0 * y.1);
        let out = scale_about_pivot(m, anchor, delta, pivot, Some([c, -s, s, c]), NONE);
        let expect = [1.5 * c, -1.5 * s, s, c, 100.0, 200.0];
        for (a, e) in out.iter().zip(expect) {
            assert!((a - e).abs() < 1e-4, "{out:?} vs {expect:?}");
        }
    }

    /// Build an image-frame snapshot + a content-gesture session, run
    /// `compute_node_mutation`, and return the resulting NodeMutation.
    fn content_gesture_mutation(gesture: GestureType) -> NodeMutation {
        let snap = NodeSnapshot {
            id: ElementId::Rectangle("Rectangle/u1".to_string()),
            node_id: NodeId::Rectangle("Rectangle/u1".to_string()),
            bounds: b(0.0, 0.0, 100.0, 100.0),
            item_transform: None,
            image_item_transform: Some(IDENTITY),
            path_anchors: Vec::new(),
            drawn_from_path: false,
            path_starts: Vec::new(),
            spread: 0,
        };
        let session = GestureSession {
            handle: GestureHandle(0),
            gesture,
            snapshots: vec![snap.clone()],
            current_delta: Some((0.0, 50.0)),
            modifiers: NONE,
            anchor_spread: Some((100.0, 50.0)),
            pivot_spread: Some((50.0, 50.0)),
            shear_axis: ShearAxis::X,
            camera_scale: None,
            scale_frame: None,
            group_frames: std::collections::HashMap::new(),
            resize_box: None,
            preview_copies: None,
            snap_hold: Default::default(),
            duplicate_check: None,
        };
        compute_node_mutation(&snap, &session, (0.0, 50.0))
    }

    #[test]
    fn rotate_content_gesture_emits_image_transform_op() {
        // Phase G — RotateContent produces an ImageTransform mutation
        // (not a frame transform); build_ops_from_mutation maps it to a
        // SetProperty on ImageContentTransform.
        let mutation = content_gesture_mutation(GestureType::RotateContent);
        assert!(matches!(mutation, NodeMutation::ImageTransform(Some(_))));
        let snap = NodeSnapshot {
            id: ElementId::Rectangle("Rectangle/u1".to_string()),
            node_id: NodeId::Rectangle("Rectangle/u1".to_string()),
            bounds: b(0.0, 0.0, 100.0, 100.0),
            item_transform: None,
            image_item_transform: Some(IDENTITY),
            path_anchors: Vec::new(),
            drawn_from_path: false,
            path_starts: Vec::new(),
            spread: 0,
        };
        let ops = build_ops_from_mutation(&snap, mutation);
        assert!(matches!(
            ops.as_slice(),
            [paged_mutate::Operation::SetProperty {
                path: paged_mutate::PropertyPath::ImageContentTransform,
                ..
            }]
        ));
    }

    #[test]
    fn scale_content_gesture_emits_image_transform_op() {
        // Phase G — ScaleContent likewise targets ImageContentTransform.
        let mutation = content_gesture_mutation(GestureType::ScaleContent);
        assert!(matches!(mutation, NodeMutation::ImageTransform(Some(_))));
    }
}
