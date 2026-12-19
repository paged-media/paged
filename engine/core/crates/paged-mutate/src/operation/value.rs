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

//! `Value`, the payload of a `SetProperty`.
//!
//! This is the *wire-format payload of a `SetProperty` Op*, not the
//! scene-graph `Value<T>` literal-or-binding scaffold in
//! [`paged_scene::Value`]. The two compose — a SetProperty whose value
//! is a `Computed { ... }` binding will encode that intent here and
//! the scene-graph property cell will lift it into its `Value<T>`
//! variant at apply time. For Stage 1 only literal values exist.

use super::*;

/// Typed payload for a `SetProperty` Op. Each variant carries a value
/// of a specific kind; the apply layer's `TypeMismatch` error fires if
/// the variant doesn't match what the path expects.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    tag = "type",
    content = "value",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Value {
    Bounds([f32; 4]),
    ColorRef(Option<String>),
    /// Inspector M1 Phase A: a single floating-point number with an
    /// implicit unit (the property's documentation says which — pt
    /// for stroke weight, % for opacity, etc.). `None` represents
    /// "unset / inherit document default" on properties that allow
    /// the absence; a present `Some(_)` is a per-frame override.
    Length(Option<f32>),
    /// Phase D — 2D affine matrix `[a, b, c, d, tx, ty]` (IDML
    /// `ItemTransform` packing: a point `(x, y)` maps to
    /// `(a*x + c*y + tx, b*x + d*y + ty)`). `None` represents
    /// "no `ItemTransform`" — the renderer falls back to identity.
    Transform(Option<[f32; 6]>),
    /// Phase H — addressed 2D point on a `Polygon`'s `PathPointArray`.
    /// `position` is the new (x, y) in the frame's inner coordinate
    /// system; `address` picks which handle of which anchor.
    PathPoint {
        address: PathPointAddress,
        position: [f32; 2],
    },
    /// Track J — insert a new anchor into the path at `index`. Used
    /// both as the forward value of a `PathPointInsert` op (UI
    /// dispatches it from a segment click; the anchor is the
    /// de-Casteljau split result) and as the inverse value of a
    /// `PathPointRemove` op. `prev_subpath_starts` is populated by
    /// the apply layer when this Value is the inverse of a Remove
    /// — restoring the full pre-Remove subpath-boundary table
    /// guarantees bytewise round-trip even when the Remove
    /// collapsed a degenerate single-anchor subpath. UI senders
    /// leave it `None` and the apply layer derives the new
    /// `subpath_starts` from the increment rule.
    PathPointInsert {
        index: usize,
        anchor: PathAnchorSpec,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
    },
    /// Track J — remove the anchor at `index`. Forward value of a
    /// `PathPointRemove` op (UI dispatches it from Backspace on a
    /// selected anchor); also the inverse value of `PathPointInsert`.
    /// `prev_subpath_starts` mirrors the `PathPointInsert` field
    /// and serves the same round-trip role.
    PathPointRemove {
        index: usize,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
    },
    /// Track J — set the curve type of the anchor at `index`.
    /// `smooth: true` derives handles from neighbour tangents
    /// (1/3-distance heuristic); `smooth: false` collapses handles
    /// to the anchor (corner). When `prev` is `Some`, apply restores
    /// the carried anchor verbatim and ignores `smooth` — used by
    /// the inverse so undo round-trips bytewise even when the
    /// "smooth" derivation would lose the prior handle positions.
    PathPointCurveType {
        index: usize,
        smooth: bool,
        #[serde(default)]
        prev: Option<PathAnchorSpec>,
    },
    /// Plugin-metadata carrier — one Label `KeyValuePair`. `value:
    /// None` deletes the entry; `prev` is the apply-layer snapshot
    /// (`Some(None)` = "was absent") so the inverse restores exactly.
    /// Wire callers leave `prev` at `None`.
    PluginMetadata {
        key: String,
        value: Option<String>,
        /// B-16 — the calling plugin's manifest id. When `Some(id)`, the
        /// engine enforces that `key == "x-paged:<id>"` (mirrors the SDK
        /// door `foreignMetadataKey`), closing the bypass where a bundle
        /// holding the raw handle writes another plugin's namespace.
        /// Additive: `None` (the editor / pre-B-16 callers) keeps the
        /// prefix+cap+envelope-only behaviour. Full teeth arrive with the
        /// isolate; this is the server-side defence-in-depth half.
        #[serde(default)]
        caller: Option<String>,
        #[serde(default)]
        prev: Option<Option<String>>,
    },
    /// Track M — boolean toggle (e.g. layer visibility / lock /
    /// printable). The inverse is just the same Value with the
    /// flag negated.
    Bool(bool),
    /// Track M — plain text value (layer name, future story
    /// titles, etc.). Inverse via the previous text.
    Text(
        #[serde(deserialize_with = "null_as_empty")]
        #[cfg_attr(feature = "schema", schemars(with = "Option<String>"))]
        String,
    ),
    /// SDK Phase 5 (v1 sweep) — full path replacement on any
    /// path-bearing page item. Carries the new anchor list +
    /// `subpath_starts` for compound paths. Used by Pathfinder
    /// (Subtract / Exclude) — the result of a boolean op is a
    /// fresh polygon set that we drop in via one SetProperty,
    /// rather than churning through N PathPointInsert/Remove ops.
    ///
    /// The inverse `Value::FramePath` carries the prior anchors +
    /// starts so undo round-trips bytewise.
    ///
    /// `subpath_open` (engine ADR 1372) — per contour, whether it is open,
    /// parallel to `subpath_starts`. A read carries it; a write that leaves
    /// it out keeps the contours' openness as it was (a missing entry is a
    /// closed contour). The inverse of a write that set it carries the
    /// prior one.
    FramePath {
        anchors: Vec<PathAnchorSpec>,
        subpath_starts: Vec<usize>,
        #[serde(default)]
        subpath_open: Option<Vec<bool>>,
    },
    /// Editor-ops (Scissors) — cut the path at the anchor at flat
    /// `index`. On a CLOSED subpath the contour opens there: the cut
    /// anchor splits into two coincident endpoints (every original
    /// edge survives; the contour just no longer closes). On an OPEN
    /// subpath an interior cut splits it into two open subpaths
    /// sharing duplicated endpoints. Mid-segment cuts are expressed
    /// editor-side as a Batch of `PathPointInsert` (the de Casteljau
    /// split) followed by `PathOpenAt` at the new anchor.
    ///
    /// The `prev_*` triple is inverse-only: the apply layer snapshots
    /// `(anchors, subpath_starts, subpath_open)` before cutting and
    /// the inverse restores all three verbatim — `FramePath` cannot
    /// serve as the inverse because it does not carry `subpath_open`.
    PathOpenAt {
        index: usize,
        #[serde(default)]
        prev_anchors: Option<Vec<PathAnchorSpec>>,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
        #[serde(default)]
        prev_subpath_open: Option<Vec<bool>>,
    },
    /// B-05 — stroke-expansion outline. Same `prev_*` snapshot-
    /// inverse convention as `PathOpenAt` (FramePath lacks
    /// `subpath_open`). `cap`: `"butt" | "round" | "square"`;
    /// `join`: `"miter" | "round" | "bevel"`.
    OutlineStroke {
        width: f32,
        cap: String,
        join: String,
        miter_limit: f32,
        #[serde(default)]
        prev_anchors: Option<Vec<PathAnchorSpec>>,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
        #[serde(default)]
        prev_subpath_open: Option<Vec<bool>>,
    },
    /// B-08 — VARIABLE-width stroke outline. `widths` are the full
    /// stroke widths at evenly-spaced stops along the centreline
    /// (arc-length-normalised), tapering the brush stroke; otherwise the
    /// same snapshot-inverse convention as `OutlineStroke`. `cap`/`join`
    /// reserved for v2 end/join styling.
    OutlineStrokeVariable {
        widths: Vec<f32>,
        cap: String,
        join: String,
        miter_limit: f32,
        #[serde(default)]
        prev_anchors: Option<Vec<PathAnchorSpec>>,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
        #[serde(default)]
        prev_subpath_open: Option<Vec<bool>>,
    },
    /// B-05 — inset (`delta < 0`) / outset (`delta > 0`) of a single
    /// closed contour. Snapshot-inverse like `PathOpenAt`.
    OffsetPath {
        delta: f32,
        join: String,
        miter_limit: f32,
        /// Engine ADR 1019 — which side an OPEN contour is offset to:
        /// `"both"` (absent: the two-sided band), `"left"` or `"right"`
        /// of its direction on the page (one open parallel path).
        /// Closed contours ignore it.
        #[serde(default)]
        side: Option<String>,
        #[serde(default)]
        prev_anchors: Option<Vec<PathAnchorSpec>>,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
        #[serde(default)]
        prev_subpath_open: Option<Vec<bool>>,
    },
    /// B-05 — anchor-reduction within `tolerance` pt max deviation.
    /// Snapshot-inverse like `PathOpenAt`.
    SimplifyPath {
        tolerance: f32,
        /// Degrees, 0–180: anchors whose interior angle is at most this
        /// stay sharp corners and the runs between them are re-fitted
        /// smooth (`paged_geom::kurbo_kernel::simplify_path_with_corners`).
        /// Absent or 0: the plain simplify, as before.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        // schemars drops a default that `skip_serializing_if` skips; say it,
        // so the schema reads this as optional, not as required-or-null.
        #[cfg_attr(feature = "schema", schemars(extend("default" = null)))]
        corner_angle: Option<f32>,
        #[serde(default)]
        prev_anchors: Option<Vec<PathAnchorSpec>>,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
        #[serde(default)]
        prev_subpath_open: Option<Vec<bool>>,
    },
    /// Wave B — close an OPEN subpath (the inverse gesture of
    /// `PathOpenAt`). `subpath` picks the contour by index into
    /// `subpath_starts`; `None` targets the LAST open subpath (the
    /// common single-open-contour case). If the subpath's two
    /// endpoints are coincident — the duplicated-anchor shape a
    /// scissors cut leaves behind — the pair merges back into one
    /// anchor (head takes the tail's incoming handle), reversing the
    /// cut exactly; otherwise the contour is simply marked closed and
    /// the renderer draws the implicit straight closing edge.
    ///
    /// Same `prev_*` snapshot-inverse convention as `PathOpenAt`: a
    /// value arriving WITH the triple is the restore branch (undo /
    /// redo) and sets `(anchors, subpath_starts, subpath_open)`
    /// verbatim.
    ClosePath {
        #[serde(default)]
        subpath: Option<usize>,
        #[serde(default)]
        prev_anchors: Option<Vec<PathAnchorSpec>>,
        #[serde(default)]
        prev_subpath_starts: Option<Vec<usize>>,
        #[serde(default)]
        prev_subpath_open: Option<Vec<bool>>,
    },
    /// Editor-ops — whole gradient-feather struct (`None` clears the
    /// effect). The inverse carries the prior `Option<spec>` so undo
    /// round-trips bytewise.
    GradientFeather(Option<GradientFeatherSpec>),
    /// Engine ADR 1008 — a target's whole effect stack. `prev` is the
    /// apply layer's snapshot of the target's effect state (JSON); an
    /// inverse carries it so undo restores exactly. Wire callers leave
    /// it `None`.
    EffectStack {
        entries: Vec<EffectEntrySpec>,
        #[serde(default)]
        prev: Option<String>,
    },
    /// Engine ADR 1048 — a frame's gradient mesh or freeform gradient
    /// (`PropertyPath::FrameFillMesh`); `None` clears it.
    FillMesh(Option<MeshFillSpec>),
    /// Engine ADR 1043 — an item's whole appearance. `prev` is the apply
    /// layer's snapshot of the stored layers (JSON); an inverse carries it
    /// so undo restores exactly. Wire callers leave it `None`.
    Appearance {
        layers: Vec<crate::appearance_wire::PaintLayerSpec>,
        #[serde(default)]
        prev: Option<String>,
    },
    /// Engine ADR 1043 — one layer of an item's appearance, at `index`
    /// (one past the last appends).
    AppearanceLayer {
        index: u32,
        layer: crate::appearance_wire::PaintLayerSpec,
    },
    /// W0.2 — whole paragraph rule struct (`RuleAbove` / `RuleBelow`).
    /// `None` clears the rule back to the all-`None` default. The
    /// inverse carries the prior `Option<spec>` so undo round-trips
    /// bytewise. Same whole-struct precedent as `GradientFeather`.
    ParagraphRule(Option<ParagraphRuleSpec>),
    /// W0.2 — whole `<TabList>` replacement. The empty vec clears all
    /// stops. The inverse carries the prior stop list so undo
    /// round-trips bytewise.
    TabStops(Vec<TabStopSpec>),
    /// W1.1 — a list of pt lengths. Serialises as
    /// `{ type: "lengths", value: [...] }`. The `FrameStrokeDashArray`
    /// path carries the per-frame `StrokeDashAndGap` override here: the
    /// alternating on/off dash lengths in pt. The empty vec clears the
    /// per-frame override (the stroke falls back to its
    /// `StrokeStyleDef` pattern / built-in name). The whole-list,
    /// `Value`-has-no-per-element-edit-form precedent of `TabStops`;
    /// additive new variant (rides the current protocol, no bump — the
    /// W0.2 `TabStops` / `ParagraphRule` precedent).
    Lengths(Vec<f32>),
    /// ADR 132 — a typed plain number (percent, degrees, a count). Carries
    /// what `Length` carried for non-length paths without claiming a unit;
    /// the apply layer takes it wherever it takes `Length`
    /// ([`Value::normalized`]). Additive: every `Length` payload keeps
    /// applying.
    Number(f64),
    /// ADR 132 — an enum member in its IDML spelling. Normalises to `Text`
    /// for the apply layer; the schema layer (`paged-introspect`) checks
    /// membership before it gets there.
    Enum(
        #[serde(deserialize_with = "null_as_empty")]
        #[cfg_attr(feature = "schema", schemars(with = "Option<String>"))]
        String,
    ),
    /// ADR 132 — a reference to another document object by self id (a
    /// style, a layer, a master). Normalises to `Text`.
    Ref(
        #[serde(deserialize_with = "null_as_empty")]
        #[cfg_attr(feature = "schema", schemars(with = "Option<String>"))]
        String,
    ),
    /// ADR 132 — a whole gradient-stop list, the value of the
    /// `gradient.stops` virtual path (`EditGradient` underneath).
    GradientStops(Vec<GradientStopSpec>),
    /// v71 — a swatch's colour as ONE value, the `swatch.color` virtual
    /// path: space and components together (a space change cannot leave a
    /// half-written colour behind), with the colour model and tint kept
    /// unless given.
    SwatchColor(SwatchColorSpec),
    /// Engine ADR 1037 — an image frame's whole filter stack, the value of
    /// `frame.imageAdjustments`. Serialises as `{ type:
    /// "imageAdjustments", value: [{ op: "exposure", ev: 0.5 }, …] }`. The
    /// inverse carries the prior stack, so undo restores it exactly.
    /// Additive new variant (the `TabStops` / `Lengths` precedent).
    ImageAdjustments(Vec<paged_model::RasterOp>),
    /// Engine ADR 1027 — a frame's medium, the value of `frame.media`:
    /// `{ type: "media", value: { kind, source, play, … } }`, or `value:
    /// null` for none. The inverse carries the medium it replaced, so undo
    /// restores it exactly. Additive new variant.
    Media(Option<paged_model::MediaItem>),
}

