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

//! Payloads of the path operations: anchors, type on a path, the Pathfinder verbs.

use super::*;

/// Track J — wire-shape mirror of `paged_model::PathAnchor`. The
/// parse-side type doesn't carry `Deserialize`/`PartialEq`/`Tsify`,
/// and the mutate API needs all three so this Op crosses the wasm
/// boundary. The field shapes match exactly: `anchor` is the
/// on-curve point, `left` / `right` are the incoming / outgoing
/// Bezier handles, all in the page item's inner coordinate system.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PathAnchorSpec {
    pub anchor: [f32; 2],
    pub left: [f32; 2],
    pub right: [f32; 2],
}

impl PathAnchorSpec {
    pub fn from_parse(a: &paged_model::PathAnchor) -> Self {
        Self {
            anchor: [a.anchor.0, a.anchor.1],
            left: [a.left.0, a.left.1],
            right: [a.right.0, a.right.1],
        }
    }
    pub fn to_parse(&self) -> paged_model::PathAnchor {
        paged_model::PathAnchor {
            anchor: (self.anchor[0], self.anchor[1]),
            left: (self.left[0], self.left[1]),
            right: (self.right[0], self.right[1]),
        }
    }
}

/// C-29 — the `<TextPath>` knobs [`Operation::AttachTextToPath`]
/// exposes. Grouped into one struct so the op, its inverse and the
/// wire all name the same thing.
///
/// Every field maps to an attribute the RENDERER ALREADY HONOURS
/// (verified against `paged_renderer::pipeline::text_path`):
///
///   * `path_type_alignment` → `PathTypeAlignment`: the glyph's
///     vertical seat — `BaselinePathType` (default) / `CenterPathType`
///     / `AscenderPathType` / `DescenderPathType`.
///   * `flip_path_effect` → `FlipPathEffect`: `Flipped` reverses the
///     path direction so the text reads the other way round.
///   * `start_bracket` / `end_bracket` → `StartBracket` /
///     `EndBracket`: the arc-length window the text flows within. The
///     renderer clamps both to the tessellated path length, centres
///     the run in the window when it fits, and drops glyphs past
///     `EndBracket` while reporting `OversetTextDropped`.
///
/// **Deliberately NOT exposed: `PathEffect`.** Only
/// `RainbowPathEffect` actually renders; `SkewPathEffect`,
/// `Path3DRibbonEffect`, `StairStepPathEffect` and
/// `GravityPathEffect` parse but draw as Rainbow. A knob whose value
/// is silently ignored is worse than no knob, so the op does not take
/// one and the created `TextPath` leaves the attribute absent — which
/// IS Rainbow, the IDML default.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TextPathSpec {
    #[serde(default)]
    pub path_type_alignment: Option<String>,
    #[serde(default)]
    pub flip_path_effect: Option<String>,
    #[serde(default)]
    pub start_bracket: Option<f32>,
    #[serde(default)]
    pub end_bracket: Option<f32>,
}

impl TextPathSpec {
    /// Capture the knobs off an existing model entry (used to build
    /// the detach inverse so redo re-creates it identically).
    pub fn from_model(tp: &paged_model::TextPath) -> Self {
        Self {
            path_type_alignment: tp.path_type_alignment.clone(),
            flip_path_effect: tp.flip_path_effect.clone(),
            start_bracket: tp.start_bracket,
            end_bracket: tp.end_bracket,
        }
    }
}

/// SDK Phase 5 (v1 sweep) — wire enum for Pathfinder ops. Mirrors
/// `pathfinder::PathfinderKind` (the internal enum used by the
/// flo_curves layer) — kept separate so the apply layer doesn't
/// leak `flo_curves` types onto the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum PathfinderKind {
    Union,
    Intersect,
    Subtract,
    Exclude,
}

/// B-22 — the region-level Pathfinder verbs, all resolved over one
/// planar arrangement (Illustrator's Pathfinder row, as opposed to the
/// Shape Modes row that [`PathfinderKind`] covers).
///
/// Every verb reads the arrangement's faces and decides, per face,
/// WHICH input owns it. Ownership defaults to the TOPMOST input
/// covering the face — `min(signature)`, since `elements` arrives
/// top-to-bottom — which is what makes the results carry the fill you
/// see on screen at that spot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum PathfinderRegionVerb {
    /// Every face becomes its own object, keeping the attributes of the
    /// topmost input covering it.
    Divide,
    /// Each input is clipped to the part no input above it covers —
    /// "removes the hidden part of a filled object". One result per
    /// input (inputs completely hidden are deleted).
    Trim,
    /// Trim, then coalesce: inputs sharing a fill colour merge into one
    /// object.
    Merge,
    /// Keep only what falls inside the TOPMOST input, coloured by the
    /// objects beneath it; the topmost input is consumed as the cookie
    /// cutter and disappears.
    Crop,
    /// Fills become strokes: the arrangement's EDGES (split at every
    /// crossing) become open line elements.
    Outline,
    /// Illustrator's Minus Back: the FRONTMOST object minus every
    /// object behind it, keeping the front object's paint (C-80). One
    /// result, carried by the front input; the inputs behind it are
    /// consumed. (Until C-80 this kept the BACKMOST object minus the
    /// ones in front — Illustrator's Minus Front.)
    MinusBack,
}

/// B-22 — whether `PathfinderFaces` keeps the named faces or removes
/// them (Shape Builder's drag vs alt-drag).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum FaceSelectMode {
    Keep,
    Remove,
}

/// Engine ADR 1506 — one piece of a split item: a whole outline, in the
/// item's own coordinates.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PathPieceSpec {
    pub anchors: Vec<PathAnchorSpec>,
    /// Where each contour starts; empty: one contour.
    #[serde(default)]
    pub subpath_starts: Vec<usize>,
    /// Which contours are open; empty: all closed.
    #[serde(default)]
    pub subpath_open: Vec<bool>,
}