/// v71 polish — a `text` / `enum` / `ref` payload of `null` is the empty
/// string, the engine's "no override": a nullable row clears with `null`
/// (what its schema says) as well as with `""`. A required row still
/// refuses the empty string at the schema check.
fn null_as_empty<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(d)?.unwrap_or_default())
}

/// v71 — the value of the `swatch.color` virtual path.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SwatchColorSpec {
    /// `CMYK` | `RGB` | `LAB`.
    pub space: String,
    /// The components in `space` (4 for CMYK, 3 for RGB and LAB).
    pub value: Vec<f32>,
    /// `Process` | `Spot` | …; absent keeps the swatch's model.
    #[serde(default)]
    pub model: Option<String>,
    /// Percent; absent keeps the swatch's tint.
    #[serde(default)]
    pub tint: Option<f32>,
}

impl SwatchColorSpec {
    /// `Err` when the component count does not fit the space.
    pub fn check(&self) -> Result<(), String> {
        let want = match self.space.as_str() {
            "CMYK" => 4,
            "RGB" | "LAB" => 3,
            other => return Err(format!("{other:?} is not a colour space: CMYK | RGB | LAB")),
        };
        if self.value.len() != want {
            return Err(format!(
                "{} takes {want} components, got {}",
                self.space,
                self.value.len()
            ));
        }
        Ok(())
    }
}

impl Value {
    /// The form the apply arms match on: the ADR 132 typed forms fold into
    /// the variants that predate them (`Number` → `Length`, `Enum`/`Ref` →
    /// `Text`), everything else is returned as is. Borrowed when nothing
    /// changes, so the hot path does not clone.
    #[must_use]
    pub fn normalized(&self) -> std::borrow::Cow<'_, Value> {
        use std::borrow::Cow;
        match self {
            Value::Number(n) => Cow::Owned(Value::Length(Some(*n as f32))),
            Value::Enum(s) | Value::Ref(s) => Cow::Owned(Value::Text(s.clone())),
            other => Cow::Borrowed(other),
        }
    }
}
