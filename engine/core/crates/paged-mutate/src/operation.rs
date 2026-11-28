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

//! `Operation` — the single typed primitive every committed mutation
//! flows through. The five variants match the scripting-layer briefing
//! (the original scripting-layer design, not published): `SetProperty`, `InsertNode`,
//! `RemoveNode`, `MoveNode`, `Batch`. Extensions require deliberation.
//!
//! Every Operation is `Serialize`/`Deserialize` so the same value can
//! cross the WASM/JS boundary, persist into an operation log, or
//! travel over a wire for future collaboration without changing shape.
//!
//! Note on `Value`: this is the *wire-format payload of a `SetProperty`
//! Op*, not the scene-graph `Value<T>` literal-or-binding scaffold in
//! [`paged_scene::Value`]. The two compose — a SetProperty whose value
//! is a `Computed { ... }` binding will encode that intent here and
//! the scene-graph property cell will lift it into its `Value<T>`
//! variant at apply time. For Stage 1 only literal values exist.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// Serde helper for `Option<Option<T>>` "tri-state" fields: a present
/// field (including `null`) deserialises to `Some(inner)`; an absent
/// field deserialises to `None`. Plain `#[serde(default)]` collapses a
/// `null` into the outer `None`, which would lose the "set to None"
/// signal `EditSection` relies on. Used with `default` so an omitted
/// key still yields the outer `None`.
mod double_option {
    use serde::{Deserialize, Deserializer};

    pub fn deserialize<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        T: Deserialize<'de>,
        D: Deserializer<'de>,
    {
        // The field is present (serde only calls this when the key
        // exists), so wrap the inner `Option<T>` in `Some`.
        Deserialize::deserialize(deserializer).map(Some)
    }
}

/// Stable identifier for a scene-graph node. The string payload is the
/// IDML `Self` attribute (e.g. `"TextFrame/u14"`) — stable for the
/// lifetime of the document. Operations reference nodes by ID, never
/// by path or index, so an Op generated on one client applies
/// meaningfully on another even after the tree has shuffled.
///
/// Variants today cover the page-item kinds the inspector mutates plus
/// the structural containers an `InsertNode`/`MoveNode` Op can target
/// as a parent.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind", content = "id")]
pub enum NodeId {
    // Page items.
    TextFrame(String),
    Rectangle(String),
    Oval(String),
    Polygon(String),
    GraphicLine(String),
    Group(String),
    /// Engine ADR 1039 — a symbol instance (`Spread::instances`).
    Instance(String),
    // Structural parents — addressable so InsertNode / MoveNode can
    // name where a node lands.
    Spread(String),
    Page(String),
    /// S-03 — a `<Story>` addressed by its IDML `Self`. The only
    /// structural parent an `InsertNode { node: NodeSpec::Table }`
    /// targets: a table lives INSIDE a story (it hangs off
    /// `Paragraph::table`), not on a spread. Unlike the page-item
    /// kinds, a story is never itself inserted/removed by these ops —
    /// it is purely the create-target container for `NodeSpec::Table`.
    Story(String),
    /// Track M — `<Layer>` defined in the `designmap.xml`. The
    /// associated `String` is the layer's IDML `Self` id.
    Layer(String),
    /// SDK Phase 3 — a half-open `[start, end)` character range inside
    /// a Story. The address Character / Paragraph `PropertyPath`s
    /// operate against: a `SetProperty { node: StoryRange, path:
    /// CharacterFontSize, value: Length(Some(12.0)) }` writes 12pt
    /// to every `CharacterRun` covered by the range, splitting runs
    /// at the boundaries when needed. Offsets are character indices
    /// in the story (IDML's native convention — matches the
    /// `<CharacterStyleRange>` / `<ParagraphStyleRange>` serialization).
    /// Paragraph paths round the addressed range to paragraph
    /// boundaries (paragraphs are atomic in IDML) before applying.
    StoryRange {
        story_id: String,
        start: u32,
        end: u32,
        /// Engine ADR 1098 — the cell qualifier. `None` (absent on the
        /// wire) ⇒ `[start, end)` is a range of the story's BODY; `Some` ⇒
        /// a cell-local range of the named table cell's own paragraphs,
        /// as `ApplyStyle.cell` and `InsertText.cell` address it. A cell's
        /// text takes direct character and paragraph properties through it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cell: Option<CellAddr>,
        /// Engine ADR 1098, amendment — the paragraph a CARET names.
        /// `Some(i)` with `start == end` makes a paragraph path write
        /// exactly paragraph `i` of the stream (the body, or `cell`'s own),
        /// as `ApplyStyle.paragraph` (v65) does: consecutive empty
        /// paragraphs share one contiguous offset, and a table's own
        /// paragraph has none. Ignored on a range and by character paths.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        paragraph: Option<u32>,
    },
    /// W3.A1 — a `<Table>` nested inside a story paragraph. Tables are
    /// NOT in the story's character/run space (they hang off
    /// `Paragraph::table`), so they're addressed by `(story_id,
    /// table_id)` rather than a story offset. `table_id` is the table's
    /// IDML `Self`. The `Table*` `PropertyPath`s (e.g.
    /// `AppliedTableStyle`) and the table-structure Operations
    /// (`SetRowHeight`, `InsertTableRow`, …) target this variant.
    Table {
        story_id: String,
        table_id: String,
    },
    /// W3.A1 — one cell of a table, addressed by its zero-indexed
    /// `(row, col)` (IDML serialises cell `Name="col:row"`; we expose
    /// the row-major `(row, col)` order designers think in). Cell-scoped
    /// scalar `PropertyPath`s (`CellFillColor`, `CellInsets*`,
    /// `CellVerticalJustification`, `AppliedCellStyle`) write here — the
    /// index rides the NodeId so the fieldless `PropertyPath` enum stays
    /// payload-free.
    TableCell {
        story_id: String,
        table_id: String,
        row: u32,
        col: u32,
    },
    /// ADR 132 — the document itself (its `<DocumentPreference>`). The
    /// string is unused and empty; it keeps the `{ kind, id }` shape.
    Document(String),
    /// ADR 132 — a `<TextVariable>` by its self id.
    TextVariable(String),
}

impl NodeId {
    /// Returns the IDML `Self` string identifying the **container**
    /// of this node — the story id for `StoryRange`, the page-item
    /// or layer self_id otherwise. Range bounds are carried as
    /// metadata on the variant itself; callers needing them should
    /// match on the variant.
    pub fn self_id(&self) -> &str {
        match self {
            NodeId::TextFrame(s)
            | NodeId::Rectangle(s)
            | NodeId::Oval(s)
            | NodeId::Polygon(s)
            | NodeId::GraphicLine(s)
            | NodeId::Group(s)
            | NodeId::Instance(s)
            | NodeId::Spread(s)
            | NodeId::Page(s)
            | NodeId::Story(s)
            | NodeId::Layer(s)
            | NodeId::Document(s)
            | NodeId::TextVariable(s) => s,
            NodeId::StoryRange { story_id, .. } => story_id,
            // The story is the container that owns the table; table /
            // cell ids are carried as metadata on the variant.
            NodeId::Table { story_id, .. } | NodeId::TableCell { story_id, .. } => story_id,
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            NodeId::TextFrame(_) => "TextFrame",
            NodeId::Rectangle(_) => "Rectangle",
            NodeId::Oval(_) => "Oval",
            NodeId::Polygon(_) => "Polygon",
            NodeId::GraphicLine(_) => "GraphicLine",
            NodeId::Group(_) => "Group",
            NodeId::Instance(_) => "Instance",
            NodeId::Spread(_) => "Spread",
            NodeId::Page(_) => "Page",
            NodeId::Story(_) => "Story",
            NodeId::Layer(_) => "Layer",
            NodeId::Document(_) => "Document",
            NodeId::TextVariable(_) => "TextVariable",
            NodeId::StoryRange { .. } => "StoryRange",
            NodeId::Table { .. } => "Table",
            NodeId::TableCell { .. } => "TableCell",
        }
    }
}

/// Typed property path for `SetProperty` Ops. A closed enum (rather
/// than free-form `Vec<String>`) preserves Rust's exhaustiveness
/// guarantee inside `apply`/`invert`, and the `serde` rename lets the
/// wire format read like the dotted path the briefing illustrates
/// (`"fill.color"`) — so JS callers don't need to learn the Rust
/// enum shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
// Some variants are documented and some are not, which schemars reorders.
#[cfg_attr(
    feature = "schema",
    schemars(transform = crate::schema::declaration_order::<PropertyPath>)
)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum PropertyPath {
    /// Frame geometric bounds: `[top, left, bottom, right]`.
    FrameBounds,
    /// Frame fill-colour reference (a swatch self_id, e.g.
    /// `"Color/Red"`). `None` ⇒ no fill.
    FrameFillColor,
    /// Frame stroke-colour reference (analogous to fill).
    FrameStrokeColor,
    /// Frame stroke weight in points. `None` ⇒ inherit document default
    /// (typically 1pt). Setting to a non-None value pins the per-frame
    /// override.
    FrameStrokeWeight,
    /// Frame opacity percent (0..=100). `None` ⇒ inherit document
    /// default (100% fully opaque). Stored as a plain `f32` in
    /// `Length`-tagged `Value` since IDML carries the value in `%`
    /// units already.
    FrameOpacity,
    /// Phase D — frame `ItemTransform` (2D affine `[a, b, c, d, tx, ty]`).
    /// The IDML wire shape is the same matrix; the renderer applies it
    /// to the frame's content-box coordinates. Phase D's rotate, scale,
    /// and rotated-frame translate gestures all commit through this
    /// path.
    FrameTransform,
    /// Phase F — Rectangle's inner image transform (the `ItemTransform`
    /// on the nested `<Image>` element). Maps the image's pixel-grid
    /// origin into the frame's inner coordinate system. The
    /// content-grabber gesture edits this matrix to translate / scale
    /// the placed image inside an unchanged frame.
    ImageContentTransform,
    /// Phase H — one Bezier control point on a `Polygon`'s
    /// `PathPointArray`. Addressed via `PathPointAddress { index,
    /// role }` carried in the `Value::PathPoint` payload. The role
    /// picks between the anchor and its two direction handles.
    FramePathPoint,
    /// Track J — insert a new `PathAnchor` into a `Polygon`'s
    /// `PathPointArray` at the given flat index. Value carries the
    /// anchor to insert; apply also updates `subpath_starts` so
    /// any entry at or past the insert index shifts +1. Inverse is
    /// `PathPointRemove` at the same index.
    PathPointInsert,
    /// Track J — remove the `PathAnchor` at the given flat index
    /// from a `Polygon`'s `PathPointArray`. Apply captures the
    /// removed anchor into the returned `PathPointInsert` inverse
    /// and updates `subpath_starts` so any entry past the remove
    /// index shifts -1.
    PathPointRemove,
    /// Track J — toggle a `PathAnchor` between corner (handles
    /// equal to anchor) and smooth (handles derived from the
    /// neighbouring segments' tangents, 1/3-distance heuristic).
    /// Inverse restores the previous `left` + `right` exactly so
    /// repeated toggles round-trip bytewise.
    PathPointCurveType,
    /// Track M — `<Layer Visible="true|false">` toggle. Applies to
    /// `NodeId::Layer(self_id)`; value is `Value::Bool`. The
    /// renderer's layer-visibility helper already honours
    /// `DesignMap.layers[i].visible` so the next rebuild paints
    /// items on a now-hidden layer through.
    LayerVisible,
    /// Track M — `<Layer Locked="...">` toggle. The renderer
    /// ignores this but the canvas's hit-tester gates selection
    /// on it (a locked layer's items become un-clickable).
    LayerLocked,
    /// Track M — `<Layer Printable="...">` toggle. Non-printable
    /// layers are skipped during rendering.
    LayerPrintable,
    /// Track M — `<Layer Name="...">` rename. Value is `Value::Text`.
    LayerName,
    /// SDK Phase 3 — character font size, in points, addressed against
    /// a `NodeId::StoryRange`. Value is `Value::Length(Some(_))`. The
    /// apply layer walks every `CharacterRun` covered by the range,
    /// splits runs at the boundaries where needed, and writes the
    /// new `point_size` per run. Inverse is a `Batch` of per-run
    /// restorations.
    CharacterFontSize,
    /// SDK Phase 3 — character leading (line-spacing) in points.
    /// `Value::Length(Some(_))` carries a positive number;
    /// `Value::Length(None)` represents "Auto" (IDML's leading-from-
    /// applied-style fallback). Addressed against `NodeId::StoryRange`.
    CharacterLeading,
    /// SDK Phase 3 — character tracking (letter-spacing) in 1/1000 em.
    /// Value is `Value::Length`. Addressed against `NodeId::StoryRange`.
    CharacterTracking,
    /// SDK Phase 3 — character fill colour. Value is
    /// `Value::ColorRef(Some(swatch_id))` or `Value::ColorRef(None)`
    /// for "no fill". Addressed against `NodeId::StoryRange`.
    CharacterFillColor,
    /// SDK Phase 3 — paragraph space-before in points. Value is
    /// `Value::Length`. Addressed against `NodeId::StoryRange`;
    /// the apply layer rounds the range to paragraph boundaries
    /// (paragraphs are atomic — you can't half-apply space-before).
    ParagraphSpaceBefore,
    /// SDK Phase 3 — paragraph space-after in points. Same shape
    /// as SpaceBefore.
    ParagraphSpaceAfter,
    /// SDK Phase 3 — first-line indent in points. Same shape.
    ParagraphFirstLineIndent,
    /// SDK Phase 3 — applied paragraph style ref. Value is
    /// `Value::Text(String)` carrying the style's `self_id`
    /// (e.g. `"ParagraphStyle/$ID/Heading 1"`). Addressed against
    /// `NodeId::StoryRange`; the apply layer rounds the range to
    /// whole paragraphs (paragraphs are atomic) and sets each
    /// paragraph's `paragraph_style` reference. This is the
    /// `apply-an-entity` write per D3 of
    /// `docs/paged/panel-catalog-and-sdk-extension.md` — same
    /// binding kind as a scalar SetProperty, just a string-ref
    /// value.
    AppliedParagraphStyle,
    /// SDK Phase 3 — applied character style ref. Same shape as
    /// `AppliedParagraphStyle` but per-`CharacterRun` (with
    /// run-splitting for partial ranges).
    AppliedCharacterStyle,
    /// SDK Phase 5 (D3 completion) — applied object style ref. Value
    /// is `Value::Text(String)` carrying the style's `self_id`
    /// (e.g. `"ObjectStyle/$ID/Logo"`). Addressed against a page-item
    /// `NodeId` (TextFrame / Rectangle / Oval / Polygon / GraphicLine
    /// / Group). The page item's `applied_object_style` reference is
    /// rewritten; the renderer's style-cascade re-resolves on next
    /// rebuild. Inverse restores the previous reference.
    AppliedObjectStyle,
    /// C-35 (protocol v62) — the layer a page item belongs to. Value is
    /// `Value::Text(String)` carrying a `<Layer>` self_id from
    /// designmap.xml; the empty string clears the reference, putting
    /// the item on the document's default layer. Addressed against a
    /// LEAF page item (TextFrame / Rectangle / Oval / Polygon /
    /// GraphicLine) — a `<Group>` carries no `ItemLayer` in IDML, its
    /// members each carry their own, so `NodeId::Group` is refused
    /// rather than silently ignored.
    ///
    /// This is the missing half of the layer model. `LayerInsert` /
    /// `LayerSetVisible` / `LayerSetLocked` / `LayerMove` have always
    /// managed the layer LIST; nothing could change which layer an item
    /// was on, so items could only be born onto one by a fixture. The
    /// renderer already sorts `frames_in_order` by `ItemLayer` before
    /// painting and the hit-tester already gates on layer lock, so both
    /// honour a change here with no further work — which is precisely
    /// why the invalidation is `structural`: this rewrites PAINT ORDER
    /// across the whole spread, not one frame's appearance.
    ItemLayer,
    /// The cell style applied to a cell (`NodeId::TableCell`).
    AppliedCellStyle,
    /// The table style applied to a table (`NodeId::Table`).
    AppliedTableStyle,
    /// SDK Phase 5 (v1 sweep) — whole-path replacement on any path-
    /// bearing page item. Value is `Value::FramePath { anchors,
    /// subpath_starts }`. The apply layer swaps the frame's anchor
    /// list wholesale; the inverse captures the prior anchors +
    /// subpath_starts so undo round-trips bytewise. Used by
    /// Pathfinder's Subtract / Exclude where the result is a fresh
    /// polygon set rather than a partial edit.
    FramePath,
    /// SDK Phase 5 (v1 sweep) — `Nonprinting="true|false"` toggle on
    /// any page-item kind. `Value::Bool`. The renderer keeps the
    /// item visible on canvas but excludes it from print/export.
    FrameNonprinting,
    /// SDK Phase 5 (v1 sweep) — frame `FillTint` percent (0..=100).
    /// `Value::Length(Some(_))` carries the tint percentage;
    /// `Value::Length(None)` represents "no tint override" — the
    /// renderer uses the swatch at full strength. Tints scale the
    /// resolved colour toward paper white at composition time.
    /// Carried on every page-item kind with a `fill_tint` field
    /// (TextFrame / Rectangle / Polygon / Oval — C-20 added the last
    /// two; `GraphicLine` carries no fill, hence no tint).
    FrameFillTint,
    /// Editor-ops (Gradient Swatch tool) — the gradient axis on a
    /// frame whose fill references a `Gradient/<id>` swatch. Angle in
    /// degrees (renderer convention: 0° = left→right, 90° =
    /// top→bottom); length in pt (`None` = renderer default — the
    /// bbox-derived axis). `Value::Length`. Carried on every
    /// path-bearing page-item kind; no-ops visually while the fill is
    /// a solid swatch.
    FrameGradientFillAngle,
    FrameGradientFillLength,
    /// Editor-ops — the stroke-gradient analogues.
    FrameGradientStrokeAngle,
    FrameGradientStrokeLength,
    /// Editor-ops (Scissors) — open/split the path at an anchor.
    /// `Value::PathOpenAt`; any path-bearing kind. See the Value
    /// variant for the cut semantics + the snapshot inverse.
    PathOpenAt,
    /// B-05 kernel op — replace the path with its stroke-expansion
    /// outline (`Value::OutlineStroke`). Geometry-only: paint
    /// transfer (fill := old stroke, stroke := none) is the
    /// CALLER's batch, keeping the op kind-generic.
    OutlineStroke,
    /// B-08 kernel op — replace an open path with a VARIABLE-width
    /// stroke outline (`Value::OutlineStrokeVariable`), tapering across
    /// per-anchor width stops (the pressure profile the editor's Pen
    /// captures). Same geometry-only / caller-batch-paint convention as
    /// `OutlineStroke`.
    OutlineStrokeVariable,
    /// B-05 kernel op — replace a single closed contour with its
    /// inset/outset (`Value::OffsetPath`).
    OffsetPath,
    /// B-05 kernel op — re-express the path within a max-deviation
    /// tolerance with fewer anchors (`Value::SimplifyPath`).
    SimplifyPath,
    /// Wave B — close an OPEN subpath of a path-bearing page item
    /// (the inverse gesture of `PathOpenAt`'s scissors cut).
    /// `Value::ClosePath`; any path-bearing kind. When the subpath's
    /// endpoints are coincident (the shape a scissors cut leaves) the
    /// duplicated endpoint pair merges back into one anchor; otherwise
    /// the contour just stops being open (the renderer draws the
    /// implicit straight closing edge). Snapshot inverse like
    /// `PathOpenAt`.
    ClosePath,
    /// Editor-ops — whole gradient-feather replacement on an
    /// effect-bearing page item (`Value::GradientFeather`). One path
    /// for the whole struct — kind + axis + the stop LIST edit
    /// together, and per-field shapes can't carry a list.
    FrameGradientFeather,
    /// Engine ADR 1008 — the object target's ordered effect stack
    /// (`Value::EffectStack`), whole-list replacement: add, remove,
    /// reorder, enable and the stack-only effects' parameters are one
    /// write each. The InDesign effects' parameters stay on their own
    /// per-field paths. Reads the canonical stack (the effects that are
    /// on, in InDesign's order) for an item that stores none. The inverse
    /// carries a snapshot (`prev`), so undo restores the model exactly.
    /// Text frames, rectangles, ovals and polygons. Paint-only.
    FrameEffectStack,
    /// ADR 1008 — the fill target's stack (InDesign effects only).
    FrameFillEffectStack,
    /// ADR 1008 — the stroke target's stack (InDesign effects only).
    FrameStrokeEffectStack,
    /// ADR 1008 — the content target's stack (InDesign effects only).
    FrameContentEffectStack,
    /// Engine ADR 1043 — the item's appearance (`Value::Appearance`):
    /// its extra fills and strokes, bottom to top, with the `frameFill` /
    /// `frameStroke` placeholders putting them in order with its own fill
    /// and stroke. Whole-list replacement: add, remove, reorder and any
    /// layer field are one write each. The empty list is the item as it
    /// always was. The inverse carries a snapshot (`prev`), so undo
    /// restores the model exactly. Text frames, rectangles, ovals and
    /// polygons. Paint-only.
    FrameAppearance,
    /// ADR 1043 — one layer of the appearance, by index
    /// (`Value::AppearanceLayer`): the per-layer edit (a colour, an
    /// opacity, a blend mode, a stroke weight, its effects). An index one
    /// past the last layer appends. Undoes through `FrameAppearance`.
    FrameAppearanceLayer,
    /// Editor-ops (Page tool) — a page's `GeometricBounds`
    /// `[top, left, bottom, right]` in the page's INNER coordinate
    /// system (`Value::Bounds`). Only `NodeId::Page` carries it.
    /// Items keep their coordinates (InDesign's layout-adjust off);
    /// `spread_origin` re-derives on rebuild.
    PageBounds,
    /// Engine ADR 1011 — a page's place on the canvas (its artboard
    /// position): `Value::Lengths([x, y])`, the page's top-left in
    /// document points; the empty list returns the page to its default
    /// slot (`paged_model::canvas_layout`). Only `NodeId::Page` carries
    /// it. Content keeps its page coordinates, so it moves with the page.
    PageCanvasOrigin,
    /// SDK Phase 5 (v1 sweep) — drop-shadow per-field editors.
    /// All five operate on the frame's `drop_shadow:
    /// Option<DropShadowSetting>`. Writing to any of them
    /// materialises a default DropShadowSetting if the prior
    /// was `None`, then sets the named field. Use
    /// `FrameDropShadow` (the boolean toggle, defined below) to
    /// fully clear the shadow.
    ///
    /// `FrameDropShadowMode` carries the IDML mode string
    /// ("Drop" / "Inner" / etc); the renderer only branches on
    /// "Drop" today, others fall back to it.
    FrameDropShadowMode,
    /// X offset in pt. Positive = right.
    FrameDropShadowXOffset,
    /// Y offset in pt. Positive = down.
    FrameDropShadowYOffset,
    /// Blur radius in pt.
    FrameDropShadowSize,
    /// Opacity percent (0..=100).
    FrameDropShadowOpacity,
    /// Shadow tint colour ref. `Value::ColorRef`.
    FrameDropShadowColor,
    /// SDK Phase 5 (v1 sweep) — drop-shadow enabled toggle. Wire
    /// value is `Value::Bool`. Setting `true` materialises a
    /// default `DropShadowSetting` (mode="Drop", small offset, low
    /// opacity) on the frame; setting `false` clears it. The
    /// renderer's transparency pipeline reads `drop_shadow` on the
    /// next rebuild.
    ///
    /// v1 collapses: the toggle is one bit, but
    /// `DropShadowSetting` carries six fields. Round-trip of an
    /// existing customised shadow through false→true loses the
    /// original mode/offsets/etc. — undo restores defaults rather
    /// than the prior state. A typed wire shape per-field
    /// (DropShadowOffset / DropShadowColor / DropShadowOpacity)
    /// lands when the Effects panel grows to expose them.
    FrameDropShadow,
    /// SDK Phase 5 (v1 sweep) — `<FrameFittingOption>` crops on a
    /// Rectangle hosting a placed image. Wire value is
    /// `Value::Bounds([top, left, bottom, right])` in pt — IDML's
    /// signed-from-frame-edge convention; negative numbers grow the
    /// image outside the frame (typical of FillProportionally fits).
    /// Only `NodeId::Rectangle` carries the field; other kinds
    /// raise `UnsupportedProperty`. The apply layer treats the
    /// Bounds as four separate crops, materialising a FrameFitting
    /// when the prior was `None`.
    FrameFittingCrops,
    /// SDK Phase 5 (v1 sweep) — `<FrameFittingOption
    /// FittingOnEmptyFrame="…">` enum. Wire value is `Value::Text`
    /// carrying the IDML attribute string (`"None"`,
    /// `"Proportionally"`, `"FillProportionally"`, `"FitContent"`,
    /// `"FitContentToFrame"`, `"ContentAwareFit"`). An inner image
    /// transform or crops drive placement when present; a frame with
    /// neither is placed by this fit (`paged_model::fitting`: a uniform
    /// cover for `FillProportionally`, never a stretch). Setting it does
    /// not bake a transform — `paged place --fit` does, as InDesign
    /// does on place. Empty string clears the override.
    FrameFittingType,
    /// SDK Phase 5 (v1 sweep) — `<TextWrapPreference Mode="…">` enum.
    /// Wire value is `Value::Text` carrying the IDML attribute string
    /// (`"None"`, `"BoundingBoxTextWrap"`, `"Contour"`,
    /// `"JumpObjectTextWrap"`, `"NextColumnTextWrap"`). The apply arm
    /// reads the current `Option<TextWrap>`, replaces the `mode`
    /// (preserving `offsets`), and writes back; if the prior was
    /// `None` it creates a TextWrap with default `[0,0,0,0]` offsets.
    /// Empty string clears the override (`text_wrap = None`).
    FrameTextWrapMode,
    /// SDK Phase 5 (v1 sweep) — `<TextWrapPreference TextWrapOffset="…">`.
    /// Wire value is `Value::Bounds([top, left, bottom, right])` in
    /// pt. Same Option<TextWrap> handling as `FrameTextWrapMode` —
    /// preserves `mode` when set on a prior-None state by defaulting
    /// to `TextWrapMode::None`.
    FrameTextWrapOffsets,
    /// W2.5 — `<ContourOption ContourType="…">` for `ContourTextWrap`.
    /// Wire value is `Value::Text` carrying the IDML attribute string
    /// (`"SameAsClipping"`, `"GraphicFrame"`, `"DetectEdges"`,
    /// `"AlphaChannel"`, `"PhotoshopPath"`); empty string clears the
    /// contour source (`contour_type = None`). Same `Option<TextWrap>`
    /// materialise-on-None handling as `FrameTextWrapMode` (preserves
    /// `mode`/`offsets`/`invert`). Carried on every page-item kind with
    /// a `text_wrap` field. Other-frame reflow → structural rebuild.
    FrameTextWrapContourType,
    /// W2.5 — `<ContourOption IncludeInsideEdges="…">`. `Value::Bool`.
    /// `true` lets text flow into a contour's interior holes. Same
    /// `Option<TextWrap>` handling as `FrameTextWrapContourType`.
    /// `None`→default undo note like `CharacterUnderline` (the field is
    /// `Option<bool>`; undo of a write whose prior was `None` restores
    /// `Some(false)`).
    FrameTextWrapContourIncludeInside,
    /// SDK Phase 5 (v1 sweep) — paragraph alignment / justification.
    /// Wire value is `Value::Text` carrying the IDML attribute string
    /// (`"LeftAlign"`, `"CenterAlign"`, `"RightAlign"`,
    /// `"LeftJustified"`, `"CenterJustified"`, `"RightJustified"`,
    /// `"FullyJustified"`, `"ToBindingSide"`, `"AwayFromBindingSide"`)
    /// — the same shape `Justification::as_idml()` round-trips
    /// through. Addressed against a `NodeId::StoryRange`; the apply
    /// arm rounds the range to whole paragraphs (paragraphs are
    /// atomic in IDML). Unknown strings raise `InvalidValue`.
    ParagraphJustification,
    /// styles.next-style (W1.22) — a paragraph style's `NextStyle`
    /// reference. Wire value is `Value::Text(String)` carrying the
    /// next style's `self_id` (empty string clears the chain).
    /// STYLE-DEFINITION path only: addressed via `SetStyleProperty`
    /// against `StyleCollection::Paragraph`, NOT against a story-range
    /// node (NextStyle lives on the `<ParagraphStyle>` definition, not
    /// on a paragraph instance). The editor reads this off
    /// `ParagraphStyleSummary.next_style` and applies the chain at
    /// typing time (Enter at paragraph end). The renderer never acts
    /// on it. Additive — no consumer breakage, no bump on its own.
    ParagraphStyleNextStyle,
    /// Engine ADR 1054 — a paragraph style's PDF export tag
    /// (`StyleExportTagMap ExportType="PDF"`): the standard structure type
    /// a tagged PDF role-maps the style to (`H`, `H1`-`H6`, anything else
    /// is `P`). `Value::Text`; the empty string clears it.
    /// STYLE-DEFINITION path only (`SetStyleProperty` against
    /// `StyleCollection::Paragraph`). Additive, no bump on its own.
    ParagraphStylePdfExportTag,
    /// W1.22 (engine gap 22) — a paragraph's `AppliedNumberingList`
    /// reference. Wire value is `Value::Text(String)` carrying the
    /// `NumberingList/<id>` self id (empty string clears it).
    /// Addressed against a `NodeId::StoryRange`; the apply arm rounds
    /// the range to whole paragraphs (atomic) and rewrites each
    /// paragraph's `applied_numbering_list`. The renderer resolves it
    /// to find the list's cross-story continuity flag. Additive.
    ParagraphAppliedNumberingList,
    /// SDK Phase 5 (v1 sweep) — frame stroke end-cap. Wire value is
    /// `Value::Text` carrying the IDML enum string
    /// (`"ButtEndCap"`, `"RoundEndCap"`, `"ProjectingEndCap"`).
    /// Addressed against Rectangle, Polygon, GraphicLine and Oval (the
    /// last three since C-62 — a pen path is a Polygon); TextFrame has
    /// no cap. The renderer uses the field on next paint. Empty
    /// string clears the override.
    FrameStrokeEndCap,
    /// SDK Phase 5 (v1 sweep) — `<TextFramePreference InsetSpacing="…">`
    /// in pt as a `Value::Bounds([top, left, bottom, right])`. Only
    /// `NodeId::TextFrame` carries inset spacing (the field doesn't
    /// exist on other page-item kinds — IDML's text-frame options are
    /// genuinely text-frame-specific). `None` on the parse side means
    /// "inherit from the document default"; the apply arm always
    /// records the inverse with the prior `Option<[f32; 4]>` so undo
    /// round-trips bytewise. The renderer's text composer already
    /// honours `inset_spacing` on the next rebuild.
    FrameInsetSpacing,
    /// SDK Phase 5 (D3 completion) — applied conditions on a
    /// `NodeId::StoryRange`. Value is `Value::Text(String)` carrying
    /// a space-separated list of `<Condition>` `self_id`s — IDML's
    /// native `AppliedConditions` serialisation. The apply layer
    /// walks every `CharacterRun` covered by the range (splitting
    /// at boundaries like `AppliedCharacterStyle` does), sets each
    /// run's `applied_conditions`, and emits a per-run Batch inverse.
    /// Set semantics (de-duplication, add/remove of an individual
    /// id) are the caller's responsibility for v1; the value is
    /// written verbatim.
    AppliedConditions,
    /// W0.1 — character font family (`AppliedFont`). Value is
    /// `Value::Text`; the empty string clears the per-run override
    /// (`None` ⇒ inherit from the applied character / paragraph
    /// style cascade). Addressed against a `NodeId::StoryRange`;
    /// runs split at the range boundaries. Reflow-affecting (a new
    /// font remeasures every glyph), so the InvalidationHint targets
    /// the host text frame's reflow.
    CharacterFontFamily,
    /// W0.1 — character font style (`FontStyle`, e.g. `"Bold"`,
    /// `"Italic"`). `Value::Text`; empty clears the override.
    /// Reflow-affecting. Addressed against a `NodeId::StoryRange`.
    CharacterFontStyle,
    /// W0.1 — kerning method (`KerningMethod`). `Value::Text`
    /// carrying the IDML enum string (`"Metrics"`, `"Optical"`,
    /// `"None"`); empty clears the override. Reflow-affecting
    /// (kerning changes advances). Addressed against a
    /// `NodeId::StoryRange`. The value is stored verbatim — the
    /// toggle-group primitive ensures the UI never emits an
    /// unknown string.
    CharacterKerningMethod,
    /// W0.1 — capitalization (`Capitalization`). `Value::Text`
    /// carrying the IDML enum string (`"Normal"`, `"SmallCaps"`,
    /// `"AllCaps"`, `"CapToSmallCap"`); empty clears the override.
    /// Reflow-affecting (`AllCaps` shapes uppercased glyphs).
    /// Addressed against a `NodeId::StoryRange`.
    CharacterCase,
    /// W0.1 — position (`Position`). `Value::Text` carrying the
    /// IDML enum string (`"Normal"`, `"Superscript"`,
    /// `"Subscript"`, …); empty clears the override.
    /// Reflow-affecting (super/subscript scale glyphs and shift the
    /// baseline). Addressed against a `NodeId::StoryRange`.
    CharacterPosition,
    /// W0.1 — applied language (`AppliedLanguage`). `Value::Text`
    /// carrying the IDML language reference; empty clears the
    /// override. Paint/reflow-neutral today (no renderer behaviour
    /// is keyed off it yet) — the InvalidationHint targets reflow so
    /// the host frame rebuilds when hyphenation eventually honours
    /// it. Addressed against a `NodeId::StoryRange`.
    CharacterLanguage,
    /// W0.1 — baseline shift (`BaselineShift`) in points.
    /// `Value::Length(Some(_))` lifts (positive) / drops (negative)
    /// the glyphs; `Value::Length(None)` clears the override.
    /// Reflow-affecting (shifted glyphs change the line's ink
    /// bounds). Addressed against a `NodeId::StoryRange`.
    CharacterBaselineShift,
    /// W0.1 — horizontal glyph scale (`HorizontalScale`) as a
    /// percentage (100 = identity). `Value::Length`; `None` clears
    /// the override. Reflow-affecting (the x-scale changes
    /// advances). Addressed against a `NodeId::StoryRange`.
    CharacterHorizontalScale,
    /// W0.1 — vertical glyph scale (`VerticalScale`) as a
    /// percentage (100 = identity). `Value::Length`; `None` clears
    /// the override. Reflow-affecting (the y-scale changes the
    /// line's ink bounds). Addressed against a `NodeId::StoryRange`.
    CharacterVerticalScale,
    /// W0.1 — glyph skew (`Skew`) in degrees (positive =
    /// right-leaning). `Value::Length`; `None` clears the override.
    /// Reflow-affecting (the shear changes glyph extents).
    /// Addressed against a `NodeId::StoryRange`.
    CharacterSkew,
    /// W0.1 — underline toggle (`Underline`). `Value::Bool`.
    /// Paint-only (an underline decoration doesn't reflow text), so
    /// the InvalidationHint targets the host frame's style/paint.
    /// Addressed against a `NodeId::StoryRange`.
    ///
    /// Round-trip note: the run field is `Option<bool>` (`None` ⇒
    /// inherit). `Value::Bool` carries no `None`, so undo of a write
    /// whose prior was `None` restores `Some(false)` (the underline
    /// default) rather than `None`. Writes over an explicit prior
    /// round-trip bytewise. Same lossy-default precedent as
    /// `FrameDropShadow`.
    CharacterUnderline,
    /// W0.1 — strikethrough toggle (`StrikeThru`). `Value::Bool`.
    /// Paint-only, like `CharacterUnderline`. Addressed against a
    /// `NodeId::StoryRange`. Same `None`→default undo note as
    /// `CharacterUnderline`.
    CharacterStrikethru,
    /// `NoBreak` — no line break falls inside the text (ADR 153).
    /// `Value::Bool`; a prior-`None` undoes to `false` (IDML's default).
    /// Reflow-affecting.
    CharacterNoBreak,
    /// W0.1 — ligatures toggle (`Ligatures`, the `ligatures_on`
    /// field). `Value::Bool`. Reflow-affecting (toggling ligature
    /// substitution changes glyph runs and advances). Addressed
    /// against a `NodeId::StoryRange`. Same `None`→default undo note
    /// as `CharacterUnderline` (the ligatures default is `true`).
    CharacterLigatures,
    /// W0.1 — OpenType feature tags as an opaque, space-separated
    /// list (e.g. `"frac ordn ss01"`). `Value::Text`; empty clears
    /// the override. IDML has no single tag-list attribute, so the
    /// value is owned by the mutate API as a free-form authoring
    /// string and written verbatim onto the run's `otf_features`.
    /// Reflow-affecting (feature substitution changes glyph runs).
    /// Addressed against a `NodeId::StoryRange`.
    CharacterOtfFeatures,
    /// W0.2 — paragraph left indent (`LeftIndent`) in points.
    /// `Value::Length`; `None` clears the per-paragraph override
    /// (inherit from the style cascade). Addressed against a
    /// `NodeId::StoryRange`, rounded to whole paragraphs.
    /// Reflow-affecting (the indent reshapes every line).
    ParagraphLeftIndent,
    /// W0.2 — paragraph right indent (`RightIndent`) in points.
    /// `Value::Length`; `None` clears the override. Reflow-affecting.
    ParagraphRightIndent,
    /// W0.2 — drop-cap character count (`DropCapCharacters`). The
    /// run field is a `u32`; the wire carries it as
    /// `Value::Length(Some(count))` (the integer-as-Length convention
    /// the inspector already uses for counts). `Length(None)` ⇒ 0
    /// (no drop cap). Reflow-affecting (the drop cap reflows the
    /// first lines). Addressed against a `NodeId::StoryRange`.
    ParagraphDropCapCharacters,
    /// W0.2 — drop-cap line span (`DropCapLines`). `Value::Length`
    /// carrying the integer line count; `None` ⇒ 0. Reflow-affecting.
    ParagraphDropCapLines,
    /// W0.2 — hyphenation toggle (`Hyphenation`). `Value::Bool`.
    /// Reflow-affecting (toggling hyphenation re-breaks lines).
    /// Addressed against a `NodeId::StoryRange`.
    ///
    /// Round-trip note: the field is `Option<bool>` (`None` ⇒
    /// inherit). `Value::Bool` carries no `None`, so undo of a write
    /// whose prior was `None` restores `Some(true)` (the IDML
    /// hyphenation default) rather than `None`. Writes over an
    /// explicit prior round-trip bytewise.
    ParagraphHyphenation,
    /// `HyphenationZone` in pt — how close to the right margin a line
    /// must already be before the composer will hyphenate at all
    /// (`Value::Length`; `None` clears the override).
    ///
    /// The composer has honoured this since it was written
    /// (`paged-text/src/compose.rs` gates a break on
    /// `column_width - hyphenation_zone`, with its own tests), the
    /// parser reads it off `<ParagraphStyleRange>` and the cascade
    /// resolves it — but until 2026-09-11 no surface could SET it, so
    /// an authored paragraph always composed with no zone at all and
    /// hyphenated far more freely than the same copy does in InDesign.
    /// Found by recreating a real brochure: the same 13-line quote
    /// came back with seven hyphens where Adobe's had three.
    ParagraphHyphenationZone,
    /// W0.2 — keep-lines-together toggle (`KeepLinesTogether`).
    /// `Value::Bool`. Reflow-affecting (changes column / frame
    /// breaking). Same `None`→default undo note as
    /// `ParagraphHyphenation`, but the keep-lines default is `false`.
    ParagraphKeepLinesTogether,
    /// W0.2 — keep-with-next line count (`KeepWithNext`). IDML
    /// serialises a line count, not a boolean, so the wire carries
    /// `Value::Length(Some(count))`; `Length(None)` clears the
    /// override. Reflow-affecting. Addressed against a
    /// `NodeId::StoryRange`.
    ParagraphKeepWithNext,
    /// ADR 028 — keep-ALL-lines toggle (`KeepAllLinesTogether`).
    /// `Value::Bool`. With `ParagraphKeepLinesTogether` on, `true` keeps
    /// every line of the paragraph together; `false` applies the
    /// first/last-line counts. Reflow-affecting; prior-`None` undoes to
    /// the IDML default `false`.
    ParagraphKeepAllLinesTogether,
    /// ADR 028 — orphan control (`KeepFirstLines`), a line count on the
    /// wire as `Value::Length(Some(count))`; `Length(None)` clears the
    /// override (InDesign default 2). Reflow-affecting.
    ParagraphKeepFirstLines,
    /// ADR 028 — widow control (`KeepLastLines`), same wire shape as
    /// `ParagraphKeepFirstLines` (InDesign default 2). Reflow-affecting.
    ParagraphKeepLastLines,
    /// ADR 028 — the break-before rule (`StartParagraph`). `Value::Text`
    /// carrying the IDML string (`Anywhere` / `NextColumn` / `NextFrame`
    /// / `NextPage` / `NextOddPage` / `NextEvenPage`); the empty string
    /// clears the override (inherit). An unknown string is refused with
    /// a `TypeMismatch`, never stored. Reflow-affecting.
    ParagraphStartParagraph,
    /// Span / split columns (`SpanColumnType`). `Value::Text` carrying
    /// the IDML string (`SingleColumn` / `SpanColumns` /
    /// `SplitColumns`); the empty string clears the override (inherit).
    /// An unknown string is refused with a `TypeMismatch`, never stored.
    /// Reflow-affecting.
    ParagraphSpanColumnType,
    /// How many columns a span covers or a split makes
    /// (`SpanSplitColumnCount`). `Value::Text` — `"All"` or a whole
    /// number >= 1 — because the count is an enum-or-number that no
    /// `Length` can say; the empty string clears the override. A bare
    /// count is also accepted as `Value::Length(Some(n))` (the keep-count
    /// convention, and what a script's `2` becomes), `Length(None)`
    /// clears. Readback and the inverse are always `Text`. Zero,
    /// fractions and other strings are refused. Reflow-affecting.
    ParagraphSpanSplitColumnCount,
    /// `SpanColumnMinSpaceBefore` (pt) — `Value::Length`, `None` clears.
    /// Reflow-affecting.
    ParagraphSpanColumnMinSpaceBefore,
    /// `SpanColumnMinSpaceAfter` (pt) — `Value::Length`, `None` clears.
    /// Reflow-affecting.
    ParagraphSpanColumnMinSpaceAfter,
    /// `SplitColumnInsideGutter` (pt) — `Value::Length`, `None` clears.
    /// Reflow-affecting.
    ParagraphSplitColumnInsideGutter,
    /// `SplitColumnOutsideGutter` (pt) — `Value::Length`, `None` clears.
    /// Reflow-affecting.
    ParagraphSplitColumnOutsideGutter,
    /// W0.2 — whole `RuleAbove*` rule struct, mirroring the
    /// `FrameGradientFeather` whole-struct pattern. Value is
    /// `Value::ParagraphRule(Some(spec))` to set, or
    /// `Value::ParagraphRule(None)` to clear the rule back to the
    /// all-`None` default. Reflow-neutral but repaints the frame —
    /// the InvalidationHint targets the host frame's reflow (the rule
    /// can change line geometry via its offset). Addressed against a
    /// `NodeId::StoryRange`.
    ParagraphRuleAbove,
    /// W0.2 — whole `RuleBelow*` rule struct. See
    /// `ParagraphRuleAbove`.
    ParagraphRuleBelow,
    /// W0.2 — whole `<TabList>` replacement. Value is
    /// `Value::TabStops(Vec<TabStopSpec>)` (the empty vec clears all
    /// stops). Whole-list replacement, like the gradient-feather stop
    /// list — `Value` has no per-element list-edit form, so the UI
    /// sends the full new stop list. Reflow-affecting (tab stops
    /// reposition tabbed content). Addressed against a
    /// `NodeId::StoryRange`.
    ParagraphTabStops,
    /// W0.2 — bullets / numbering list type
    /// (`BulletsAndNumberingListType`). `Value::Text` carrying the
    /// IDML enum string (`"NoList"`, `"BulletList"`,
    /// `"NumberedList"`); empty clears the override. Reflow-affecting
    /// (a marker inserts / removes leading content). Addressed
    /// against a `NodeId::StoryRange`.
    ParagraphListType,
    /// W0.2 — bullet glyph character. `Value::Text` carrying the
    /// glyph itself (the run field is a `u32` codepoint; the wire
    /// carries the single character). Empty clears the override.
    /// Reflow-affecting. Addressed against a `NodeId::StoryRange`.
    ParagraphBulletCharacter,
    /// W0.2 — numbering-format expression (`NumberingFormat`, e.g.
    /// `"^#.^t"`). `Value::Text`; empty clears the override.
    /// Reflow-affecting (the marker text changes). Addressed against
    /// a `NodeId::StoryRange`.
    ParagraphNumberingFormat,
    /// `BulletsTextAfter` — what follows a bullet marker, in IDML's
    /// spelling (`^t` a tab, a literal space, …). `Value::Text`, stored
    /// verbatim; the empty string clears the override (inherit, which
    /// InDesign renders as a tab). Reflow-affecting.
    ParagraphBulletsTextAfter,
    /// `NumberingExpression` — the numbered marker's template (`^#.^t`,
    /// `(^#)`, …). `Value::Text`, stored verbatim; the empty string
    /// clears the override (inherit; the default is `^#.^t`).
    /// Reflow-affecting.
    ParagraphNumberingExpression,
    /// `NumberingStartAt` — where a restarted count begins.
    /// `Value::Length(Some(n))` carrying a whole number >= 1 (the
    /// integer-as-Length convention); `Length(None)` clears the override.
    /// Zero, negatives and fractions are refused (`TypeMismatch`), never
    /// clamped. Reflow-affecting.
    ParagraphNumberingStartAt,
    /// `NumberingContinue` — `false` restarts the count. `Value::Bool`
    /// sets the override; `Value::Text("")` clears it (inherit). The
    /// clear form exists because an unset value is NOT `true` here: a
    /// paragraph that explicitly continues resumes a count a non-list
    /// paragraph interrupted, an inheriting one restarts, so the inverse
    /// of a write over an unset slot is `Text("")`, not `Bool(true)`.
    /// Reflow-affecting.
    ParagraphNumberingContinue,
    /// `NumberingLevel` — the paragraph's level in a multi-level list, 1
    /// to 9 (ADR 158). `Value::Length(Some(n))` carrying a whole number
    /// (the integer-as-Length convention); `Length(None)` clears the
    /// override (inherit; absent everywhere is level 1). Anything else
    /// is refused (`TypeMismatch`), never clamped. Reflow-affecting.
    ParagraphNumberingLevel,
    /// `NumberingApplyRestartPolicy` — whether the level's count starts
    /// again after a higher level (ADR 158). `Value::Bool` sets the
    /// override; `Value::Text("")` clears it (inherit; absent everywhere
    /// is `true`), so undo restores an unset slot exactly.
    /// Reflow-affecting.
    ParagraphNumberingApplyRestartPolicy,
    /// `BulletsCharacterStyle` — the bullet marker's character style, a
    /// `CharacterStyle/<id>` self id. `Value::Text`, stored verbatim
    /// (an id that names no style is stored, like
    /// `appliedNumberingList` and `appliedParagraphStyle`; the cascade
    /// then finds nothing and the marker takes the text's formatting).
    /// The empty string clears the override. Reflow-affecting.
    ParagraphBulletsCharacterStyle,
    /// IDML `NumberingCharacterStyle` — the number marker's character
    /// style (`Paragraph::bullets_and_numbering_digits_character_style`).
    /// Same contract as [`PropertyPath::ParagraphBulletsCharacterStyle`].
    /// Reflow-affecting.
    ParagraphNumberingCharacterStyle,
    /// `Composer` — which of InDesign's line breakers sets the
    /// paragraph. `Value::Text` carrying the IDML string: `"HL Composer"`
    /// (Adobe Paragraph Composer), `"HL Single"` (Single-line Composer),
    /// `"HL Composer Optyca"` / `"HL Single Optyca"` (their World-Ready
    /// twins). The empty string clears the override (inherit; absent
    /// everywhere is the Paragraph Composer). Any other string is refused
    /// with a `TypeMismatch`, never stored — the model keeps a
    /// third-party composer it READ verbatim, but nothing may author one.
    /// Reflow-affecting.
    ParagraphComposer,
    /// `AutoLeading` — auto leading as a per cent of a line's largest
    /// size (ADR 153). `Value::Length(Some(pct))`; `Length(None)` clears
    /// the override (inherit; absent everywhere is InDesign's 120).
    /// Reflow-affecting.
    ParagraphAutoLeading,
    /// `SingleWordJustification` — how a justified line holding one word
    /// is set (ADR 153). `Value::Text` carrying the IDML string
    /// (`FullyJustified` / `LeftAlign` / `CenterAlign` / `RightAlign`);
    /// the empty string clears the override (inherit; absent everywhere
    /// is `FullyJustified`). An unknown string is refused with a
    /// `TypeMismatch`, never stored. Reflow-affecting.
    ParagraphSingleWordJustification,
    /// `LastLineIndent` (pt) — the last line's right indent (ADR 153).
    /// `Value::Length`, `None` clears. Reflow-affecting.
    ParagraphLastLineIndent,
    /// `<BalanceRaggedLines>` — balanced ragged lines (ADR 153).
    /// `Value::Text` carrying the IDML string (`NoBalancing` /
    /// `FullyBalanced` / `PyramidShape` / `VeeShape`); the empty string
    /// clears the override. An unknown string is refused with a
    /// `TypeMismatch`. Reflow-affecting.
    ParagraphBalanceRaggedLines,

    // ---- W0.3 — text-frame prefs --------------------------------
    /// W0.3 — `<TextFramePreference TextColumnCount="...">`. The run
    /// field is a `u32`; the wire carries it as
    /// `Value::Length(Some(count))` (integer-as-Length, like the
    /// drop-cap counts). `Length(None)` clears the per-frame override.
    /// Only `NodeId::TextFrame` carries it. Reflow-affecting (column
    /// split reshapes the text). The composer's per-column layout is a
    /// later wave; the field is wired for authoring + round-trip.
    TextFrameColumnCount,
    /// W0.3 — `<TextFramePreference TextColumnGutter="...">` in pt.
    /// `Value::Length`; `None` clears the override. TextFrame-only.
    /// Reflow-affecting.
    TextFrameColumnGutter,
    /// W0.3 — `<TextFramePreference VerticalBalanceColumns="...">`.
    /// `Value::Bool`. TextFrame-only. Reflow-affecting (balancing
    /// redistributes the last lines). `None`→default undo note like
    /// `CharacterUnderline` (the balance default is `false`).
    TextFrameColumnBalance,
    /// W0.3 — `<TextFramePreference VerticalJustification="...">` enum.
    /// `Value::Text` carrying the IDML attribute string (`"TopAlign"`,
    /// `"CenterAlign"`, `"BottomAlign"`, `"JustifyAlign"`); empty
    /// clears the override. TextFrame-only. Reflow-affecting (vertical
    /// distribution shifts every line). Unknown strings clear (parse
    /// `from_idml` returns `None`).
    TextFrameVerticalJustification,
    /// W0.3 — `<TextFramePreference AutoSizingType="...">` enum.
    /// `Value::Text` carrying the IDML attribute string (`"Off"`,
    /// `"HeightOnly"`, `"WidthOnly"`, `"HeightAndWidth"`,
    /// `"HeightAndWidthProportionally"`); empty clears the override.
    /// TextFrame-only. Reflow-affecting (auto-grow changes bounds).
    TextFrameAutoSizing,
    /// W0.3 — `<TextFramePreference FirstBaselineOffset="...">` enum.
    /// `Value::Text` carrying the IDML attribute string (`"AscentOffset"`,
    /// `"CapHeight"`, `"XHeight"`, `"EmBoxHeight"`, `"LeadingOffset"`,
    /// `"FixedHeight"`); empty clears the override. TextFrame-only.
    /// Reflow-affecting (the first line's baseline moves).
    TextFrameFirstBaseline,

    // ---- W0.3 — text wrap ---------------------------------------
    /// W0.3 — `<TextWrapPreference Inverse="...">`. `Value::Bool`.
    /// Carried on every page-item kind with a `text_wrap` field
    /// (TextFrame / Rectangle / Oval / Polygon / GraphicLine). Writing
    /// materialises a default `TextWrap` (mode=None, offsets=[0;4]) if
    /// the prior was `None`. Text-reflow-affecting on *other* frames
    /// (the wrap exclusion changes), so the InvalidationHint is a
    /// structural rebuild rather than a single-frame repaint.
    /// `None`→default undo note like `CharacterUnderline`.
    TextWrapInvert,

    // ---- W0.3 — frame fitting -----------------------------------
    /// W0.3 — `<FrameFittingOption FittingAlignment="...">` enum.
    /// `Value::Text` carrying the IDML reference-point string
    /// (`"TopLeftPoint"`, `"CenterPoint"`, …); empty clears the
    /// override. `NodeId::Rectangle` only (the kind that hosts placed
    /// images). Materialises a `FrameFittingOption` when the prior was
    /// `None`. Paint-only re-fit on the next rebuild → `frame_style`.
    FrameFittingReferencePoint,
    /// W0.3 — `<FrameFittingOption AutoFit="...">`. `Value::Bool`.
    /// Rectangle-only. Same materialise-on-None handling as
    /// `FrameFittingReferencePoint`. Informational until the live-fit
    /// pass lands; `frame_style` invalidation. `None`→default undo.
    FrameAutoFit,

    // ---- W0.3 — stroke ------------------------------------------
    /// W0.3 — `StrokeType` reference (`"StrokeStyle/$ID/Solid"`,
    /// `"…/Dashed"`, `"…/Dotted"`, `"…/Canned Dotted"`, custom names).
    /// `Value::Text`; empty clears the override. Carried on every
    /// stroked page-item kind. Paint-only (`frame_style`).
    FrameStrokeType,
    /// W0.3 — `EndJoin` (`"MiterEndJoin"`, `"RoundEndJoin"`,
    /// `"BevelEndJoin"`). `Value::Text`; empty clears. Rectangle-only
    /// (the kind that parses `end_join`). Paint-only.
    FrameStrokeJoin,
    /// W0.3 — `MiterLimit` (multiple of stroke width, default 4.0).
    /// `Value::Length`; `None` clears. Rectangle-only. Paint-only.
    FrameStrokeMiterLimit,
    /// W0.3 — `StrokeAlignment` (`"CenterAlignment"`,
    /// `"InsideAlignment"`, `"OutsideAlignment"`). `Value::Text`;
    /// empty clears. Rectangle, Polygon, Oval and TextFrame (C-24 — the
    /// kinds whose stroked outline the renderer offsets by half the
    /// weight; on a TextFrame the stroke's share also insets the text,
    /// so that kind reflows). A `GraphicLine` has no inside and no
    /// field, and rejects.
    FrameStrokeAlignment,
    /// W0.3 — `GapColor` reference for dashed-stroke gaps.
    /// `Value::ColorRef`. Carried on every stroked page-item kind.
    /// Paint-only.
    FrameStrokeGapColor,
    /// W0.3 — `GapTint` percent (0..=100) for the gap colour.
    /// `Value::Length`; `None` clears. Stroked kinds. Paint-only.
    FrameStrokeGapTint,
    /// W1.1 — per-frame `StrokeDashAndGap` override: the alternating
    /// on/off dash lengths in pt. `Value::Lengths(vec)`; the empty vec
    /// CLEARS the per-frame override so the stroke falls back to its
    /// `StrokeType` (`StrokeStyleDef` pattern or built-in name).
    /// Carried on every stroked page-item kind (parsed onto
    /// `CommonAttrs::stroke_dash`). Takes PRECEDENCE over the
    /// `StrokeStyleDef` pattern at paint time — the same instance-wins
    /// precedent as `FrameStrokeGapColor` (FINDING #7.5). Paint-only
    /// (`frame_style`); a dash change repaints but does not reflow.
    FrameStrokeDashArray,

    // ---- W0.3 — corners (every page-item kind) ------------------
    /// W0.3 — per-corner `CornerOption` enum (`"None"`,
    /// `"RoundedCorner"`, `"InverseRoundedCorner"`, `"InsetCorner"`,
    /// `"BeveledCorner"`, `"FancyCorner"`). `Value::Text`; empty
    /// clears that corner's override. Addresses one of the four entries
    /// in `corners[4]` (IDML order
    /// `[top_left, top_right, bottom_right, bottom_left]`). Paint-only
    /// (the renderer re-derives the corner path on rebuild).
    ///
    /// Accepted on EVERY page-item kind since C-18 (was Rectangle-only
    /// through W0.3, then Rectangle + Polygon through B-23) — IDML
    /// writes the vocabulary on all six and the real-export corpus
    /// carries non-default values on all six. Whether the value shapes
    /// geometry differs per kind; see `find_corners_mut` and the model
    /// structs (`Oval` / `GraphicLine` / `Group` store + round-trip
    /// without rendering).
    FrameCornerOptionTopLeft,
    FrameCornerOptionTopRight,
    FrameCornerOptionBottomLeft,
    FrameCornerOptionBottomRight,
    /// W0.3 — per-corner `CornerRadius` in pt. `Value::Length`;
    /// `None` clears that corner's radius. Same kind coverage as
    /// [`PropertyPath::FrameCornerOptionTopLeft`]; pairs with the
    /// matching `FrameCornerOption*`. Paint-only.
    FrameCornerRadiusTopLeft,
    FrameCornerRadiusTopRight,
    FrameCornerRadiusBottomLeft,
    FrameCornerRadiusBottomRight,

    // ---- W0.3 — transform decompose (gap 6/16) ------------------
    /// W0.3 — frame rotation angle in degrees, decomposed from the
    /// frame's `ItemTransform`. `Value::Length(Some(deg))`; `None`
    /// resets rotation to 0 while preserving scale + translation.
    /// Read decomposes the matrix; write recomposes
    /// `T · R(angle) · scale · flip` preserving the existing
    /// translation, scale, and flip. Carried on every page-item kind
    /// with an `item_transform`. Reflow-affecting (rotating a text
    /// frame re-lays its content) → `frame_geometry`. Shear is NOT
    /// represented — a sheared matrix decomposes lossily (see
    /// `decompose_transform`).
    FrameRotationAngle,
    /// W0.3 — horizontal scale factor (1.0 = identity), decomposed
    /// from `ItemTransform`. `Value::Length`; `None` resets to 1.0.
    /// Sign is carried by the flip paths, so the magnitude here is
    /// always non-negative. `frame_geometry`.
    FrameScaleX,
    /// W0.3 — vertical scale factor. See `FrameScaleX`.
    FrameScaleY,
    /// W0.3 — horizontal flip (mirror across the vertical axis).
    /// `Value::Bool`. Detected from the sign of the decomposed
    /// X-scale (equivalently the matrix determinant). Recompose
    /// negates the X-scale when set. `frame_geometry`.
    FrameFlipH,
    /// W0.3 — vertical flip (mirror across the horizontal axis).
    /// `Value::Bool`. See `FrameFlipH`.
    FrameFlipV,

    // ---- W0.3 — overprint ---------------------------------------
    /// W0.3 — `OverprintFill="true"`. `Value::Bool`. Carried on every
    /// page-item kind with a fill (`overprint_fill` field). Paint-only
    /// (`frame_style`).
    FrameOverprintFill,
    /// W0.3 — `OverprintStroke="true"`. `Value::Bool`. Every stroked
    /// page-item kind. Paint-only.
    FrameOverprintStroke,

    // ---- W0.4 — transparency effects (gap 18) -------------------
    // Per-field editors for the non-DropShadow effect blocks that
    // already parse onto `effects: Option<FrameEffects>` (each effect
    // is itself an `Option<…Params>` inside that bag). The recipe
    // mirrors the DropShadow per-field set: writing any field
    // materialises the effect block (and the parent `FrameEffects`)
    // with InDesign-preset defaults if the prior was `None`, then sets
    // the named field. Each effect also carries an `*Enabled` boolean
    // toggle whose semantics match `FrameDropShadow`: the *presence* of
    // the `Option<…Params>` is the enabled bit (the parser drops the
    // whole block when `Applied="false"`), so `true` materialises a
    // default block and `false` clears it. Wired on the effect-bearing
    // kinds (`TextFrame` / `Rectangle` / `Oval` / `Polygon` — C-63
    // added the last; a `GraphicLine` carries the bag but no renderer
    // reads it, so it stays out); other kinds raise
    // `UnsupportedProperty`. All paint-only → `frame_style` (the
    // rasterizer's effect compositor reads them on the next rebuild;
    // none reflow). The `*Enabled` toggle is lossy on a customised
    // block round-tripped through false→true, same caveat as
    // `FrameDropShadow`.
    /// W0.4 — inner-shadow enabled toggle. `Value::Bool`. Materialises
    /// a default `InnerShadowParams` on `true`, clears on `false`.
    FrameInnerShadowEnabled,
    /// W0.4 — `<InnerShadowSetting BlendMode="…">`. `Value::Text`
    /// (IDML enum string, e.g. `"Multiply"`); empty clears.
    FrameInnerShadowBlendMode,
    /// W0.4 — `EffectColor` ref. `Value::ColorRef`.
    FrameInnerShadowColor,
    /// W0.4 — `Opacity` percent (0..=100). `Value::Length`.
    FrameInnerShadowOpacity,
    /// W0.4 — `Angle` in degrees. `Value::Length`.
    FrameInnerShadowAngle,
    /// W0.4 — `Distance` in pt. `Value::Length`.
    FrameInnerShadowDistance,
    /// W0.4 — `Size` (blur radius) in pt. `Value::Length`.
    FrameInnerShadowSize,
    /// W0.4 — `ChokeAmount` percent (the inner-shadow "spread"/choke).
    /// `Value::Length`.
    FrameInnerShadowChoke,
    /// W0.4 — `Noise` percent. `Value::Length`.
    FrameInnerShadowNoise,

    /// W0.4 — outer-glow enabled toggle. `Value::Bool`.
    FrameOuterGlowEnabled,
    /// W0.4 — `<OuterGlowSetting BlendMode="…">`. `Value::Text`.
    FrameOuterGlowBlendMode,
    /// W0.4 — `EffectColor` ref. `Value::ColorRef`.
    FrameOuterGlowColor,
    /// W0.4 — `Opacity` percent. `Value::Length`.
    FrameOuterGlowOpacity,
    /// W0.4 — `Spread` percent. `Value::Length`.
    FrameOuterGlowSpread,
    /// W0.4 — `Size` in pt. `Value::Length`.
    FrameOuterGlowSize,
    /// W0.4 — `Noise` percent. `Value::Length`.
    FrameOuterGlowNoise,

    /// W0.4 — inner-glow enabled toggle. `Value::Bool`.
    FrameInnerGlowEnabled,
    /// W0.4 — `<InnerGlowSetting BlendMode="…">`. `Value::Text`.
    FrameInnerGlowBlendMode,
    /// W0.4 — `EffectColor` ref. `Value::ColorRef`.
    FrameInnerGlowColor,
    /// W0.4 — `Opacity` percent. `Value::Length`.
    FrameInnerGlowOpacity,
    /// W0.4 — `ChokeAmount` percent. `Value::Length`.
    FrameInnerGlowChoke,
    /// W0.4 — `Size` in pt. `Value::Length`.
    FrameInnerGlowSize,
    /// W0.4 — `Source` (`"EdgeGlow"` / `"CenterGlow"`). `Value::Text`;
    /// empty clears.
    FrameInnerGlowSource,
    /// W0.4 — `Noise` percent. `Value::Length`.
    FrameInnerGlowNoise,

    /// W0.4 — bevel/emboss enabled toggle. `Value::Bool`.
    FrameBevelEnabled,
    /// W0.4 — `<BevelAndEmbossSetting Style="…">` (`"InnerBevel"`,
    /// `"OuterBevel"`, `"Emboss"`, `"PillowEmboss"`,
    /// `"StrokeEmboss"`). `Value::Text`; empty clears.
    FrameBevelStyle,
    /// W0.4 — `Technique` (`"Smooth"`, `"ChiselHard"`,
    /// `"ChiselSoft"`). `Value::Text`; empty clears.
    FrameBevelTechnique,
    /// W0.4 — `Depth` percent. `Value::Length`.
    FrameBevelDepth,
    /// W0.4 — `Direction` (`"Up"` / `"Down"`). `Value::Text`; empty
    /// clears.
    FrameBevelDirection,
    /// W0.4 — `Size` in pt. `Value::Length`.
    FrameBevelSize,
    /// W0.4 — `Soften` in pt. `Value::Length`.
    FrameBevelSoften,
    /// W0.4 — `Angle` in degrees. `Value::Length`.
    FrameBevelAngle,
    /// W0.4 — `Altitude` in degrees. `Value::Length`.
    FrameBevelAltitude,
    /// W0.4 — `HighlightColor` ref. `Value::ColorRef`.
    FrameBevelHighlightColor,
    /// W0.4 — `ShadowColor` ref. `Value::ColorRef`.
    FrameBevelShadowColor,
    /// W0.4 — `HighlightOpacity` percent. `Value::Length`.
    FrameBevelHighlightOpacity,
    /// W0.4 — `ShadowOpacity` percent. `Value::Length`.
    FrameBevelShadowOpacity,

    /// W0.4 — satin enabled toggle. `Value::Bool`.
    FrameSatinEnabled,
    /// W0.4 — `<SatinSetting BlendMode="…">`. `Value::Text`.
    FrameSatinBlendMode,
    /// W0.4 — `EffectColor` ref. `Value::ColorRef`.
    FrameSatinColor,
    /// W0.4 — `Opacity` percent. `Value::Length`.
    FrameSatinOpacity,
    /// W0.4 — `Angle` in degrees. `Value::Length`.
    FrameSatinAngle,
    /// W0.4 — `Distance` in pt. `Value::Length`.
    FrameSatinDistance,
    /// W0.4 — `Size` in pt. `Value::Length`.
    FrameSatinSize,
    /// W0.4 — `Invert` flag. `Value::Bool`.
    FrameSatinInvert,

    /// W0.4 — (basic) feather enabled toggle. `Value::Bool`.
    FrameFeatherEnabled,
    /// W0.4 — `<FeatherSetting Width="…">` in pt. `Value::Length`.
    FrameFeatherWidth,
    /// W0.4 — `CornerType` (`"Sharp"`, `"Rounded"`, `"Diffusion"`).
    /// `Value::Text`; empty clears.
    FrameFeatherCornerType,
    /// W0.4 — `Noise` percent. `Value::Length`.
    FrameFeatherNoise,
    /// W0.4 — `ChokeAmount` percent. `Value::Length`.
    FrameFeatherChoke,

    /// W0.4 — directional-feather enabled toggle. `Value::Bool`.
    FrameDirectionalFeatherEnabled,
    /// W0.4 — `LeftWidth` in pt. `Value::Length`.
    FrameDirectionalFeatherLeftWidth,
    /// W0.4 — `RightWidth` in pt. `Value::Length`.
    FrameDirectionalFeatherRightWidth,
    /// W0.4 — `TopWidth` in pt. `Value::Length`.
    FrameDirectionalFeatherTopWidth,
    /// W0.4 — `BottomWidth` in pt. `Value::Length`.
    FrameDirectionalFeatherBottomWidth,
    /// W0.4 — `Angle` in degrees. `Value::Length`.
    FrameDirectionalFeatherAngle,
    /// W0.4 — `NoiseAmount` percent. `Value::Length`.
    FrameDirectionalFeatherNoise,
    /// W0.4 — `ChokeAmount` percent. `Value::Length`.
    FrameDirectionalFeatherChoke,

    /// W0.4 — object-level transparency blend mode
    /// (`<BlendingSetting BlendMode="…">`). `Value::Text` carrying the
    /// IDML enum string (`"Normal"`, `"Multiply"`, `"Screen"`,
    /// `"Overlay"`, …); empty clears the override (`blend_mode = None`).
    /// Carried on every page-item kind with a `blend_mode` field
    /// (TextFrame / Rectangle / Polygon / Oval — C-20 added the last
    /// two so a baked appearance stack can blend per layer — and Group,
    /// whose slot is `transparency.blend_mode`, C-63;
    /// `GraphicLine` has no such field). The rasterizer doesn't yet honour
    /// non-Normal modes; the field is wired for authoring + round-trip.
    /// Paint-only (`frame_style`). The companion `FrameOpacity` path
    /// (the `<BlendingSetting Opacity="…">` half) already exists.
    FrameBlendMode,

    // ---- W3.A0 — text-frame threading (READ-ONLY) ---------------
    // The thread chain is *authored* via the `LinkFrames` /
    // `UnlinkFrames` operations (which capture the prior link for
    // undo), NOT via `SetProperty`. These two paths exist only so the
    // inspector can *read* the chain as `PropertyEntry`s: they have no
    // arm in `apply_set_property`, so a `SetProperty` carrying either
    // falls through to the catch-all and is rejected with
    // `UnsupportedProperty` — the standard read-only contract.
    /// W3.A0 (read-only) — the `NextTextFrame` link target: the
    /// self id of the frame this one's overflow threads into, or an
    /// empty string when the frame ends its chain. `Value::Text`.
    /// Write via `Operation::LinkFrames` / `UnlinkFrames`, not
    /// `SetProperty` (which rejects this path).
    NextTextFrame,
    /// W3.A0 (read-only) — the previous frame in the thread: the
    /// self id of the frame whose `NextTextFrame` points at this one,
    /// or empty when this frame starts its chain. Derived by scanning
    /// the spread's frames. `Value::Text`. Read-only (see
    /// `NextTextFrame`).
    PreviousTextFrame,

    // ---- W3.A1 — table cell properties --------------------------
    // Cell-scoped scalar writes. Addressed against a
    // `NodeId::TableCell { story_id, table_id, row, col }` — the
    // (row, col) index rides the NodeId so these paths stay
    // payload-free like every other `PropertyPath`. The host story
    // reflows on any of these (cell geometry / fill can shift the
    // table), so the InvalidationHint targets the host frame's
    // text_reflow. `AppliedCellStyle` (defined above, the Tier-2d
    // placeholder) is the fifth cell-scoped path and now has a live
    // apply arm.
    /// W3.A1 — inline `<Cell FillColor="Color/…">`. `Value::ColorRef`;
    /// `None` clears the inline override (the cell-style cascade then
    /// supplies the fill).
    CellFillColor,
    /// W3.A1 — `<Cell FillTint="…">` percent (0..=100). IDML stores the
    /// tint inline only as part of the fill; we model it as the cell's
    /// fill tint. The parse side has no dedicated cell fill-tint field
    /// today, so v1 routes this through the same precedence as
    /// `CellFillColor` (see the apply arm). `Value::Length`; `None`
    /// clears.
    CellFillTint,
    /// W3.A1 — `<Cell TextTopInset="…">` in pt. `Value::Length(Some(_))`;
    /// `None` resets to 0 (IDML's default cell inset). Four separate
    /// paths because the parse models four independent inset fields
    /// (`text_{top,left,bottom,right}_inset`) — matching the
    /// per-corner `FrameCornerRadius*` precedent of one path per side.
    CellInsetTop,
    CellInsetLeft,
    CellInsetBottom,
    CellInsetRight,
    /// W3.A1 — `<Cell VerticalJustification="…">` enum. `Value::Text`
    /// carrying the IDML attribute string (`"TopAlign"`,
    /// `"CenterAlign"`, `"BottomAlign"`, `"JustifyAlign"`); empty
    /// clears the override. The parse side has no dedicated field yet
    /// (cell content uses Ascent semantics) — v1 stores the value on a
    /// new optional cell field for round-trip; the renderer honours it
    /// when the cell-vertical-justify pass lands. Reflow-affecting.
    CellVerticalJustification,

    // ---- W1.11b — per-cell edge strokes -------------------------
    // Per-cell boundary stroke overrides, addressed against a
    // `NodeId::TableCell`. IDML serialises each cell edge explicitly
    // (`Top/Bottom/Left/RightEdgeStroke{Color,Weight,Tint}`) even when
    // the AppliedCellStyle is `[None]`; without honouring these the
    // row/column dividers vanish. Four edges × three facets =
    // twelve paths, following the one-path-per-side `CellInset*`
    // precedent. Colour paths carry `Value::ColorRef` (`None` clears
    // the inline override → cascade), weight/tint carry `Value::Length`
    // (`None` clears). All ride v35 (additive PropertyPath variants on
    // the unpublished protocol — the `FrameStrokeDashArray` precedent).
    CellTopEdgeStrokeColor,
    CellTopEdgeStrokeWeight,
    CellTopEdgeStrokeTint,
    CellBottomEdgeStrokeColor,
    CellBottomEdgeStrokeWeight,
    CellBottomEdgeStrokeTint,
    CellLeftEdgeStrokeColor,
    CellLeftEdgeStrokeWeight,
    CellLeftEdgeStrokeTint,
    CellRightEdgeStrokeColor,
    CellRightEdgeStrokeWeight,
    CellRightEdgeStrokeTint,

    // ---- ADR 175 — row placement ----------------------------------
    // A row's own options, addressed through any `NodeId::TableCell` of
    // the row (InDesign's `cell.parentRow`).
    /// `<Row StartRow="…">`: where the row starts. `Value::Text`
    /// carrying the IDML spelling (`"Anywhere"`, `"NextColumn"`,
    /// `"NextFrame"`, `"NextPage"`, `"NextOddPage"`, `"NextEvenPage"`);
    /// empty clears it to the default, `Anywhere`. Reflow-affecting.
    RowStartRow,
    /// `<Row KeepWithNextRow="…">`: the row stays in the frame of the row
    /// after it. `Value::Bool`. Reflow-affecting.
    RowKeepWithNext,

    // ---- Aftercare-A — table dimensions (READ-ONLY) -------------
    // Like `NextTextFrame` / `PreviousTextFrame`, these exist only so
    // the inspector can *read* a table's shape as `PropertyEntry`s:
    // they have no arm in `apply_table_property` (which rejects every
    // path but `AppliedTableStyle` with `UnsupportedProperty`), so a
    // `SetProperty` carrying either is rejected — the standard
    // read-only contract. Structure edits go through the dedicated
    // `Insert/DeleteTableRow` / `Insert/DeleteTableColumn` Operations.
    /// Aftercare-A (read-only) — the table's total row count
    /// (header + body + footer rows). The wire carries it as
    /// `Value::Length(Some(count))` (the integer-as-`Length`
    /// convention the inspector uses for drop-cap counts). Addressed
    /// against a `NodeId::Table`. Read-only (see the section comment).
    TableRowCount,
    /// Aftercare-A (read-only) — the table's column count.
    /// `Value::Length(Some(count))`. Addressed against a
    /// `NodeId::Table`. Read-only (see the section comment).
    TableColumnCount,
    /// v0.71.13 (read-only) — the table's header band: how many of its first
    /// rows are header rows (IDML `HeaderRowCount`).
    /// `Value::Length(Some(count))`, against a `NodeId::Table`. The band
    /// changes through `InsertHeaderRow` / `RemoveHeaderRow`.
    TableHeaderRowCount,
    /// v0.71.13 (read-only) — the table's footer band: how many of its last
    /// rows are footer rows (IDML `FooterRowCount`).
    /// `Value::Length(Some(count))`, against a `NodeId::Table`. The band
    /// changes through `InsertFooterRow` / `RemoveFooterRow`.
    TableFooterRowCount,

    /// Plugin-metadata carrier (decision 9 facility) — one
    /// `Properties/Label` `KeyValuePair` on a leaf page item, in the
    /// reserved `x-paged:` key namespace. The payload (key + new
    /// value + prev snapshot) rides in `Value::PluginMetadata`;
    /// `value: None` deletes the entry. Write-gated at apply time:
    /// key prefix, 64 KiB cap, JSON envelope `{v, data, …}`.
    PluginMetadata,

    // ---- W1.16 — anchored-object settings -----------------------
    // The `<AnchoredObjectSetting>` block that lives on an inline /
    // anchored frame nested inside a story's `<CharacterStyleRange>`.
    // The frame is addressed by its OWN page-item `NodeId` (the
    // anchored TextFrame / Rectangle / Group's `Self` id) — the apply
    // arm locates its `AnchoredObjectSetting` by scanning the stories'
    // runs (and nested group children) rather than the spread page-item
    // vecs. All ten are kind-agnostic over the page-item NodeId
    // variants (like the Track J path ops). The setting changes the
    // anchored frame's placement, so the InvalidationHint targets
    // text_reflow (anchored placement reflows the host line). Writing
    // any of them materialises a default `AnchoredObjectSetting` when
    // the frame carried none.
    /// W1.16 — `AnchoredPosition` (`"InlinePosition"`, `"AbovePosition"`,
    /// `"Custom"`). `Value::Text`; empty clears the override (`None` ⇒
    /// the cascaded `InlinePosition` default).
    AnchoredPosition,
    /// W1.16 — `AnchorPoint` (`"TopLeftAnchor"`, `"CenterAnchor"`, …).
    /// `Value::Text`; empty clears the override.
    AnchorPoint,
    /// W1.16 — `AnchorXoffset` in pt (horizontal nudge from the anchor
    /// point). `Value::Length(Some(_))`; `Length(None)` resets to 0
    /// (the IDML default offset).
    AnchoredXOffset,
    /// W1.16 — `AnchorYoffset` in pt. Same shape as `AnchoredXOffset`.
    AnchoredYOffset,
    /// W1.16 — `HorizontalReferencePoint` for Custom positioning
    /// (`"AnchorLocation"`, `"ColumnEdge"`, `"TextFrame"`,
    /// `"PageMargins"`, `"PageEdge"`). `Value::Text`; empty clears.
    AnchoredHorizontalReference,
    /// W1.16 — `VerticalReferencePoint` (`"LineBaseline"`,
    /// `"LineXHeight"`, `"Column"`, `"TextFrame"`, `"PageMargins"`,
    /// `"PageEdge"`, …). `Value::Text`; empty clears.
    AnchoredVerticalReference,
    /// W1.16 — `HorizontalAlignment` (`"LeftAlign"`, `"CenterAlign"`,
    /// `"RightAlign"`). `Value::Text`; empty clears.
    AnchoredHorizontalAlignment,
    /// W1.16 — `VerticalAlignment` (`"TopAlign"`, `"CenterAlign"`,
    /// `"BottomAlign"`). `Value::Text`; empty clears.
    AnchoredVerticalAlignment,
    /// W1.16 — `SpineRelative` flag (flips the offset direction on
    /// facing pages). `Value::Bool`. The parse field is a plain
    /// `bool` (default `false`), so this round-trips bytewise.
    AnchoredSpineRelative,
    /// W1.16 — `LockPosition` flag (pins the anchored frame to its
    /// current page position). `Value::Bool`. Plain `bool` parse
    /// field (default `false`); round-trips bytewise.
    AnchoredLockPosition,

    // ---- W2.5 — element-level visibility / lock -----------------
    /// W2.5 — element-level `Visible="true|false"` on any page item.
    /// `Value::Bool`. Distinct from `LayerVisible` (which gates a whole
    /// layer): this hides one item. Carried on every page-item kind
    /// (`CommonAttrs::visible`, default `true`). The renderer skips
    /// emitting items whose `Visible="false"` on the next rebuild, so
    /// the InvalidationHint is a structural rebuild. The parse field is
    /// a plain `bool`, so it round-trips bytewise.
    ElementVisible,
    /// W2.5 — element-level `Locked="true|false"` on any page item.
    /// `Value::Bool`. The renderer ignores it (locked items still
    /// paint). C-77 — the engine enforces it: an op that would move,
    /// reshape, restack or remove a locked item (or the content of a
    /// locked container) is refused with `OperationError::Locked`, as
    /// InDesign refuses it; attribute writes, text edits and this write
    /// itself still apply. Paint-neutral, so the InvalidationHint is
    /// empty (no scene change). Plain `bool` parse field (default
    /// `false`); round-trips bytewise.
    ElementLocked,

    // ---- v43 batch — stroke line ends (arrowheads) ---------------
    /// v43 — `LeftLineEnd`: the arrowhead at the line's START anchor.
    /// `Value::Text` carrying the IDML `ArrowHead` enumeration token
    /// (`"SimpleArrowHead"`, `"TriangleArrowHead"`,
    /// `"CircleSolidArrowHead"`, ... — `ArrowheadType::as_idml`'s
    /// vocabulary); empty string clears (= `"None"`). GraphicLine and,
    /// since C-62, Polygon: InDesign draws line ends on open paths, and
    /// a pen or pencil path is a `<Polygon>` whose contour is open —
    /// not always a `<GraphicLine>`, as v43 assumed. On a polygon every
    /// open contour takes them; a closed one draws none.
    /// Unknown tokens raise `InvalidValue`. Paint-only
    /// (`frame_style`). Undo note: a prior out-of-vocabulary token
    /// (`ArrowheadType::Other`, unreachable from real InDesign
    /// exports) inverts to clear — the parse layer discarded the raw
    /// spelling.
    FrameStrokeStartArrowhead,
    /// v43 — `RightLineEnd`: the arrowhead at the line's END anchor.
    /// Same contract as `FrameStrokeStartArrowhead`.
    FrameStrokeEndArrowhead,

    // ---- ADR 132 — fields that were modelled and unsettable ---------
    /// `<MarginPreference Top>` of a page (`NodeId::Page`), pt. The page
    /// gains its own `MarginPreference` on first write, seeded from the
    /// margins it was showing, so the other five fields keep their value.
    PageMarginTop,
    PageMarginBottom,
    PageMarginLeft,
    PageMarginRight,
    /// `<MarginPreference ColumnCount>` — whole number >= 1.
    PageColumnCount,
    /// `<MarginPreference ColumnGutter>`, pt.
    PageColumnGutter,
    /// `<DocumentPreference DocumentBleedTopOffset>` (`NodeId::Document`), pt.
    DocumentBleedTop,
    DocumentBleedBottom,
    DocumentBleedInsideOrLeft,
    DocumentBleedOutsideOrRight,
    /// `<DocumentPreference SlugTopOffset>`, pt.
    DocumentSlugTop,
    DocumentSlugBottom,
    DocumentSlugInsideOrLeft,
    DocumentSlugRightOrOutside,
    /// `<TextVariable Name>` (`NodeId::TextVariable`).
    TextVariableName,
    /// `<TextVariable VariableType>` — the IDML enum (`CustomTextType`, …).
    TextVariableType,
    /// The literal value of a `CustomTextType` variable — what every
    /// instance of it prints.
    TextVariableContents,
    TextVariableTextBefore,
    TextVariableTextAfter,
    /// Date pattern of the date variable types.
    TextVariableDateFormat,
    /// Object style only — `StrokeTint` (0–100).
    ObjectStyleStrokeTint,
    /// Object style only — `CornerRadius`, pt (one radius for all corners).
    ObjectStyleCornerRadius,
    /// Object style only — `CornerOption` (IDML spelling).
    ObjectStyleCornerOption,
    /// Cell style only — `RotationAngle` of the cell content, degrees.
    CellStyleRotationAngle,
    /// Table style only — the cell style each region applies.
    TableStyleHeaderRegionCellStyle,
    TableStyleBodyRegionCellStyle,
    TableStyleFooterRegionCellStyle,
    TableStyleLeftColumnRegionCellStyle,
    TableStyleRightColumnRegionCellStyle,
    /// Table style only — border strokes.
    TableStyleTopBorderStrokeColor,
    TableStyleTopBorderStrokeWeight,
    TableStyleBottomBorderStrokeColor,
    TableStyleBottomBorderStrokeWeight,
    TableStyleLeftBorderStrokeColor,
    TableStyleLeftBorderStrokeWeight,
    TableStyleRightBorderStrokeColor,
    TableStyleRightBorderStrokeWeight,
    /// Table style only — `AlternatingFills` and the row pattern.
    TableStyleAlternatingFills,
    TableStyleStartRowFillColor,
    TableStyleStartRowFillCount,
    TableStyleStartRowFillTint,
    TableStyleEndRowFillColor,
    TableStyleEndRowFillCount,
    TableStyleEndRowFillTint,
    /// ADR 131/132 — a page item's IDML `Name` (`Spread::item_names`), on
    /// all six page-item kinds. `Value::Text`; `""` removes the name. The
    /// stable handle a stored selector (`frame[name="price"]`) points at.
    ItemName,

    // ---- R-10 — per-target transparency --------------------------
    // A page item's fill, stroke and content each composite with their
    // own opacity and blend mode (see `paged_model::TargetTransparency`).
    // `Length(None)` / `""` clears a value; a target left with nothing
    // set is removed, so it writes no block on save.
    /// `<FillTransparencySetting><BlendingSetting Opacity>`, percent.
    /// TextFrame / Rectangle / Oval / Polygon.
    FrameFillOpacity,
    /// `<FillTransparencySetting><BlendingSetting BlendMode>`.
    FrameFillBlendMode,
    /// `<StrokeTransparencySetting><BlendingSetting Opacity>`, percent.
    /// The four frame kinds and GraphicLine.
    FrameStrokeOpacity,
    /// `<StrokeTransparencySetting><BlendingSetting BlendMode>`.
    FrameStrokeBlendMode,
    /// The content target's opacity, percent: a text frame's
    /// `<ContentTransparencySetting>`, a graphic frame's picture (the
    /// `<Image>`'s own `<TransparencySetting>`).
    FrameContentOpacity,
    /// The content target's blend mode.
    FrameContentBlendMode,
    /// `<Group>`'s `<BlendingSetting IsolateBlending>`, `Value::Bool`.
    GroupIsolateBlending,
    /// `<Group>`'s `<BlendingSetting KnockoutGroup>`, `Value::Bool`.
    GroupKnockout,
    /// Engine ADR 1010 — the group is a clip group: its top-most member
    /// clips the others (`paged_model::Group::clip`), `Value::Bool`.
    /// Setting it refuses a group whose top-most member is not a
    /// Rectangle, Oval or Polygon, or hosts pasted-in content. No IDML
    /// attribute: the writer lowers a clip group to paste-into.
    GroupClip,
    /// Engine ADR 1042 — the group's live vector effects
    /// (`Value::EffectStack`, vector kinds only): a `pathfinder` entry
    /// draws the members as one outline (a compound shape) and the other
    /// vector entries act on it. Whole-list replacement; the inverse
    /// carries the previous stack (`prev`). Native: IDML export bakes the
    /// outline and keeps the stack in a label.
    GroupEffectStack,
    /// Engine ADR 1039 — a symbol instance's colour tint:
    /// `Value::Lengths([r, g, b, amount])` (sRGB and amount `0..=1`); the
    /// empty list removes it. Only `NodeId::Instance` carries it. Native.
    SymbolInstanceTint,
    /// Engine ADR 1039 — a symbol instance's 9-slice guides:
    /// `Value::Lengths([left, top, right, bottom])` insets in definition
    /// space; the empty list falls back to the definition's. Only
    /// `NodeId::Instance` carries it. Native.
    SymbolInstanceNineSlice,
    /// Engine ADR 1039 (draw ADR 365) — the symbol a symbol instance draws,
    /// `Value::Text(symbol id)`: Illustrator's Replace Symbol. The
    /// instance keeps its id, transform and overrides; a symbol id the
    /// store does not hold is refused. Only `NodeId::Instance`. Native.
    SymbolInstanceSymbol,

    // ---- R-11 — drop-shadow attributes and the global light -------
    /// `<DropShadowSetting BlendMode>`; `""` is InDesign's `Multiply`.
    FrameDropShadowBlendMode,
    /// `<DropShadowSetting Spread>`, percent.
    FrameDropShadowSpread,
    /// `<DropShadowSetting Noise>`, percent.
    FrameDropShadowNoise,
    /// `<DropShadowSetting KnockedOut>`, `Value::Bool`.
    FrameDropShadowKnockedOut,
    /// `<DropShadowSetting UseGlobalLight>`, `Value::Bool`.
    FrameDropShadowUseGlobalLight,
    /// `<TransparencyPreference GlobalLightAngle>` (`NodeId::Document`),
    /// degrees; `Length(None)` is InDesign's 120.
    DocumentGlobalLightAngle,
    /// `<TransparencyPreference GlobalLightAltitude>` (`NodeId::Document`),
    /// degrees; `Length(None)` is InDesign's 30.
    DocumentGlobalLightAltitude,
    // ---- L-01 — the document's footnote options (ADR 162) ----------
    /// `<FootnoteOption>` `FootnoteNumberingStyle` (`NodeId::Document`):
    /// `Value::Text`, an IDML page-number style name or `Asterisks`;
    /// `""` clears (Arabic). An unknown name is refused.
    DocumentFootnoteNumberingStyle,
    /// `StartAt`: `Value::Length(Some(n))`, a whole number >= 1;
    /// `Length(None)` clears (1).
    DocumentFootnoteStartAt,
    /// `RestartNumbering`: `Value::Text` `DontRestart` / `PageRestart` /
    /// `SpreadRestart` / `SectionRestart`; `""` clears.
    DocumentFootnoteRestartNumbering,
    /// `Prefix`: `Value::Text`; `""` clears.
    DocumentFootnotePrefix,
    /// `Suffix`: `Value::Text`; `""` clears.
    DocumentFootnoteSuffix,
    /// `ShowPrefixSuffix`: `Value::Text` `NoPrefixSuffix` /
    /// `PrefixSuffixReference` / `PrefixSuffixText` / `PrefixSuffixBoth`;
    /// `""` clears.
    DocumentFootnoteShowPrefixSuffix,
    /// `EnableStraddling`: `Value::Bool` (InDesign's default false).
    DocumentFootnoteEnableStraddling,
    /// `NoSplitting`: `Value::Bool` (false).
    DocumentFootnoteNoSplitting,
    /// `SpaceBetween` (pt): `Value::Length`, >= 0; `None` clears (0).
    DocumentFootnoteSpaceBetween,
    /// `Spacer` (pt), the least space above the first note:
    /// `Value::Length`, >= 0; `None` clears (0).
    DocumentFootnoteSpacer,
    /// `RuleOn`: `Value::Bool` (true).
    DocumentFootnoteRuleOn,
    /// `ContinuingRuleOn`: `Value::Bool` (true).
    DocumentFootnoteContinuingRuleOn,

    // ---- engine ADR 1003 — a placed PDF's page ---------------------
    /// The page of a placed PDF the frame shows: `<PDF><PDFAttribute
    /// PageNumber>`, 1-based. `Value::Length` carrying a whole number of
    /// at least 1; `None` clears it (page 1). On a Rectangle, Oval or
    /// Polygon that places a picture; a frame whose bytes are not a PDF
    /// refuses it. The renderer shows page 1 for a page the PDF lacks.
    /// Paint-only (`frame_style`): the frame's fit re-resolves against
    /// the page's size on the next build.
    FramePdfPage,

    // ---- engine ADR 1006 — the fill rule ----------------------------
    /// The rule the frame's outline fills and clips by: `Value::Text`
    /// `"NonZero"` (IDML's rule, the default) or `"EvenOdd"`; `""` clears
    /// to `"NonZero"`. On a TextFrame, Rectangle, Oval, Polygon or
    /// GraphicLine. No IDML attribute carries it: the IDML export re-winds
    /// an even-odd outline whose contours do not cross and reports the
    /// rest as lost. Paint-only (`frame_style`).
    FrameFillRule,

    // ---- engine ADR 1037 — the image filter stack ----------------------
    /// The placed picture's filter stack, in order: `Value::ImageAdjustments`
    /// (the whole list; the empty list clears it). On a Rectangle, Oval or
    /// Polygon (the kinds that place a picture). IDML has no such construct:
    /// the export keeps the stack in a label and reports it as lost.
    /// Paint-only (`frame_style`).
    FrameImageAdjustments,

    // ---- engine ADR 1027 — movie and sound items ------------------------
    /// The medium a Rectangle is a movie or a sound of: `Value::Media`
    /// (`Some` sets it whole, `None` makes the frame an ordinary one again).
    /// The frame's placed picture is the poster, all the engine draws; the
    /// medium is a container part (`paged/…`) or a link, never bytes in the
    /// model. IDML has no such construct here: the export keeps it in a
    /// label and reports it. Paint-only (`frame_style`).
    FrameMedia,

    // ---- engine ADR 1018 — Word's character and paragraph additions --
    /// A run's highlight (Word's `w:highlight`): `Value::ColorRef` of a
    /// swatch. `ColorRef(None)` clears the run's own value (inherit);
    /// `ColorRef(Some("Swatch/None"))` says "no highlight" over a style
    /// that sets one. On a `StoryRange`, or a character / paragraph style
    /// through `SetStyleProperty`. Paint-only.
    CharacterHighlightColor,
    /// Hidden text (`w:vanish`): `Value::Bool`. A hidden run takes no room
    /// unless `documentShowHiddenText` is on. Reflows.
    CharacterHidden,
    /// The underline's kind: `Value::Text` of `none`, `single`, `words`,
    /// `double`, `thick`, `dotted`, `dashed`, `dotDash`, `dotDotDash`,
    /// `wave` or `doubleWave` (Word's `w:u` names; its heavy and long
    /// variants are accepted as their plain kind). Setting a kind turns
    /// the underline on (`none` turns it off); `""` clears the kind and
    /// leaves the switch. A suffix `@on`, `@off` or `@inherit` sets the
    /// switch explicitly instead — the form an undo carries.
    CharacterUnderlineType,
    /// The underline's colour: `Value::ColorRef`; `None` draws in the
    /// text's colour. Paint-only.
    CharacterUnderlineColor,
    /// Double strikethrough (`w:dstrike`): `Value::Bool`. Paint-only.
    CharacterDoubleStrikethrough,
    /// Paragraph shading on or off, set on the paragraph itself (Word's
    /// direct `w:shd`) or on a paragraph style: `Value::Bool`.
    ParagraphShadingOn,
    /// The shading's swatch: `Value::ColorRef` (`None` inherits).
    ParagraphShadingColor,
    /// The shading's tint in percent: `Value::Length` (`None` inherits).
    ParagraphShadingTint,
    /// Paragraph border on or off (Word's direct `w:pBdr`): `Value::Bool`.
    ParagraphBorderOn,
    /// The border's swatch: `Value::ColorRef` (`None` inherits).
    ParagraphBorderColor,
    /// The border's stroke weight in pt: `Value::Length` (`None` inherits).
    ParagraphBorderWeight,
    /// Word's "show hidden text", on `NodeId::Document`: `Value::Bool`,
    /// default false. A whole-document reflow.
    DocumentShowHiddenText,
    // ---- engine ADR 1031 — the gradient's start ---------------------
    /// `GradientFillStart`: where a frame's gradient fill starts, in the
    /// item's own (inner) coordinates — a linear axis begins there, a
    /// radial gradient is centred there with `FrameGradientFillLength` as
    /// its radius. `Value::Lengths` `[x, y]`; `[]` clears it to InDesign's
    /// default (the inner box's bottom-left corner). On a TextFrame,
    /// Rectangle, Oval or Polygon. The IDML adapter reads and writes it.
    /// Paint-only (`frame_style`).
    FrameGradientFillStart,
    /// Word's "show field codes" (Alt+F9), on `NodeId::Document`:
    /// `Value::Bool`, default false. Every Word field sets its code in
    /// braces instead of its result (engine ADR 1022). A whole-document
    /// reflow.
    DocumentShowFieldCodes,
    /// Word's Track Changes (engine ADR 1040), on `NodeId::Document`:
    /// `Value::Bool`, default false. While on, text and formatting edits on
    /// story ranges are recorded as tracked changes.
    DocumentTrackChanges,
    /// The author tracked changes are recorded under: `Value::Text`.
    DocumentTrackChangesAuthor,
    /// How tracked changes and comments show (engine ADR 1040):
    /// `Value::Text` `simple` / `all` / `none` / `original`, default `all`.
    /// A whole-document reflow.
    DocumentMarkupView,
    // ---- engine ADR 1047 — live shapes ------------------------------
    /// A live polygon's side count (a star's points): `Value::Length` of a
    /// whole number in 3..=100, on a Polygon that is one closed contour.
    /// Setting it makes the polygon live and redraws its anchors in their
    /// own bounding box, keeping a live star's inset;
    /// `Length(None)` ends the live shape and keeps the path. Reads `None`
    /// for a path that is not a live polygon. Reshapes
    /// (`frame_geometry`); the inverse restores the parameters and the
    /// anchors exactly. No IDML attribute: the anchors are written, the
    /// parameters ride the item's label (`paged:liveShape`).
    FrameShapeSides,
    /// A live polygon's star inset, percent: `Value::Length` in 0..=99, 0
    /// (or `None`) the plain polygon. Only on a LIVE polygon; any other
    /// path refuses it (set `FrameShapeSides` first). Redraws the anchors.
    FrameShapeStarInset,
    /// An oval's pie start angle, degrees counter-clockwise from three
    /// o'clock (Illustrator's Pie Start Angle): `Value::Length`, `None`
    /// is 0. The oval draws the wedge from the start counter-clockwise to
    /// the end; a whole turn between them is the whole ellipse. Reshapes
    /// (`frame_geometry`).
    FrameShapePieStart,
    /// An oval's pie end angle (Illustrator's Pie End Angle):
    /// `Value::Length`, `None` is 360.
    FrameShapePieEnd,
    // ---- engine ADR 1096 — presets -----------------------------------
    /// A path's preset (`Value::Text`): a `PresetShape` as JSON (`name`,
    /// `adjusts`, `frame` `[x, y, w, h]` in the item's own coordinates,
    /// `flipH` / `flipV`, `part`, `key`, `connector`) sets it and draws the
    /// anchors for it, unless they already are what it draws; `""` ends it
    /// and keeps the path (Expand Shape). Reads the preset while it is live
    /// (with its adjust handles in the item's own coordinates, `handles`:
    /// `[{"x", "y", "polar", "refs"}]`, which a write ignores), `""`
    /// otherwise. A resize refits a live preset in the same apply; a
    /// point edit ends it without a write. No IDML attribute: the outline is
    /// written, the preset rides the item's label (`paged:liveShape`).
    FrameShapePreset,
    /// A live preset's adjust values (`Value::Text`): `[["adj", "val
    /// 5000"], …]` merged into the preset's own, the anchors drawn again.
    /// Reads every adjust value of the program (its own overriding the
    /// defaults).
    FrameShapePresetAdjust,
    /// An adjust handle of a live preset dragged (`Value::PathPoint`):
    /// handle `address.index` (role `anchor`) to `position`, the item's own
    /// coordinates. The engine solves the adjust values within the
    /// handle's range and draws the preset again. Write-only: the handles
    /// are read with the preset (`frameShapePreset`).
    FrameShapePresetHandle,
    /// Engine ADR 1096 — the text frame of a shape lowered from a preset
    /// (`Value::Text`: the key its preset items share, `""` clears). A refit
    /// of the shape scales the frame with it.
    FrameShapePresetText,
    /// Engine ADR 1093, amendment 2 — Office's head at a path's or a line's
    /// first anchor (`Value::Text`: an `OfficeLineEnd` as JSON,
    /// `{"kind":"triangle","w":"lg","len":"sm"}`; `""` clears). Drawn
    /// instead of `frameStrokeStartArrowhead`, which keeps the nearest
    /// InDesign kind for IDML.
    FrameStrokeStartOfficeHead,
    /// Office's head at the last anchor; see `FrameStrokeStartOfficeHead`.
    FrameStrokeEndOfficeHead,

    // ---- engine ADR 1051 — direction and script slots -----------------
    /// A paragraph's base direction: `Value::Text` of `ltr`, `rtl` or
    /// `auto` (from the first strong character); `""` clears (inherit).
    /// On a `StoryRange` or a paragraph style. Reflows.
    ParagraphDirection,
    /// A run's direction (Word's `w:rtl`): `Value::Text` of `ltr` or `rtl`,
    /// `""` clears. A right-to-left run is complex script throughout.
    /// Reflows.
    CharacterDirection,
    /// The face of a run's East Asian characters (`w:rFonts/@w:eastAsia`):
    /// `Value::Text` of a family, `""` clears (the run's own font).
    CharacterEastAsianFont,
    /// The face of a run's complex-script characters (`w:rFonts/@w:cs`):
    /// `Value::Text`, `""` clears.
    CharacterComplexFont,
    /// The size of a run's complex-script characters in pt (`w:szCs`):
    /// `Value::Length`, `None` clears.
    CharacterComplexFontSize,
    /// Bold for a run's complex-script characters (`w:bCs`): `Value::Bool`,
    /// `Text("")` clears.
    CharacterComplexBold,
    /// Italic for a run's complex-script characters (`w:iCs`).
    CharacterComplexItalic,
    /// The whole run is complex script (`w:cs`): `Value::Bool`.
    CharacterComplexScript,
    /// Which slot shared characters take (`w:rFonts/@w:hint`):
    /// `Value::Text` of `default`, `eastAsia` or `cs`; `""` clears.
    CharacterFontHint,

    // ---- engine ADR 1052 — content controls ---------------------------
    /// Make a run range a content control (Word's inline `w:sdt`):
    /// `Value::Text` of a JSON `paged_model::ContentControl`; `""` makes it
    /// ordinary text again. Every run of the range carries the control.
    /// On a `StoryRange` only. Paint-only (the text is the runs').
    CharacterContentControl,
    // ---- engine ADR 1007 — paint model v2 ---------------------------
    /// How the frame's gradient stroke maps onto the stroke:
    /// `Value::Text` `"Within"` (IDML's mode, the default), `"Along"`
    /// (the ramp runs along the path) or `"Across"` (from one edge of the
    /// stroke to the other); `""` clears to `"Within"`. On a TextFrame,
    /// Rectangle, Oval, Polygon or GraphicLine. No IDML attribute carries
    /// it: the IDML export writes the stroke `Within` and reports the
    /// loss. Paint-only (`frame_style`).
    FrameGradientStrokeMode,
    // ---- engine ADR 1048 — gradient mesh and freeform gradient -------
    /// The frame's native mesh fill, a gradient mesh or a freeform
    /// gradient (`Value::FillMesh`), shown instead of its fill swatch;
    /// `Value::FillMesh(None)` clears it back to the swatch. Points are in
    /// the frame's inner coordinates. On a TextFrame, Rectangle, Oval or
    /// Polygon. Whole-value, like `FrameGradientFeather`: the Mesh tool
    /// sends the edited mesh, and its inverse is the mesh it replaced.
    /// No IDML attribute carries it: the IDML export keeps the swatch,
    /// stores the mesh in a label the import restores and reports the
    /// loss. Paint-only (`frame_style`).
    FrameFillMesh,

    // ---- engine ADR 1041 — pattern paint --------------------------------
    /// The frame's own placement of a pattern fill or stroke
    /// (`Value::Transform`, `[a b c d tx ty]` in the frame's box space,
    /// applied after the pattern's own placement; `None` is identity) —
    /// Illustrator's "transform patterns". On a TextFrame, Rectangle,
    /// Oval, Polygon or GraphicLine. No IDML attribute carries it: the
    /// IDML export keeps it in the pattern label. Paint-only
    /// (`frame_style`).
    FramePatternTransform,
}

/// Phase H — which corner of a `PathAnchor` the path-point edit
/// targets: the anchor itself or one of its two Bezier handles.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub enum PathPointRole {
    Anchor,
    Left,
    Right,
}

/// Phase H — address of one Bezier handle inside a `Polygon`'s
/// `PathPointArray`. `index` is the flat anchor index across all
/// subpaths (compound polygons concatenate subpaths into one
/// `anchors` Vec; `subpath_starts` marks each contour's first
/// index).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PathPointAddress {
    pub index: usize,
    pub role: PathPointRole,
}

impl PropertyPath {
    /// Human-friendly label for diagnostics + descriptor surfaces.
    pub fn label(&self) -> &'static str {
        match self {
            PropertyPath::FrameBounds => "frame.bounds",
            PropertyPath::FrameFillColor => "frame.fillColor",
            PropertyPath::FrameStrokeColor => "frame.strokeColor",
            PropertyPath::FrameStrokeWeight => "frame.strokeWeight",
            PropertyPath::FrameOpacity => "frame.opacity",
            PropertyPath::FrameTransform => "frame.transform",
            PropertyPath::ImageContentTransform => "frame.imageContentTransform",
            PropertyPath::FramePathPoint => "frame.pathPoint",
            PropertyPath::PathPointInsert => "frame.pathPointInsert",
            PropertyPath::PathPointRemove => "frame.pathPointRemove",
            PropertyPath::PathPointCurveType => "frame.pathPointCurveType",
            PropertyPath::LayerVisible => "layer.visible",
            PropertyPath::LayerLocked => "layer.locked",
            PropertyPath::LayerPrintable => "layer.printable",
            PropertyPath::LayerName => "layer.name",
            PropertyPath::CharacterFontSize => "character.fontSize",
            PropertyPath::CharacterLeading => "character.leading",
            PropertyPath::CharacterTracking => "character.tracking",
            PropertyPath::CharacterFillColor => "character.fillColor",
            PropertyPath::ParagraphSpaceBefore => "paragraph.spaceBefore",
            PropertyPath::ParagraphSpaceAfter => "paragraph.spaceAfter",
            PropertyPath::ParagraphFirstLineIndent => "paragraph.firstLineIndent",
            PropertyPath::AppliedParagraphStyle => "paragraph.appliedStyle",
            PropertyPath::AppliedCharacterStyle => "character.appliedStyle",
            PropertyPath::AppliedObjectStyle => "object.appliedStyle",
            PropertyPath::ItemLayer => "object.itemLayer",
            PropertyPath::AppliedCellStyle => "cell.appliedStyle",
            PropertyPath::AppliedTableStyle => "table.appliedStyle",
            PropertyPath::AppliedConditions => "story.appliedConditions",
            PropertyPath::FrameInsetSpacing => "textFrame.insetSpacing",
            PropertyPath::ParagraphJustification => "paragraph.justification",
            PropertyPath::ParagraphStyleNextStyle => "paragraphStyle.nextStyle",
            PropertyPath::ParagraphStylePdfExportTag => "paragraphStyle.pdfExportTag",
            PropertyPath::ParagraphAppliedNumberingList => "paragraph.appliedNumberingList",
            PropertyPath::FrameStrokeEndCap => "frame.strokeEndCap",
            PropertyPath::FrameTextWrapMode => "frame.textWrapMode",
            PropertyPath::FrameTextWrapOffsets => "frame.textWrapOffsets",
            PropertyPath::FrameTextWrapContourType => "frame.textWrapContourType",
            PropertyPath::FrameTextWrapContourIncludeInside => "frame.textWrapContourIncludeInside",
            PropertyPath::FrameFittingCrops => "frame.fittingCrops",
            PropertyPath::FrameFittingType => "frame.fittingType",
            PropertyPath::FrameDropShadow => "frame.dropShadow",
            PropertyPath::FramePath => "frame.path",
            PropertyPath::FrameFillTint => "frame.fillTint",
            PropertyPath::FrameGradientFillAngle => "frame.gradientFillAngle",
            PropertyPath::FrameGradientFillLength => "frame.gradientFillLength",
            PropertyPath::FrameGradientStrokeAngle => "frame.gradientStrokeAngle",
            PropertyPath::FrameGradientStrokeLength => "frame.gradientStrokeLength",
            PropertyPath::PathOpenAt => "path.openAt",
            PropertyPath::OutlineStroke => "path.outlineStroke",
            PropertyPath::OutlineStrokeVariable => "path.outlineStrokeVariable",
            PropertyPath::OffsetPath => "path.offset",
            PropertyPath::SimplifyPath => "path.simplify",
            PropertyPath::ClosePath => "path.close",
            PropertyPath::FrameGradientFeather => "frame.gradientFeather",
            PropertyPath::FrameEffectStack => "frame.effectStack",
            PropertyPath::FrameFillEffectStack => "frame.fillEffectStack",
            PropertyPath::FrameStrokeEffectStack => "frame.strokeEffectStack",
            PropertyPath::FrameContentEffectStack => "frame.contentEffectStack",
            PropertyPath::FrameAppearance => "frame.appearance",
            PropertyPath::FrameAppearanceLayer => "frame.appearanceLayer",
            PropertyPath::PageBounds => "page.bounds",
            PropertyPath::PageCanvasOrigin => "page.canvasOrigin",
            PropertyPath::FrameNonprinting => "frame.nonprinting",
            PropertyPath::FrameDropShadowMode => "frame.dropShadowMode",
            PropertyPath::FrameDropShadowXOffset => "frame.dropShadowXOffset",
            PropertyPath::FrameDropShadowYOffset => "frame.dropShadowYOffset",
            PropertyPath::FrameDropShadowSize => "frame.dropShadowSize",
            PropertyPath::FrameDropShadowOpacity => "frame.dropShadowOpacity",
            PropertyPath::FrameDropShadowColor => "frame.dropShadowColor",
            PropertyPath::CharacterFontFamily => "character.fontFamily",
            PropertyPath::CharacterFontStyle => "character.fontStyle",
            PropertyPath::CharacterKerningMethod => "character.kerningMethod",
            PropertyPath::CharacterCase => "character.case",
            PropertyPath::CharacterPosition => "character.position",
            PropertyPath::CharacterLanguage => "character.language",
            PropertyPath::CharacterBaselineShift => "character.baselineShift",
            PropertyPath::CharacterHorizontalScale => "character.horizontalScale",
            PropertyPath::CharacterVerticalScale => "character.verticalScale",
            PropertyPath::CharacterSkew => "character.skew",
            PropertyPath::CharacterUnderline => "character.underline",
            PropertyPath::CharacterStrikethru => "character.strikethru",
            PropertyPath::CharacterNoBreak => "character.noBreak",
            PropertyPath::CharacterLigatures => "character.ligatures",
            PropertyPath::CharacterOtfFeatures => "character.otfFeatures",
            PropertyPath::ParagraphLeftIndent => "paragraph.leftIndent",
            PropertyPath::ParagraphRightIndent => "paragraph.rightIndent",
            PropertyPath::ParagraphDropCapCharacters => "paragraph.dropCapCharacters",
            PropertyPath::ParagraphDropCapLines => "paragraph.dropCapLines",
            PropertyPath::ParagraphHyphenation => "paragraph.hyphenation",
            PropertyPath::ParagraphHyphenationZone => "paragraph.hyphenationZone",
            PropertyPath::ParagraphKeepLinesTogether => "paragraph.keepLinesTogether",
            PropertyPath::ParagraphKeepWithNext => "paragraph.keepWithNext",
            PropertyPath::ParagraphKeepAllLinesTogether => "paragraph.keepAllLinesTogether",
            PropertyPath::ParagraphKeepFirstLines => "paragraph.keepFirstLines",
            PropertyPath::ParagraphKeepLastLines => "paragraph.keepLastLines",
            PropertyPath::ParagraphStartParagraph => "paragraph.startParagraph",
            PropertyPath::ParagraphSpanColumnType => "paragraph.spanColumnType",
            PropertyPath::ParagraphSpanSplitColumnCount => "paragraph.spanSplitColumnCount",
            PropertyPath::ParagraphSpanColumnMinSpaceBefore => "paragraph.spanColumnMinSpaceBefore",
            PropertyPath::ParagraphSpanColumnMinSpaceAfter => "paragraph.spanColumnMinSpaceAfter",
            PropertyPath::ParagraphSplitColumnInsideGutter => "paragraph.splitColumnInsideGutter",
            PropertyPath::ParagraphSplitColumnOutsideGutter => "paragraph.splitColumnOutsideGutter",
            PropertyPath::ParagraphRuleAbove => "paragraph.ruleAbove",
            PropertyPath::ParagraphRuleBelow => "paragraph.ruleBelow",
            PropertyPath::ParagraphTabStops => "paragraph.tabStops",
            PropertyPath::ParagraphListType => "paragraph.listType",
            PropertyPath::ParagraphBulletCharacter => "paragraph.bulletCharacter",
            PropertyPath::ParagraphNumberingFormat => "paragraph.numberingFormat",
            PropertyPath::ParagraphBulletsTextAfter => "paragraph.bulletsTextAfter",
            PropertyPath::ParagraphNumberingExpression => "paragraph.numberingExpression",
            PropertyPath::ParagraphNumberingStartAt => "paragraph.numberingStartAt",
            PropertyPath::ParagraphNumberingContinue => "paragraph.numberingContinue",
            PropertyPath::ParagraphNumberingLevel => "paragraph.numberingLevel",
            PropertyPath::ParagraphNumberingApplyRestartPolicy => {
                "paragraph.numberingApplyRestartPolicy"
            }
            PropertyPath::ParagraphBulletsCharacterStyle => "paragraph.bulletsCharacterStyle",
            PropertyPath::ParagraphNumberingCharacterStyle => "paragraph.numberingCharacterStyle",
            PropertyPath::ParagraphComposer => "paragraph.composer",
            PropertyPath::ParagraphAutoLeading => "paragraph.autoLeading",
            PropertyPath::ParagraphSingleWordJustification => "paragraph.singleWordJustification",
            PropertyPath::ParagraphLastLineIndent => "paragraph.lastLineIndent",
            PropertyPath::ParagraphBalanceRaggedLines => "paragraph.balanceRaggedLines",
            // W0.3 — text-frame prefs.
            PropertyPath::TextFrameColumnCount => "textFrame.columnCount",
            PropertyPath::TextFrameColumnGutter => "textFrame.columnGutter",
            PropertyPath::TextFrameColumnBalance => "textFrame.columnBalance",
            PropertyPath::TextFrameVerticalJustification => "textFrame.verticalJustification",
            PropertyPath::TextFrameAutoSizing => "textFrame.autoSizing",
            PropertyPath::TextFrameFirstBaseline => "textFrame.firstBaseline",
            // W0.3 — text wrap.
            PropertyPath::TextWrapInvert => "frame.textWrapInvert",
            // W0.3 — frame fitting.
            PropertyPath::FrameFittingReferencePoint => "frame.fittingReferencePoint",
            PropertyPath::FrameAutoFit => "frame.autoFit",
            // W0.3 — stroke.
            PropertyPath::FrameStrokeType => "frame.strokeType",
            PropertyPath::FrameStrokeJoin => "frame.strokeJoin",
            PropertyPath::FrameStrokeMiterLimit => "frame.strokeMiterLimit",
            PropertyPath::FrameStrokeAlignment => "frame.strokeAlignment",
            PropertyPath::FrameStrokeGapColor => "frame.strokeGapColor",
            PropertyPath::FrameStrokeGapTint => "frame.strokeGapTint",
            PropertyPath::FrameStrokeDashArray => "frame.strokeDashArray",
            // W0.3 — corners.
            PropertyPath::FrameCornerOptionTopLeft => "frame.cornerOptionTopLeft",
            PropertyPath::FrameCornerOptionTopRight => "frame.cornerOptionTopRight",
            PropertyPath::FrameCornerOptionBottomLeft => "frame.cornerOptionBottomLeft",
            PropertyPath::FrameCornerOptionBottomRight => "frame.cornerOptionBottomRight",
            PropertyPath::FrameCornerRadiusTopLeft => "frame.cornerRadiusTopLeft",
            PropertyPath::FrameCornerRadiusTopRight => "frame.cornerRadiusTopRight",
            PropertyPath::FrameCornerRadiusBottomLeft => "frame.cornerRadiusBottomLeft",
            PropertyPath::FrameCornerRadiusBottomRight => "frame.cornerRadiusBottomRight",
            // W0.3 — transform decompose.
            PropertyPath::FrameRotationAngle => "frame.rotationAngle",
            PropertyPath::FrameScaleX => "frame.scaleX",
            PropertyPath::FrameScaleY => "frame.scaleY",
            PropertyPath::FrameFlipH => "frame.flipH",
            PropertyPath::FrameFlipV => "frame.flipV",
            // W0.3 — overprint.
            PropertyPath::FrameOverprintFill => "frame.overprintFill",
            PropertyPath::FrameOverprintStroke => "frame.overprintStroke",
            // W0.4 — transparency effects.
            PropertyPath::FrameInnerShadowEnabled => "frame.innerShadow",
            PropertyPath::FrameInnerShadowBlendMode => "frame.innerShadow.blendMode",
            PropertyPath::FrameInnerShadowColor => "frame.innerShadow.color",
            PropertyPath::FrameInnerShadowOpacity => "frame.innerShadow.opacity",
            PropertyPath::FrameInnerShadowAngle => "frame.innerShadow.angle",
            PropertyPath::FrameInnerShadowDistance => "frame.innerShadow.distance",
            PropertyPath::FrameInnerShadowSize => "frame.innerShadow.size",
            PropertyPath::FrameInnerShadowChoke => "frame.innerShadow.choke",
            PropertyPath::FrameInnerShadowNoise => "frame.innerShadow.noise",
            PropertyPath::FrameOuterGlowEnabled => "frame.outerGlow",
            PropertyPath::FrameOuterGlowBlendMode => "frame.outerGlow.blendMode",
            PropertyPath::FrameOuterGlowColor => "frame.outerGlow.color",
            PropertyPath::FrameOuterGlowOpacity => "frame.outerGlow.opacity",
            PropertyPath::FrameOuterGlowSpread => "frame.outerGlow.spread",
            PropertyPath::FrameOuterGlowSize => "frame.outerGlow.size",
            PropertyPath::FrameOuterGlowNoise => "frame.outerGlow.noise",
            PropertyPath::FrameInnerGlowEnabled => "frame.innerGlow",
            PropertyPath::FrameInnerGlowBlendMode => "frame.innerGlow.blendMode",
            PropertyPath::FrameInnerGlowColor => "frame.innerGlow.color",
            PropertyPath::FrameInnerGlowOpacity => "frame.innerGlow.opacity",
            PropertyPath::FrameInnerGlowChoke => "frame.innerGlow.choke",
            PropertyPath::FrameInnerGlowSize => "frame.innerGlow.size",
            PropertyPath::FrameInnerGlowSource => "frame.innerGlow.source",
            PropertyPath::FrameInnerGlowNoise => "frame.innerGlow.noise",
            PropertyPath::FrameBevelEnabled => "frame.bevel",
            PropertyPath::FrameBevelStyle => "frame.bevel.style",
            PropertyPath::FrameBevelTechnique => "frame.bevel.technique",
            PropertyPath::FrameBevelDepth => "frame.bevel.depth",
            PropertyPath::FrameBevelDirection => "frame.bevel.direction",
            PropertyPath::FrameBevelSize => "frame.bevel.size",
            PropertyPath::FrameBevelSoften => "frame.bevel.soften",
            PropertyPath::FrameBevelAngle => "frame.bevel.angle",
            PropertyPath::FrameBevelAltitude => "frame.bevel.altitude",
            PropertyPath::FrameBevelHighlightColor => "frame.bevel.highlightColor",
            PropertyPath::FrameBevelShadowColor => "frame.bevel.shadowColor",
            PropertyPath::FrameBevelHighlightOpacity => "frame.bevel.highlightOpacity",
            PropertyPath::FrameBevelShadowOpacity => "frame.bevel.shadowOpacity",
            PropertyPath::FrameSatinEnabled => "frame.satin",
            PropertyPath::FrameSatinBlendMode => "frame.satin.blendMode",
            PropertyPath::FrameSatinColor => "frame.satin.color",
            PropertyPath::FrameSatinOpacity => "frame.satin.opacity",
            PropertyPath::FrameSatinAngle => "frame.satin.angle",
            PropertyPath::FrameSatinDistance => "frame.satin.distance",
            PropertyPath::FrameSatinSize => "frame.satin.size",
            PropertyPath::FrameSatinInvert => "frame.satin.invert",
            PropertyPath::FrameFeatherEnabled => "frame.feather",
            PropertyPath::FrameFeatherWidth => "frame.feather.width",
            PropertyPath::FrameFeatherCornerType => "frame.feather.cornerType",
            PropertyPath::FrameFeatherNoise => "frame.feather.noise",
            PropertyPath::FrameFeatherChoke => "frame.feather.choke",
            PropertyPath::FrameDirectionalFeatherEnabled => "frame.directionalFeather",
            PropertyPath::FrameDirectionalFeatherLeftWidth => "frame.directionalFeather.leftWidth",
            PropertyPath::FrameDirectionalFeatherRightWidth => {
                "frame.directionalFeather.rightWidth"
            }
            PropertyPath::FrameDirectionalFeatherTopWidth => "frame.directionalFeather.topWidth",
            PropertyPath::FrameDirectionalFeatherBottomWidth => {
                "frame.directionalFeather.bottomWidth"
            }
            PropertyPath::FrameDirectionalFeatherAngle => "frame.directionalFeather.angle",
            PropertyPath::FrameDirectionalFeatherNoise => "frame.directionalFeather.noise",
            PropertyPath::FrameDirectionalFeatherChoke => "frame.directionalFeather.choke",
            PropertyPath::FrameBlendMode => "frame.blendMode",
            PropertyPath::NextTextFrame => "textFrame.nextTextFrame",
            PropertyPath::PreviousTextFrame => "textFrame.previousTextFrame",
            // W3.A1 — table cell properties.
            PropertyPath::CellFillColor => "cell.fillColor",
            PropertyPath::CellFillTint => "cell.fillTint",
            PropertyPath::CellInsetTop => "cell.insetTop",
            PropertyPath::CellInsetLeft => "cell.insetLeft",
            PropertyPath::CellInsetBottom => "cell.insetBottom",
            PropertyPath::CellInsetRight => "cell.insetRight",
            PropertyPath::CellVerticalJustification => "cell.verticalJustification",
            // W1.11b — per-cell edge strokes.
            PropertyPath::CellTopEdgeStrokeColor => "cell.topEdgeStrokeColor",
            PropertyPath::CellTopEdgeStrokeWeight => "cell.topEdgeStrokeWeight",
            PropertyPath::CellTopEdgeStrokeTint => "cell.topEdgeStrokeTint",
            PropertyPath::CellBottomEdgeStrokeColor => "cell.bottomEdgeStrokeColor",
            PropertyPath::CellBottomEdgeStrokeWeight => "cell.bottomEdgeStrokeWeight",
            PropertyPath::CellBottomEdgeStrokeTint => "cell.bottomEdgeStrokeTint",
            PropertyPath::CellLeftEdgeStrokeColor => "cell.leftEdgeStrokeColor",
            PropertyPath::CellLeftEdgeStrokeWeight => "cell.leftEdgeStrokeWeight",
            PropertyPath::CellLeftEdgeStrokeTint => "cell.leftEdgeStrokeTint",
            PropertyPath::CellRightEdgeStrokeColor => "cell.rightEdgeStrokeColor",
            PropertyPath::CellRightEdgeStrokeWeight => "cell.rightEdgeStrokeWeight",
            PropertyPath::CellRightEdgeStrokeTint => "cell.rightEdgeStrokeTint",
            PropertyPath::RowStartRow => "row.startRow",
            PropertyPath::RowKeepWithNext => "row.keepWithNext",
            // Aftercare-A — table dimensions (read-only).
            PropertyPath::TableRowCount => "table.rowCount",
            PropertyPath::TableColumnCount => "table.columnCount",
            PropertyPath::TableHeaderRowCount => "table.headerRowCount",
            PropertyPath::TableFooterRowCount => "table.footerRowCount",
            PropertyPath::PluginMetadata => "plugin.metadata",
            PropertyPath::AnchoredPosition => "anchored.position",
            PropertyPath::AnchorPoint => "anchored.anchorPoint",
            PropertyPath::AnchoredXOffset => "anchored.xOffset",
            PropertyPath::AnchoredYOffset => "anchored.yOffset",
            PropertyPath::AnchoredHorizontalReference => "anchored.horizontalReference",
            PropertyPath::AnchoredVerticalReference => "anchored.verticalReference",
            PropertyPath::AnchoredHorizontalAlignment => "anchored.horizontalAlignment",
            PropertyPath::AnchoredVerticalAlignment => "anchored.verticalAlignment",
            PropertyPath::AnchoredSpineRelative => "anchored.spineRelative",
            PropertyPath::AnchoredLockPosition => "anchored.lockPosition",
            // W2.5 — element-level visibility / lock.
            PropertyPath::ElementVisible => "element.visible",
            PropertyPath::ElementLocked => "element.locked",
            // v43 batch — stroke line ends (arrowheads).
            PropertyPath::FrameStrokeStartArrowhead => "frame.strokeStartArrowhead",
            PropertyPath::FrameStrokeEndArrowhead => "frame.strokeEndArrowhead",
            PropertyPath::PageMarginTop => "page.marginTop",
            PropertyPath::PageMarginBottom => "page.marginBottom",
            PropertyPath::PageMarginLeft => "page.marginLeft",
            PropertyPath::PageMarginRight => "page.marginRight",
            PropertyPath::PageColumnCount => "page.columnCount",
            PropertyPath::PageColumnGutter => "page.columnGutter",
            PropertyPath::DocumentBleedTop => "document.bleedTop",
            PropertyPath::DocumentBleedBottom => "document.bleedBottom",
            PropertyPath::DocumentBleedInsideOrLeft => "document.bleedInsideOrLeft",
            PropertyPath::DocumentBleedOutsideOrRight => "document.bleedOutsideOrRight",
            PropertyPath::DocumentSlugTop => "document.slugTop",
            PropertyPath::DocumentSlugBottom => "document.slugBottom",
            PropertyPath::DocumentSlugInsideOrLeft => "document.slugInsideOrLeft",
            PropertyPath::DocumentSlugRightOrOutside => "document.slugRightOrOutside",
            PropertyPath::TextVariableName => "textVariable.name",
            PropertyPath::TextVariableType => "textVariable.type",
            PropertyPath::TextVariableContents => "textVariable.contents",
            PropertyPath::TextVariableTextBefore => "textVariable.textBefore",
            PropertyPath::TextVariableTextAfter => "textVariable.textAfter",
            PropertyPath::TextVariableDateFormat => "textVariable.dateFormat",
            PropertyPath::ObjectStyleStrokeTint => "objectStyle.strokeTint",
            PropertyPath::ObjectStyleCornerRadius => "objectStyle.cornerRadius",
            PropertyPath::ObjectStyleCornerOption => "objectStyle.cornerOption",
            PropertyPath::CellStyleRotationAngle => "cellStyle.rotationAngle",
            PropertyPath::TableStyleHeaderRegionCellStyle => "tableStyle.headerRegionCellStyle",
            PropertyPath::TableStyleBodyRegionCellStyle => "tableStyle.bodyRegionCellStyle",
            PropertyPath::TableStyleFooterRegionCellStyle => "tableStyle.footerRegionCellStyle",
            PropertyPath::TableStyleLeftColumnRegionCellStyle => {
                "tableStyle.leftColumnRegionCellStyle"
            }
            PropertyPath::TableStyleRightColumnRegionCellStyle => {
                "tableStyle.rightColumnRegionCellStyle"
            }
            PropertyPath::TableStyleTopBorderStrokeColor => "tableStyle.topBorderStrokeColor",
            PropertyPath::TableStyleTopBorderStrokeWeight => "tableStyle.topBorderStrokeWeight",
            PropertyPath::TableStyleBottomBorderStrokeColor => "tableStyle.bottomBorderStrokeColor",
            PropertyPath::TableStyleBottomBorderStrokeWeight => {
                "tableStyle.bottomBorderStrokeWeight"
            }
            PropertyPath::TableStyleLeftBorderStrokeColor => "tableStyle.leftBorderStrokeColor",
            PropertyPath::TableStyleLeftBorderStrokeWeight => "tableStyle.leftBorderStrokeWeight",
            PropertyPath::TableStyleRightBorderStrokeColor => "tableStyle.rightBorderStrokeColor",
            PropertyPath::TableStyleRightBorderStrokeWeight => "tableStyle.rightBorderStrokeWeight",
            PropertyPath::TableStyleAlternatingFills => "tableStyle.alternatingFills",
            PropertyPath::TableStyleStartRowFillColor => "tableStyle.startRowFillColor",
            PropertyPath::TableStyleStartRowFillCount => "tableStyle.startRowFillCount",
            PropertyPath::TableStyleStartRowFillTint => "tableStyle.startRowFillTint",
            PropertyPath::TableStyleEndRowFillColor => "tableStyle.endRowFillColor",
            PropertyPath::TableStyleEndRowFillCount => "tableStyle.endRowFillCount",
            PropertyPath::TableStyleEndRowFillTint => "tableStyle.endRowFillTint",
            PropertyPath::ItemName => "item.name",
            PropertyPath::FrameFillOpacity => "frame.fillOpacity",
            PropertyPath::FrameFillBlendMode => "frame.fillBlendMode",
            PropertyPath::FrameStrokeOpacity => "frame.strokeOpacity",
            PropertyPath::FrameStrokeBlendMode => "frame.strokeBlendMode",
            PropertyPath::FrameContentOpacity => "frame.contentOpacity",
            PropertyPath::FrameContentBlendMode => "frame.contentBlendMode",
            PropertyPath::GroupIsolateBlending => "group.isolateBlending",
            PropertyPath::GroupKnockout => "group.knockout",
            PropertyPath::GroupClip => "group.clip",
            PropertyPath::GroupEffectStack => "group.effectStack",
            PropertyPath::SymbolInstanceTint => "symbolInstance.tint",
            PropertyPath::SymbolInstanceNineSlice => "symbolInstance.nineSlice",
            PropertyPath::SymbolInstanceSymbol => "symbolInstance.symbol",
            PropertyPath::FrameDropShadowBlendMode => "frame.dropShadowBlendMode",
            PropertyPath::FrameDropShadowSpread => "frame.dropShadowSpread",
            PropertyPath::FrameDropShadowNoise => "frame.dropShadowNoise",
            PropertyPath::FrameDropShadowKnockedOut => "frame.dropShadowKnockedOut",
            PropertyPath::FrameDropShadowUseGlobalLight => "frame.dropShadowUseGlobalLight",
            PropertyPath::DocumentGlobalLightAngle => "document.globalLightAngle",
            PropertyPath::DocumentGlobalLightAltitude => "document.globalLightAltitude",
            PropertyPath::DocumentFootnoteNumberingStyle => "document.footnoteNumberingStyle",
            PropertyPath::DocumentFootnoteStartAt => "document.footnoteStartAt",
            PropertyPath::DocumentFootnoteRestartNumbering => "document.footnoteRestartNumbering",
            PropertyPath::DocumentFootnotePrefix => "document.footnotePrefix",
            PropertyPath::DocumentFootnoteSuffix => "document.footnoteSuffix",
            PropertyPath::DocumentFootnoteShowPrefixSuffix => "document.footnoteShowPrefixSuffix",
            PropertyPath::DocumentFootnoteEnableStraddling => "document.footnoteEnableStraddling",
            PropertyPath::DocumentFootnoteNoSplitting => "document.footnoteNoSplitting",
            PropertyPath::DocumentFootnoteSpaceBetween => "document.footnoteSpaceBetween",
            PropertyPath::DocumentFootnoteSpacer => "document.footnoteSpacer",
            PropertyPath::DocumentFootnoteRuleOn => "document.footnoteRuleOn",
            PropertyPath::DocumentFootnoteContinuingRuleOn => "document.footnoteContinuingRuleOn",
            PropertyPath::FramePdfPage => "frame.pdfPage",
            PropertyPath::FrameFillRule => "frame.fillRule",
            PropertyPath::FrameImageAdjustments => "frame.imageAdjustments",
            PropertyPath::FrameMedia => "frame.media",
            PropertyPath::CharacterHighlightColor => "character.highlightColor",
            PropertyPath::CharacterHidden => "character.hidden",
            PropertyPath::CharacterUnderlineType => "character.underlineType",
            PropertyPath::CharacterUnderlineColor => "character.underlineColor",
            PropertyPath::CharacterDoubleStrikethrough => "character.doubleStrikethrough",
            PropertyPath::ParagraphShadingOn => "paragraph.shadingOn",
            PropertyPath::ParagraphShadingColor => "paragraph.shadingColor",
            PropertyPath::ParagraphShadingTint => "paragraph.shadingTint",
            PropertyPath::ParagraphBorderOn => "paragraph.borderOn",
            PropertyPath::ParagraphBorderColor => "paragraph.borderColor",
            PropertyPath::ParagraphBorderWeight => "paragraph.borderWeight",
            PropertyPath::DocumentShowHiddenText => "document.showHiddenText",
            PropertyPath::FrameGradientFillStart => "frame.gradientFillStart",
            PropertyPath::DocumentShowFieldCodes => "document.showFieldCodes",
            PropertyPath::DocumentTrackChanges => "document.trackChanges",
            PropertyPath::DocumentTrackChangesAuthor => "document.trackChangesAuthor",
            PropertyPath::DocumentMarkupView => "document.markupView",
            PropertyPath::FrameShapeSides => "frame.shapeSides",
            PropertyPath::FrameShapeStarInset => "frame.shapeStarInset",
            PropertyPath::FrameShapePieStart => "frame.shapePieStart",
            PropertyPath::FrameShapePieEnd => "frame.shapePieEnd",
            PropertyPath::FrameShapePreset => "frame.shapePreset",
            PropertyPath::FrameShapePresetAdjust => "frame.shapePresetAdjust",
            PropertyPath::FrameShapePresetHandle => "frame.shapePresetHandle",
            PropertyPath::FrameShapePresetText => "frame.shapePresetText",
            PropertyPath::FrameStrokeStartOfficeHead => "frame.strokeStartOfficeHead",
            PropertyPath::FrameStrokeEndOfficeHead => "frame.strokeEndOfficeHead",
            PropertyPath::ParagraphDirection => "paragraph.direction",
            PropertyPath::CharacterDirection => "character.direction",
            PropertyPath::CharacterEastAsianFont => "character.eastAsianFont",
            PropertyPath::CharacterComplexFont => "character.complexFont",
            PropertyPath::CharacterComplexFontSize => "character.complexFontSize",
            PropertyPath::CharacterComplexBold => "character.complexBold",
            PropertyPath::CharacterComplexItalic => "character.complexItalic",
            PropertyPath::CharacterComplexScript => "character.complexScript",
            PropertyPath::CharacterFontHint => "character.fontHint",
            PropertyPath::CharacterContentControl => "character.contentControl",
            PropertyPath::FrameGradientStrokeMode => "frame.gradientStrokeMode",
            PropertyPath::FrameFillMesh => "frame.fillMesh",
            PropertyPath::FramePatternTransform => "frame.patternTransform",
        }
    }
}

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

/// Editor-ops — wire mirror of `paged_model::GradientFeatherStop`
/// (the AST type predates `PartialEq`/`Tsify`; the mirror keeps the
/// op wire-shaped, the `PathAnchorSpec` precedent).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientFeatherStopSpec {
    #[serde(default)]
    pub stop_color: Option<String>,
    pub location_pct: f32,
    pub alpha_pct: f32,
    #[serde(default)]
    pub midpoint_pct: f32,
}

/// Editor-ops — wire mirror of `paged_model::GradientFeatherParams`.
/// Whole-struct authoring (kind + axis + stop LIST change together;
/// `Value` has no generic list form, so the drop-shadow per-field
/// shape doesn't fit). The renderer already draws this effect; only
/// authoring was missing. `stop_color` round-trips faithfully but the
/// rasterizer currently consumes `alpha_pct` only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientFeatherSpec {
    /// `"Linear"` or `"Radial"`.
    #[serde(default)]
    pub gradient_type: Option<String>,
    #[serde(default)]
    pub start_point: Option<[f32; 2]>,
    #[serde(default)]
    pub end_point: Option<[f32; 2]>,
    #[serde(default)]
    pub angle_deg: Option<f32>,
    #[serde(default)]
    pub stops: Vec<GradientFeatherStopSpec>,
}

impl GradientFeatherSpec {
    pub fn from_parse(p: &paged_model::GradientFeatherParams) -> Self {
        Self {
            gradient_type: p.gradient_type.clone(),
            start_point: p.start_point.map(|(x, y)| [x, y]),
            end_point: p.end_point.map(|(x, y)| [x, y]),
            angle_deg: p.angle_deg,
            stops: p
                .stops
                .iter()
                .map(|s| GradientFeatherStopSpec {
                    stop_color: s.stop_color.clone(),
                    location_pct: s.location_pct,
                    alpha_pct: s.alpha_pct,
                    midpoint_pct: s.midpoint_pct,
                })
                .collect(),
        }
    }
    pub fn to_parse(&self) -> paged_model::GradientFeatherParams {
        paged_model::GradientFeatherParams {
            gradient_type: self.gradient_type.clone(),
            start_point: self.start_point.map(|[x, y]| (x, y)),
            end_point: self.end_point.map(|[x, y]| (x, y)),
            angle_deg: self.angle_deg,
            stops: self
                .stops
                .iter()
                .map(|s| paged_model::GradientFeatherStop {
                    stop_color: s.stop_color.clone(),
                    location_pct: s.location_pct,
                    alpha_pct: s.alpha_pct,
                    midpoint_pct: s.midpoint_pct,
                })
                .collect(),
            ..Default::default()
        }
    }
}

/// Engine ADR 1008 — an effect kind on the stack: InDesign's nine, then
/// the stack-only ones, then (engine ADR 1042) the live vector effects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum EffectKind {
    DropShadow,
    InnerShadow,
    OuterGlow,
    InnerGlow,
    BevelEmboss,
    Satin,
    Feather,
    DirectionalFeather,
    GradientFeather,
    GaussianBlur,
    OutlineStroke,
    ColorOverlay,
    GradientOverlay,
    Reflection,
    SoftEdge,
    Noise,
    ColorAdjust,
    // Engine ADR 1099 — a layer style's raster pattern over the shape.
    PatternOverlay,
    // Engine ADR 1042 — the live vector effects.
    Roughen,
    ZigZag,
    PuckerBloat,
    Twist,
    Tweak,
    TransformCopies,
    FreeDistort,
    Warp,
    OffsetPath,
    OutlinePath,
    RoundCorners,
    Scribble,
    ConvertToShape,
    Pathfinder,
    // Envelope Distort (draw ADR 367): a Bézier patch mesh.
    Envelope,
    // Engine ADR 1053 — the stroke styles.
    WidthProfile,
    Brush,
}

impl EffectKind {
    pub const ALL: [EffectKind; 35] = [
        EffectKind::DropShadow,
        EffectKind::InnerShadow,
        EffectKind::OuterGlow,
        EffectKind::InnerGlow,
        EffectKind::BevelEmboss,
        EffectKind::Satin,
        EffectKind::Feather,
        EffectKind::DirectionalFeather,
        EffectKind::GradientFeather,
        EffectKind::GaussianBlur,
        EffectKind::OutlineStroke,
        EffectKind::ColorOverlay,
        EffectKind::GradientOverlay,
        EffectKind::Reflection,
        EffectKind::SoftEdge,
        EffectKind::Noise,
        EffectKind::ColorAdjust,
        EffectKind::PatternOverlay,
        EffectKind::Roughen,
        EffectKind::ZigZag,
        EffectKind::PuckerBloat,
        EffectKind::Twist,
        EffectKind::Tweak,
        EffectKind::TransformCopies,
        EffectKind::FreeDistort,
        EffectKind::Warp,
        EffectKind::OffsetPath,
        EffectKind::OutlinePath,
        EffectKind::RoundCorners,
        EffectKind::Scribble,
        EffectKind::ConvertToShape,
        EffectKind::Pathfinder,
        EffectKind::Envelope,
        EffectKind::WidthProfile,
        EffectKind::Brush,
    ];

    fn indesign(self) -> Option<paged_model::effect_stack::IndesignEffect> {
        use paged_model::effect_stack::IndesignEffect as I;
        Some(match self {
            EffectKind::DropShadow => I::DropShadow,
            EffectKind::InnerShadow => I::InnerShadow,
            EffectKind::OuterGlow => I::OuterGlow,
            EffectKind::InnerGlow => I::InnerGlow,
            EffectKind::BevelEmboss => I::BevelEmboss,
            EffectKind::Satin => I::Satin,
            EffectKind::Feather => I::Feather,
            EffectKind::DirectionalFeather => I::DirectionalFeather,
            EffectKind::GradientFeather => I::GradientFeather,
            _ => return None,
        })
    }

    /// The kind's serialised (camelCase) name.
    pub fn name(self) -> &'static str {
        match self {
            EffectKind::DropShadow => "dropShadow",
            EffectKind::InnerShadow => "innerShadow",
            EffectKind::OuterGlow => "outerGlow",
            EffectKind::InnerGlow => "innerGlow",
            EffectKind::BevelEmboss => "bevelEmboss",
            EffectKind::Satin => "satin",
            EffectKind::Feather => "feather",
            EffectKind::DirectionalFeather => "directionalFeather",
            EffectKind::GradientFeather => "gradientFeather",
            EffectKind::GaussianBlur => "gaussianBlur",
            EffectKind::OutlineStroke => "outlineStroke",
            EffectKind::ColorOverlay => "colorOverlay",
            EffectKind::GradientOverlay => "gradientOverlay",
            EffectKind::Reflection => "reflection",
            EffectKind::SoftEdge => "softEdge",
            EffectKind::Noise => "noise",
            EffectKind::ColorAdjust => "colorAdjust",
            EffectKind::PatternOverlay => "patternOverlay",
            EffectKind::Roughen => "roughen",
            EffectKind::ZigZag => "zigZag",
            EffectKind::PuckerBloat => "puckerBloat",
            EffectKind::Twist => "twist",
            EffectKind::Tweak => "tweak",
            EffectKind::TransformCopies => "transformCopies",
            EffectKind::FreeDistort => "freeDistort",
            EffectKind::Warp => "warp",
            EffectKind::OffsetPath => "offsetPath",
            EffectKind::OutlinePath => "outlinePath",
            EffectKind::RoundCorners => "roundCorners",
            EffectKind::Scribble => "scribble",
            EffectKind::ConvertToShape => "convertToShape",
            EffectKind::Pathfinder => "pathfinder",
            EffectKind::Envelope => "envelope",
            EffectKind::WidthProfile => "widthProfile",
            EffectKind::Brush => "brush",
        }
    }

    fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.name() == name)
    }
}

/// Engine ADR 1008 — one entry of an effect stack on the wire. Every
/// entry has `kind`, `enabled`, and — for a stack-only kind — `blendMode`
/// and `opacityPct`. The parameter fields are flat and optional; each
/// kind reads its own and an absent one takes the kind's default:
///
/// | kind | fields |
/// | --- | --- |
/// | `gaussianBlur` | `radiusPt` (σ, pt) |
/// | `outlineStroke` | `sizePt`, `position` (`Outside` / `Inside` / `Center`), `color` |
/// | `colorOverlay` | `color` |
/// | `gradientOverlay` | `gradient`, `angleDeg`, `reverse` |
/// | `reflection` | `distancePt`, `sizePct`, `startOpacityPct`, `endOpacityPct`, `blurPt` |
/// | `softEdge` | `sizePt` |
/// | `noise` | `amountPct`, `monochromatic` |
/// | `colorAdjust` | `brightness`, `contrast`, `saturation` (−100..100), `hueDeg` |
/// | `patternOverlay` | — (engine ADR 1099: a layer style's; its pattern stays on the model) |
///
/// Engine ADR 1099 — an entry drawn by the layer-style convention keeps
/// what this form cannot carry (the convention, a further instance's
/// parameters, a gradient overlay's or stroke's layer-style fill, a pattern
/// overlay's pattern) from the same occurrence of its kind on the stack it
/// replaces.
///
/// The live vector effects (engine ADR 1042) and their fields:
///
/// | kind | fields |
/// | --- | --- |
/// | `roughen` | `size`, `relative`, `detailPerInch`, `smooth`, `seed` |
/// | `zigZag` | `size`, `relative`, `ridges`, `smooth` |
/// | `puckerBloat` | `amountPct` (−200..200; positive bloats) |
/// | `twist` | `angleDeg` |
/// | `tweak` | `amountH`, `amountV`, `relative`, `anchors`, `inHandles`, `outHandles`, `seed` |
/// | `transformCopies` | `scaleHPct`, `scaleVPct`, `moveH`, `moveV`, `rotateDeg`, `reflectX`, `reflectY`, `copies`, `origin` |
/// | `freeDistort` | `corners` (four `[x, y]` in the box's unit square) |
/// | `warp` | `style`, `horizontal`, `bendPct`, `distortHPct`, `distortVPct` |
/// | `offsetPath` | `offset`, `join`, `miterLimit` |
/// | `outlinePath` | — (the item's own stroke) |
/// | `roundCorners` | `radius` |
/// | `scribble` | `angleDeg`, `pathOverlap`, `pathOverlapVariation`, `strokeWidth`, `curvinessPct`, `curvinessVariationPct`, `spacing`, `spacingVariation`, `seed` |
/// | `convertToShape` | `shape`, `relative`, `extraWidth`, `extraHeight`, `width`, `height`, `cornerRadius` |
/// | `pathfinder` | `op` (on a group's stack only) |
/// | `envelope` | `rows`, `columns`, `mesh` (the patches' control net, `(3·rows+1) × (3·columns+1)` `[x, y]` in the box's unit square, row-major) |
///
/// The stroke styles (engine ADR 1053), on a page item's object stack
/// only:
///
/// | kind | fields |
/// | --- | --- |
/// | `widthProfile` | `widthPoints` (`[t, width]`: arc-length fraction 0..1, width × the stroke weight) |
/// | `brush` | `brushType` (`art` / `scatter` / `pattern` / `bristle`), `artNodes` (`[x, y, inX, inY, outX, outY]` in the brush frame), `artStarts`, `artClosed`, `scalePct`, `spacingPct`, `scatterPct`, `rotateDeg`, `rotateVariationDeg`, `sizeMinPct`, `flipAlong`, `flipAcross`, `tileAspect`, `bristles`, `bristleThicknessPct`, `seed` |
///
/// InDesign's kinds carry no parameters here: theirs are the per-field
/// paths (`frameInnerShadowSize`, …), and the stack keeps them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct EffectEntrySpec {
    pub kind: EffectKind,
    #[serde(default = "spec_true")]
    pub enabled: bool,
    #[serde(default)]
    pub blend_mode: Option<String>,
    #[serde(default)]
    pub opacity_pct: Option<f32>,
    #[serde(default)]
    pub radius_pt: Option<f32>,
    #[serde(default)]
    pub size_pt: Option<f32>,
    #[serde(default)]
    pub position: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub gradient: Option<String>,
    #[serde(default)]
    pub angle_deg: Option<f32>,
    #[serde(default)]
    pub reverse: Option<bool>,
    #[serde(default)]
    pub distance_pt: Option<f32>,
    #[serde(default)]
    pub size_pct: Option<f32>,
    #[serde(default)]
    pub start_opacity_pct: Option<f32>,
    #[serde(default)]
    pub end_opacity_pct: Option<f32>,
    #[serde(default)]
    pub blur_pt: Option<f32>,
    #[serde(default)]
    pub amount_pct: Option<f32>,
    #[serde(default)]
    pub monochromatic: Option<bool>,
    #[serde(default)]
    pub brightness: Option<f32>,
    #[serde(default)]
    pub contrast: Option<f32>,
    #[serde(default)]
    pub saturation: Option<f32>,
    #[serde(default)]
    pub hue_deg: Option<f32>,
    // Engine ADR 1042 — the vector effects' parameters (see
    // `vector_effect_spec` for which kind reads which).
    #[serde(default)]
    pub size: Option<f32>,
    #[serde(default)]
    pub relative: Option<bool>,
    #[serde(default)]
    pub detail_per_inch: Option<f32>,
    #[serde(default)]
    pub smooth: Option<bool>,
    #[serde(default)]
    pub seed: Option<u32>,
    #[serde(default)]
    pub ridges: Option<u32>,
    #[serde(default)]
    pub amount_h: Option<f32>,
    #[serde(default)]
    pub amount_v: Option<f32>,
    #[serde(default)]
    pub anchors: Option<bool>,
    #[serde(default)]
    pub in_handles: Option<bool>,
    #[serde(default)]
    pub out_handles: Option<bool>,
    #[serde(default)]
    pub scale_h_pct: Option<f32>,
    #[serde(default)]
    pub scale_v_pct: Option<f32>,
    #[serde(default)]
    pub move_h: Option<f32>,
    #[serde(default)]
    pub move_v: Option<f32>,
    #[serde(default)]
    pub rotate_deg: Option<f32>,
    #[serde(default)]
    pub reflect_x: Option<bool>,
    #[serde(default)]
    pub reflect_y: Option<bool>,
    #[serde(default)]
    pub copies: Option<u32>,
    #[serde(default)]
    pub origin: Option<String>,
    #[serde(default)]
    pub corners: Option<Vec<[f32; 2]>>,
    #[serde(default)]
    pub style: Option<String>,
    #[serde(default)]
    pub horizontal: Option<bool>,
    #[serde(default)]
    pub bend_pct: Option<f32>,
    #[serde(default)]
    pub distort_h_pct: Option<f32>,
    #[serde(default)]
    pub distort_v_pct: Option<f32>,
    #[serde(default)]
    pub offset: Option<f32>,
    #[serde(default)]
    pub join: Option<String>,
    #[serde(default)]
    pub miter_limit: Option<f32>,
    #[serde(default)]
    pub radius: Option<f32>,
    #[serde(default)]
    pub path_overlap: Option<f32>,
    #[serde(default)]
    pub path_overlap_variation: Option<f32>,
    #[serde(default)]
    pub stroke_width: Option<f32>,
    #[serde(default)]
    pub curviness_pct: Option<f32>,
    #[serde(default)]
    pub curviness_variation_pct: Option<f32>,
    #[serde(default)]
    pub spacing: Option<f32>,
    #[serde(default)]
    pub spacing_variation: Option<f32>,
    #[serde(default)]
    pub shape: Option<String>,
    #[serde(default)]
    pub extra_width: Option<f32>,
    #[serde(default)]
    pub extra_height: Option<f32>,
    #[serde(default)]
    pub width: Option<f32>,
    #[serde(default)]
    pub height: Option<f32>,
    #[serde(default)]
    pub corner_radius: Option<f32>,
    #[serde(default)]
    pub op: Option<String>,
    // Engine ADR 1053 — the stroke styles' parameters.
    #[serde(default)]
    pub width_points: Option<Vec<[f32; 2]>>,
    #[serde(default)]
    pub brush_type: Option<String>,
    #[serde(default)]
    pub art_nodes: Option<Vec<[f32; 6]>>,
    #[serde(default)]
    pub art_starts: Option<Vec<u32>>,
    #[serde(default)]
    pub art_closed: Option<Vec<bool>>,
    #[serde(default)]
    pub scale_pct: Option<f32>,
    #[serde(default)]
    pub spacing_pct: Option<f32>,
    #[serde(default)]
    pub scatter_pct: Option<f32>,
    #[serde(default)]
    pub rotate_variation_deg: Option<f32>,
    #[serde(default)]
    pub size_min_pct: Option<f32>,
    #[serde(default)]
    pub flip_along: Option<bool>,
    #[serde(default)]
    pub flip_across: Option<bool>,
    #[serde(default)]
    pub tile_aspect: Option<f32>,
    #[serde(default)]
    pub bristles: Option<u32>,
    #[serde(default)]
    pub bristle_thickness_pct: Option<f32>,
    #[serde(default)]
    pub rows: Option<u32>,
    #[serde(default)]
    pub columns: Option<u32>,
    #[serde(default)]
    pub mesh: Option<Vec<[f32; 2]>>,
}

/// Engine ADR 1008 — the wire value of a target's effect stack as the
/// user sees it: the stored stack, or the canonical one its slots say.
pub fn effect_stack_value(
    item: &dyn paged_model::effect_stack::EffectBearing,
    target: paged_model::effect_stack::EffectTarget,
) -> Value {
    Value::EffectStack {
        entries: item
            .effect_slots(target)
            .resolved()
            .iter()
            .map(EffectEntrySpec::from_model)
            .collect(),
        prev: None,
    }
}

fn spec_true() -> bool {
    true
}

impl EffectEntrySpec {
    /// A bare entry of `kind`, enabled, every parameter at its default.
    pub fn new(kind: EffectKind) -> Self {
        Self {
            kind,
            enabled: true,
            blend_mode: None,
            opacity_pct: None,
            radius_pt: None,
            size_pt: None,
            position: None,
            color: None,
            gradient: None,
            angle_deg: None,
            reverse: None,
            distance_pt: None,
            size_pct: None,
            start_opacity_pct: None,
            end_opacity_pct: None,
            blur_pt: None,
            amount_pct: None,
            monochromatic: None,
            brightness: None,
            contrast: None,
            saturation: None,
            hue_deg: None,
            size: None,
            relative: None,
            detail_per_inch: None,
            smooth: None,
            seed: None,
            ridges: None,
            amount_h: None,
            amount_v: None,
            anchors: None,
            in_handles: None,
            out_handles: None,
            scale_h_pct: None,
            scale_v_pct: None,
            move_h: None,
            move_v: None,
            rotate_deg: None,
            reflect_x: None,
            reflect_y: None,
            copies: None,
            origin: None,
            corners: None,
            style: None,
            horizontal: None,
            bend_pct: None,
            distort_h_pct: None,
            distort_v_pct: None,
            offset: None,
            join: None,
            miter_limit: None,
            radius: None,
            path_overlap: None,
            path_overlap_variation: None,
            stroke_width: None,
            curviness_pct: None,
            curviness_variation_pct: None,
            spacing: None,
            spacing_variation: None,
            shape: None,
            extra_width: None,
            extra_height: None,
            width: None,
            height: None,
            corner_radius: None,
            op: None,
            width_points: None,
            brush_type: None,
            art_nodes: None,
            art_starts: None,
            art_closed: None,
            scale_pct: None,
            spacing_pct: None,
            scatter_pct: None,
            rotate_variation_deg: None,
            size_min_pct: None,
            flip_along: None,
            flip_across: None,
            tile_aspect: None,
            bristles: None,
            bristle_thickness_pct: None,
            rows: None,
            columns: None,
            mesh: None,
        }
    }

    /// The wire form of a model entry. Every parameter of a stack-only
    /// kind is written out, so a reader sees the values in effect.
    pub fn from_model(e: &paged_model::effect_stack::EffectEntry) -> Self {
        use paged_model::effect_stack::{Effect, StrokePosition};
        let kind = EffectKind::from_name(e.effect.kind_name()).unwrap_or(EffectKind::GaussianBlur);
        let mut s = Self::new(kind);
        s.enabled = e.enabled;
        s.blend_mode = e.blend_mode.clone();
        s.opacity_pct = e.opacity_pct;
        match &e.effect {
            Effect::GaussianBlur(p) => s.radius_pt = Some(p.radius_pt),
            Effect::OutlineStroke(p) => {
                s.size_pt = Some(p.size_pt);
                s.position = Some(
                    match p.position {
                        StrokePosition::Outside => "Outside",
                        StrokePosition::Inside => "Inside",
                        StrokePosition::Center => "Center",
                    }
                    .to_string(),
                );
                s.color = p.color.clone();
            }
            Effect::ColorOverlay(p) => s.color = p.color.clone(),
            Effect::GradientOverlay(p) => {
                s.gradient = p.gradient.clone();
                s.angle_deg = p.angle_deg;
                s.reverse = Some(p.reverse);
            }
            Effect::Reflection(p) => {
                s.distance_pt = Some(p.distance_pt);
                s.size_pct = Some(p.size_pct);
                s.start_opacity_pct = Some(p.start_opacity_pct);
                s.end_opacity_pct = Some(p.end_opacity_pct);
                s.blur_pt = Some(p.blur_pt);
            }
            Effect::SoftEdge(p) => s.size_pt = Some(p.size_pt),
            Effect::Noise(p) => {
                s.amount_pct = Some(p.amount_pct);
                s.monochromatic = Some(p.monochromatic);
            }
            Effect::ColorAdjust(p) => {
                s.brightness = Some(p.brightness);
                s.contrast = Some(p.contrast);
                s.saturation = Some(p.saturation);
                s.hue_deg = Some(p.hue_deg);
            }
            other => s.vector_from_model(other),
        }
        s
    }

    /// The model entry, or why the spec is not one.
    pub fn to_model(&self) -> Result<paged_model::effect_stack::EffectEntry, String> {
        use paged_model::effect_stack::*;
        let finite = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            match v {
                Some(x) if !x.is_finite() => Err(format!("`{name}` must be a finite number")),
                _ => Ok(v),
            }
        };
        let pct = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            Ok(finite(name, v)?.map(|x| x.clamp(0.0, 100.0)))
        };
        let signed = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            Ok(finite(name, v)?.map(|x| x.clamp(-100.0, 100.0)))
        };
        let len = |name: &str, v: Option<f32>| -> Result<Option<f32>, String> {
            Ok(finite(name, v)?.map(|x| x.max(0.0)))
        };
        let effect = match self.kind.indesign() {
            Some(k) => Effect::slot(k),
            None => match self.kind {
                EffectKind::GaussianBlur => {
                    let d = GaussianBlurParams::default();
                    Effect::GaussianBlur(GaussianBlurParams {
                        radius_pt: len("radiusPt", self.radius_pt)?.unwrap_or(d.radius_pt),
                    })
                }
                EffectKind::OutlineStroke => {
                    let d = OutlineStrokeParams::default();
                    let position = match self.position.as_deref() {
                        None | Some("") | Some("Outside") => StrokePosition::Outside,
                        Some("Inside") => StrokePosition::Inside,
                        Some("Center") => StrokePosition::Center,
                        Some(other) => {
                            return Err(format!(
                                "`position` is `Outside`, `Inside` or `Center`, not `{other}`"
                            ))
                        }
                    };
                    Effect::OutlineStroke(OutlineStrokeParams {
                        size_pt: len("sizePt", self.size_pt)?.unwrap_or(d.size_pt),
                        position,
                        color: self.color.clone().filter(|c| !c.is_empty()),
                        ..Default::default()
                    })
                }
                EffectKind::ColorOverlay => Effect::ColorOverlay(ColorOverlayParams {
                    color: self.color.clone().filter(|c| !c.is_empty()),
                }),
                EffectKind::GradientOverlay => Effect::GradientOverlay(GradientOverlayParams {
                    gradient: self.gradient.clone().filter(|c| !c.is_empty()),
                    angle_deg: finite("angleDeg", self.angle_deg)?,
                    reverse: self.reverse.unwrap_or(false),
                    ..Default::default()
                }),
                EffectKind::Reflection => {
                    let d = ReflectionParams::default();
                    Effect::Reflection(ReflectionParams {
                        distance_pt: len("distancePt", self.distance_pt)?.unwrap_or(d.distance_pt),
                        size_pct: pct("sizePct", self.size_pct)?.unwrap_or(d.size_pct),
                        start_opacity_pct: pct("startOpacityPct", self.start_opacity_pct)?
                            .unwrap_or(d.start_opacity_pct),
                        end_opacity_pct: pct("endOpacityPct", self.end_opacity_pct)?
                            .unwrap_or(d.end_opacity_pct),
                        blur_pt: len("blurPt", self.blur_pt)?.unwrap_or(d.blur_pt),
                    })
                }
                EffectKind::SoftEdge => {
                    let d = SoftEdgeParams::default();
                    Effect::SoftEdge(SoftEdgeParams {
                        size_pt: len("sizePt", self.size_pt)?.unwrap_or(d.size_pt),
                    })
                }
                EffectKind::Noise => {
                    let d = NoiseParams::default();
                    Effect::Noise(NoiseParams {
                        amount_pct: pct("amountPct", self.amount_pct)?.unwrap_or(d.amount_pct),
                        monochromatic: self.monochromatic.unwrap_or(d.monochromatic),
                    })
                }
                EffectKind::ColorAdjust => Effect::ColorAdjust(ColorAdjustParams {
                    brightness: signed("brightness", self.brightness)?.unwrap_or(0.0),
                    contrast: signed("contrast", self.contrast)?.unwrap_or(0.0),
                    saturation: signed("saturation", self.saturation)?.unwrap_or(0.0),
                    hue_deg: finite("hueDeg", self.hue_deg)?
                        .map(|h| h.clamp(-180.0, 180.0))
                        .unwrap_or(0.0),
                }),
                // Its pattern is not on the wire: a rewritten stack keeps
                // the one the entry had (`carry_layer_style`).
                EffectKind::PatternOverlay => Effect::PatternOverlay(Default::default()),
                vector => self.vector_to_model(vector)?,
            },
        };
        let stack_only = self.kind.indesign().is_none();
        Ok(EffectEntry {
            enabled: self.enabled,
            blend_mode: if stack_only {
                self.blend_mode.clone().filter(|b| !b.is_empty())
            } else {
                None
            },
            opacity_pct: if stack_only {
                pct("opacityPct", self.opacity_pct)?
            } else {
                None
            },
            convention: None,
            effect,
        })
    }
}

/// W0.2 — wire mirror of `paged_model::ParagraphRule` (the
/// AST type predates `Tsify`; the mirror keeps the op wire-shaped,
/// the `GradientFeatherSpec` precedent). Carries every field the
/// parser models so the whole-struct `ParagraphRuleAbove` /
/// `ParagraphRuleBelow` paths round-trip a paragraph's rule verbatim.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphRuleSpec {
    #[serde(default)]
    pub on: Option<bool>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub tint: Option<f32>,
    #[serde(default)]
    pub weight: Option<f32>,
    #[serde(default)]
    pub offset: Option<f32>,
    #[serde(default)]
    pub left_indent: Option<f32>,
    #[serde(default)]
    pub right_indent: Option<f32>,
    #[serde(default)]
    pub width: Option<String>,
}

impl ParagraphRuleSpec {
    pub fn from_parse(p: &paged_model::ParagraphRule) -> Self {
        Self {
            on: p.on,
            color: p.color.clone(),
            tint: p.tint,
            weight: p.weight,
            offset: p.offset,
            left_indent: p.left_indent,
            right_indent: p.right_indent,
            width: p.width.clone(),
        }
    }
    pub fn to_parse(&self) -> paged_model::ParagraphRule {
        paged_model::ParagraphRule {
            on: self.on,
            color: self.color.clone(),
            tint: self.tint,
            weight: self.weight,
            offset: self.offset,
            left_indent: self.left_indent,
            right_indent: self.right_indent,
            width: self.width.clone(),
        }
    }
}

/// W0.2 — wire mirror of `paged_model::TabStop`. The `ParagraphTabStops`
/// path replaces the paragraph's whole `<TabList>` in one op; `Value`
/// has no per-element list-edit form, so the UI sends the full new
/// stop list (the gradient-feather stop-list precedent).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct TabStopSpec {
    pub position: f32,
    #[serde(default)]
    pub alignment: Option<String>,
    #[serde(default)]
    pub alignment_character: Option<String>,
    #[serde(default)]
    pub leader: Option<String>,
}

impl TabStopSpec {
    pub fn from_parse(t: &paged_model::TabStop) -> Self {
        Self {
            position: t.position,
            alignment: t.alignment.clone(),
            alignment_character: t.alignment_character.clone(),
            leader: t.leader.clone(),
        }
    }
    pub fn to_parse(&self) -> paged_model::TabStop {
        paged_model::TabStop {
            position: self.position,
            alignment: self.alignment.clone(),
            alignment_character: self.alignment_character.clone(),
            leader: self.leader.clone(),
        }
    }
}

/// W3.A1 — opaque JSON blob capturing a removed table row/column's
/// content for the `DeleteTable{Row,Column}` inverse. Carried on
/// `InsertTable{Row,Column} { restore }` so undo re-inserts the line
/// losslessly (within the v1 field set — see `TableCellSpec`).
///
/// A `String` rather than a typed wire struct because the parse-side
/// `TableRow` / `TableColumn` / `TableCell` are `Serialize`-only (no
/// `Deserialize` / `Tsify`); serialising the apply layer's own
/// `Deserialize`-able mirror to a string keeps the Op wire-shaped — the
/// `restore_spread_json` precedent on `InsertPage`. `None` on a forward
/// delete; the apply layer fills it on the inverse.
pub type TableLineRestoreJson = String;

// `Operation`'s Tsify names two types it cannot declare: the alias above
// (Tsify declares no aliases) and `paged_model::FlowGrowRule` (paged-model
// has no Tsify). Both are declared here so the wire declarations are closed.
#[wasm_bindgen::prelude::wasm_bindgen(typescript_custom_section)]
const TS_OPERATION_REFS: &'static str = r#"
export type TableLineRestoreJson = string;

export interface FlowGrowRule {
    max_pages?: number | null;
    copy_frame_options?: boolean;
    master?: string | null;
    first_master?: string | null;
    even_master?: string | null;
    section_start?: "newPage" | "oddPage" | "evenPage";
}
"#;

/// W3.A1 — `Deserialize`-able mirror of a `paged_model::TableCell`'s
/// structure and style (spans, insets, fill, per-edge strokes, applied
/// style, vertical justification), as the `DeleteTable{Row,Column}`
/// restore blob first carried a cell. It leaves out the cell's id and
/// its `paragraphs`, so a restore from it alone returns an empty cell;
/// the blob now carries the whole cell beside it
/// ([`RemovedTableLine::whole_cells`]) and this mirror decodes the blobs
/// written before that.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TableCellSpec {
    pub name: Option<String>,
    pub row_span: u32,
    pub column_span: u32,
    pub text_top_inset: f32,
    pub text_left_inset: f32,
    pub text_bottom_inset: f32,
    pub text_right_inset: f32,
    pub applied_cell_style: Option<String>,
    pub fill_color: Option<String>,
    pub vertical_justification: Option<String>,
    /// Per-edge strokes. Added when the row / column inserts started
    /// minting cells that DECLARE their edges (see
    /// `path_topology::new_table_cell`): without these the inverse of a
    /// delete handed back a cell whose gridlines had silently gone.
    /// `#[serde(default)]` so a blob written before they existed still
    /// decodes.
    #[serde(default)]
    pub top_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub top_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub top_edge_stroke_tint: Option<f32>,
    #[serde(default)]
    pub bottom_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub bottom_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub bottom_edge_stroke_tint: Option<f32>,
    #[serde(default)]
    pub left_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub left_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub left_edge_stroke_tint: Option<f32>,
    #[serde(default)]
    pub right_edge_stroke_color: Option<String>,
    #[serde(default)]
    pub right_edge_stroke_weight: Option<f32>,
    #[serde(default)]
    pub right_edge_stroke_tint: Option<f32>,
}

impl TableCellSpec {
    pub fn from_parse(c: &paged_model::TableCell) -> Self {
        Self {
            name: c.name.clone(),
            row_span: c.row_span,
            column_span: c.column_span,
            text_top_inset: c.text_top_inset,
            text_left_inset: c.text_left_inset,
            text_bottom_inset: c.text_bottom_inset,
            text_right_inset: c.text_right_inset,
            applied_cell_style: c.applied_cell_style.clone(),
            fill_color: c.fill_color.clone(),
            vertical_justification: c.vertical_justification.clone(),
            top_edge_stroke_color: c.top_edge_stroke_color.clone(),
            top_edge_stroke_weight: c.top_edge_stroke_weight,
            top_edge_stroke_tint: c.top_edge_stroke_tint,
            bottom_edge_stroke_color: c.bottom_edge_stroke_color.clone(),
            bottom_edge_stroke_weight: c.bottom_edge_stroke_weight,
            bottom_edge_stroke_tint: c.bottom_edge_stroke_tint,
            left_edge_stroke_color: c.left_edge_stroke_color.clone(),
            left_edge_stroke_weight: c.left_edge_stroke_weight,
            left_edge_stroke_tint: c.left_edge_stroke_tint,
            right_edge_stroke_color: c.right_edge_stroke_color.clone(),
            right_edge_stroke_weight: c.right_edge_stroke_weight,
            right_edge_stroke_tint: c.right_edge_stroke_tint,
        }
    }
    pub fn to_parse(&self) -> paged_model::TableCell {
        paged_model::TableCell {
            name: self.name.clone(),
            row_span: self.row_span.max(1),
            column_span: self.column_span.max(1),
            text_top_inset: self.text_top_inset,
            text_left_inset: self.text_left_inset,
            text_bottom_inset: self.text_bottom_inset,
            text_right_inset: self.text_right_inset,
            applied_cell_style: self.applied_cell_style.clone(),
            fill_color: self.fill_color.clone(),
            vertical_justification: self.vertical_justification.clone(),
            top_edge_stroke_color: self.top_edge_stroke_color.clone(),
            top_edge_stroke_weight: self.top_edge_stroke_weight,
            top_edge_stroke_tint: self.top_edge_stroke_tint,
            bottom_edge_stroke_color: self.bottom_edge_stroke_color.clone(),
            bottom_edge_stroke_weight: self.bottom_edge_stroke_weight,
            bottom_edge_stroke_tint: self.bottom_edge_stroke_tint,
            left_edge_stroke_color: self.left_edge_stroke_color.clone(),
            left_edge_stroke_weight: self.left_edge_stroke_weight,
            left_edge_stroke_tint: self.left_edge_stroke_tint,
            right_edge_stroke_color: self.right_edge_stroke_color.clone(),
            right_edge_stroke_weight: self.right_edge_stroke_weight,
            right_edge_stroke_tint: self.right_edge_stroke_tint,
            ..Default::default()
        }
    }
}

/// W3.A1 — `Deserialize`-able mirror of a `paged_model::TableRow`'s
/// round-trippable fields, for the `DeleteTableRow` restore blob.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TableRowSpec {
    pub name: Option<String>,
    pub single_row_height: Option<f32>,
    pub minimum_height: Option<f32>,
    pub maximum_height: Option<f32>,
    /// `AutoGrow` / `KeepWithNextRow`, so undoing a row delete brings a
    /// fixed or kept row back as it was.
    #[serde(default)]
    pub auto_grow: Option<bool>,
    #[serde(default)]
    pub keep_with_next_row: Option<bool>,
}

impl TableRowSpec {
    pub fn from_parse(r: &paged_model::TableRow) -> Self {
        Self {
            name: r.name.clone(),
            single_row_height: r.single_row_height,
            minimum_height: r.minimum_height,
            maximum_height: r.maximum_height,
            auto_grow: r.auto_grow,
            keep_with_next_row: r.keep_with_next_row,
        }
    }
    pub fn to_parse(&self) -> paged_model::TableRow {
        paged_model::TableRow {
            name: self.name.clone(),
            single_row_height: self.single_row_height,
            minimum_height: self.minimum_height,
            maximum_height: self.maximum_height,
            auto_grow: self.auto_grow,
            keep_with_next_row: self.keep_with_next_row,
            ..Default::default()
        }
    }
}

/// W3.A1 — `Deserialize`-able mirror of a `paged_model::TableColumn`,
/// for the `DeleteTableColumn` restore blob.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TableColumnSpec {
    pub name: Option<String>,
    pub single_column_width: Option<f32>,
}

impl TableColumnSpec {
    pub fn from_parse(c: &paged_model::TableColumn) -> Self {
        Self {
            name: c.name.clone(),
            single_column_width: c.single_column_width,
        }
    }
    pub fn to_parse(&self) -> paged_model::TableColumn {
        paged_model::TableColumn {
            name: self.name.clone(),
            single_column_width: self.single_column_width,
            ..Default::default()
        }
    }
}

/// W3.A1 — the captured content of a removed table row or column. JSON-
/// encoded into the `restore` blob on `DeleteTable{Row,Column}`'s
/// inverse.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RemovedTableLine {
    pub row: Option<TableRowSpec>,
    pub column: Option<TableColumnSpec>,
    pub cells: Vec<TableCellSpec>,
    /// Where each of `cells` stood in the table's cell list, ascending:
    /// the restore puts each one back at its index, so the table equals
    /// its before-state, order included (finding SCR-7). Empty in a blob
    /// written before it existed; the cells are then appended.
    #[serde(default)]
    pub positions: Vec<usize>,
    /// The removed row, column and cells as the model held them: cell
    /// text, ids and every attribute the specs above leave out. The
    /// restore reads these and falls back to the specs only for a blob
    /// written before they existed, so undoing a delete returns the
    /// table it found rather than empty cells.
    #[serde(default)]
    pub whole_row: Option<paged_model::TableRow>,
    #[serde(default)]
    pub whole_column: Option<paged_model::TableColumn>,
    #[serde(default)]
    pub whole_cells: Vec<paged_model::TableCell>,
}

impl RemovedTableLine {
    /// The capture of a removed row and the cells that stood in it.
    pub fn of_row(
        row: paged_model::TableRow,
        cells: Vec<paged_model::TableCell>,
        positions: Vec<usize>,
    ) -> Self {
        Self {
            whole_row: Some(row),
            whole_cells: cells,
            positions,
            ..Default::default()
        }
    }

    /// The capture of a removed column and the cells that stood in it.
    pub fn of_column(
        column: paged_model::TableColumn,
        cells: Vec<paged_model::TableCell>,
        positions: Vec<usize>,
    ) -> Self {
        Self {
            whole_column: Some(column),
            whole_cells: cells,
            positions,
            ..Default::default()
        }
    }

    /// The cells to put back: the whole ones, else the specs' rebuild.
    pub fn restored_cells(&self) -> Vec<paged_model::TableCell> {
        if self.whole_cells.is_empty() {
            self.cells.iter().map(TableCellSpec::to_parse).collect()
        } else {
            self.whole_cells.clone()
        }
    }

    /// The row to put back.
    pub fn restored_row(&self) -> paged_model::TableRow {
        self.whole_row
            .clone()
            .or_else(|| self.row.as_ref().map(TableRowSpec::to_parse))
            .unwrap_or_default()
    }

    /// The column to put back.
    pub fn restored_column(&self) -> paged_model::TableColumn {
        self.whole_column
            .clone()
            .or_else(|| self.column.as_ref().map(TableColumnSpec::to_parse))
            .unwrap_or_default()
    }
}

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
    FramePath {
        anchors: Vec<PathAnchorSpec>,
        subpath_starts: Vec<usize>,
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

/// Description of a node about to be inserted. The per-kind variants
/// carry what a CREATION names — geometry, the fill/stroke triple, the
/// path tables, a transform — and everything else takes its default.
///
/// They used to double as what `RemoveNode` captured for its inverse,
/// which is how a delete → undo brought back a bare frame: opacity,
/// effects, corners, a placed image, every field outside this short
/// list re-defaulted (RFI C-75; the transform had been added for the
/// same reason one field at a time). A removed node is now captured
/// WHOLE, as [`NodeSpec::Captured`], and these variants describe new
/// nodes only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum NodeSpec {
    TextFrame {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// 6-element affine `[a b c d tx ty]` — preserved across
        /// RemoveNode → undo so the frame re-inserts in place.
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
        /// `ParentStory` id. `Some(id)` naming a story the document does
        /// NOT yet have ⇒ the apply layer MINTS an empty story under
        /// that id and attaches it — every text frame carries a story,
        /// InDesign's model (a fresh frame used to carry none, so
        /// `hitTest` answered `storyId: null` and no caller could ever
        /// pour text into it — found live by the sheets K-1 e2e). The
        /// canvas layer supplies the fresh id on `insertTextFrame`.
        /// `Some(id)` naming an EXISTING story ⇒ attach to it, which is
        /// how the RemoveNode-built spec makes undo of a delete
        /// REATTACH the original. `None` ⇒ no story at all; that is the
        /// shape the internal helpers use for synthetic frames, not a
        /// mint request.
        ///
        /// (This doc used to say `None` triggered the mint. It never
        /// did — `apply_insert_node` only mints under `Some`.)
        #[serde(default)]
        parent_story: Option<String>,
    },
    Rectangle {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// 6-element affine `[a b c d tx ty]` — preserved across
        /// RemoveNode → undo so the frame re-inserts in place.
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// W0.5 — an ellipse (`<Oval>`). Mirrors `Rectangle`'s spec arm:
    /// bounds + the same fill/stroke triple + an optional
    /// `item_transform` so RemoveNode → undo re-inserts byte-identically.
    /// The Ellipse tool's only structural difference from Rectangle is
    /// the kind vec it lands in (`Spread::ovals`) and how the renderer
    /// fills the bounds (an ellipse rather than a rect).
    Oval {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// Editor-ops — a graphic line. `anchors` carries the explicit
    /// path (two corner anchors for the Line tool; possibly more for
    /// captured lines) in spread coordinates with an identity
    /// `item_transform`; empty anchors fall back to the renderer's
    /// bounds-diagonal. `bounds` is the anchors' bounding box (used
    /// for hit-testing / selection chrome).
    GraphicLine {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        anchors: Vec<PathAnchorSpec>,
        #[serde(default)]
        subpath_starts: Vec<usize>,
        #[serde(default)]
        subpath_open: Vec<bool>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// Captured-node transform (RemoveNode → undo). New Line-tool
        /// creations pass `None` (anchors are already spread-space).
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// Editor-ops — a polygon (the Pencil/freehand and captured-path
    /// kind). Carries the full path tables so `RemoveNode` → undo
    /// round-trips compound/open paths byte-identically.
    Polygon {
        self_id: String,
        bounds: [f32; 4],
        #[serde(default)]
        anchors: Vec<PathAnchorSpec>,
        #[serde(default)]
        subpath_starts: Vec<usize>,
        #[serde(default)]
        subpath_open: Vec<bool>,
        #[serde(default)]
        fill_color: Option<String>,
        #[serde(default)]
        stroke_color: Option<String>,
        #[serde(default)]
        stroke_weight: Option<f32>,
        /// Captured-node transform (RemoveNode → undo). Freehand
        /// creations pass `None`.
        #[serde(default)]
        item_transform: Option<[f32; 6]>,
    },
    /// Phase H — deep-clone the `source` node into a new node with
    /// `self_id`, shifting its bounds (or its item_transform's tx/ty
    /// for rotated frames) by `(dx, dy)`. The clone preserves every
    /// other field — fill, stroke, image link/bytes, item transform,
    /// the inner `image_item_transform`, etc. — so the duplicate
    /// looks identical to the original at the new position. Used by
    /// the canvas's Alt-drag-to-duplicate gesture; never serialised
    /// from a script.
    ///
    /// Track K — `destination_spread_id` lets the apply layer route
    /// the clone to a different spread than the source's. When
    /// `Some`, `dx`/`dy` are still world-space pointer deltas; the
    /// apply path additionally corrects for the source-vs-destination
    /// spread-origin offset so the inserted clone lands at the right
    /// page-local position on the destination. `None` preserves the
    /// Phase H.4 behaviour (clone into source's spread).
    CloneTranslate {
        self_id: String,
        source: NodeId,
        dx: f32,
        dy: f32,
        #[serde(default)]
        destination_spread_id: Option<String>,
    },
    /// C-75 — a page item captured WHOLE: what `RemoveNode` (and
    /// `MoveNode`) hand their inverse, so re-insertion restores the node
    /// that was removed rather than a re-derivation of it. `node` says
    /// which kind and id; `json` is that kind's model struct
    /// (`TextFrame`, `Rectangle`, `Oval`, `GraphicLine`, `Polygon`)
    /// serialised as it stood, beside the rows of the spread's side maps
    /// that are keyed by the item's id (its labels — the plugin-metadata
    /// carrier — and its image metadata), which leave the spread with
    /// the item and return with it. Because the struct itself is
    /// captured, a field the model gains later is covered here without
    /// anyone remembering to list it.
    ///
    /// `image_bytes` rides beside the JSON rather than inside it: an
    /// inline image is megabytes, and as a JSON number array it would be
    /// four times that, re-encoded on every delete.
    ///
    /// Inverse-only. A caller creating a node uses the variants above.
    Captured {
        node: NodeId,
        json: String,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        image_bytes: Option<Vec<u8>>,
    },
    /// S-03 — a `<Table>` created inside a story (parent
    /// `NodeId::Story`). Unlike the frame arms there is NO
    /// `item_transform`: a table is in-story content (it hangs off
    /// `Paragraph::table`), not a page item with its own affine. The
    /// apply layer builds a `paged_model::Table` of `rows × cols` empty
    /// `TableCell`s (coordinate `Name="col:row"`, wearing InDesign's
    /// new-table edges), sets the header / footer band counts, and
    /// applies the per-column / per-row sizing.
    /// `column_widths` / `row_heights` are pt; a short / empty vec leaves
    /// the trailing lines unsized (`SingleColumnWidth` / `SingleRowHeight`
    /// `None`). `self_id` becomes the table's IDML `Self` (the table_id).
    Table {
        self_id: String,
        rows: u32,
        cols: u32,
        #[serde(default)]
        header_rows: u32,
        #[serde(default)]
        footer_rows: u32,
        #[serde(default)]
        column_widths: Vec<f32>,
        #[serde(default)]
        row_heights: Vec<f32>,
        /// Engine ADR 1050 — the cell the table goes into (a nested
        /// table); `None`: the story's end, as before.
        #[serde(default)]
        cell: Option<CellAddr>,
        /// Engine ADR 1050 — with `cell`: the cell paragraph the table
        /// takes when it is empty, else a new paragraph inserted there.
        /// `None`: the cell's last paragraph when empty, else a new one at
        /// its end.
        #[serde(default)]
        cell_paragraph: Option<u32>,
        /// Engine ADR 1025 — lay the table out by Word's rules.
        #[serde(default)]
        word: Option<WordTableSpec>,
    },
}

impl NodeSpec {
    /// The `NodeId` this spec will own once inserted.
    ///
    /// For the page-item kinds (frames, shapes, clone) the id is fully
    /// determined by the spec. For `NodeSpec::Table` the id is NOT — a
    /// table NodeId also needs the parent story id, which the spec
    /// alone doesn't carry. Callers that need a table's full
    /// `NodeId::Table` use [`NodeSpec::node_id_in_story`] with the
    /// parent story; this bare accessor returns a placeholder
    /// `NodeId::Table` whose `story_id` is empty (the apply layer never
    /// routes a Table insert through the generic `invert_insert_node`
    /// path — it builds the inverse from the parent story directly).
    pub fn node_id(&self) -> NodeId {
        match self {
            NodeSpec::TextFrame { self_id, .. } => NodeId::TextFrame(self_id.clone()),
            NodeSpec::Rectangle { self_id, .. } => NodeId::Rectangle(self_id.clone()),
            NodeSpec::Oval { self_id, .. } => NodeId::Oval(self_id.clone()),
            NodeSpec::GraphicLine { self_id, .. } => NodeId::GraphicLine(self_id.clone()),
            NodeSpec::Polygon { self_id, .. } => NodeId::Polygon(self_id.clone()),
            NodeSpec::Captured { node, .. } => node.clone(),
            NodeSpec::Table { self_id, .. } => NodeId::Table {
                story_id: String::new(),
                table_id: self_id.clone(),
            },
            NodeSpec::CloneTranslate {
                self_id, source, ..
            } => match source {
                NodeId::TextFrame(_) => NodeId::TextFrame(self_id.clone()),
                NodeId::Rectangle(_) => NodeId::Rectangle(self_id.clone()),
                // Other shape kinds aren't supported yet — apply.rs
                // raises UnsupportedProperty on them.
                _ => source.clone(),
            },
        }
    }

    /// S-03 — the full `NodeId::Table { story_id, table_id }` a
    /// `NodeSpec::Table` owns once inserted into `story_id`. Returns the
    /// bare [`NodeSpec::node_id`] for every non-table spec (they don't
    /// nest in a story).
    pub fn node_id_in_story(&self, story_id: &str) -> NodeId {
        match self {
            NodeSpec::Table { self_id, .. } => NodeId::Table {
                story_id: story_id.to_string(),
                table_id: self_id.clone(),
            },
            other => other.node_id(),
        }
    }

    /// S-03 — build a `paged_model::Table` of `rows × cols` empty cells
    /// from a `NodeSpec::Table`. Cells are keyed `Name="col:row"` (the
    /// IDML convention, column-major document order) and carry
    /// InDesign's new-table edges. Header / footer band counts and
    /// per-line sizing are honoured; the body row count is the rows not
    /// covered by a band. Panics if called on a non-table spec (apply
    /// only calls it inside the Table arm).
    pub fn to_parse_table(&self) -> paged_model::Table {
        let NodeSpec::Table {
            self_id,
            rows,
            cols,
            header_rows,
            footer_rows,
            column_widths,
            row_heights,
            word,
            ..
        } = self
        else {
            unreachable!("to_parse_table called on a non-Table NodeSpec");
        };
        let rows = *rows;
        let cols = *cols;
        // Bands can't exceed the row count; the body absorbs the rest.
        let header = (*header_rows).min(rows);
        let footer = (*footer_rows).min(rows.saturating_sub(header));
        let body = rows.saturating_sub(header).saturating_sub(footer);

        let parse_rows: Vec<paged_model::TableRow> = (0..rows)
            .map(|r| paged_model::TableRow {
                name: Some(r.to_string()),
                single_row_height: row_heights.get(r as usize).copied(),
                ..Default::default()
            })
            .collect();
        let parse_columns: Vec<paged_model::TableColumn> = (0..cols)
            .map(|c| paged_model::TableColumn {
                name: Some(c.to_string()),
                single_column_width: column_widths.get(c as usize).copied(),
                ..Default::default()
            })
            .collect();
        // Column-major document order: all cells in column 0, then 1, ….
        // Each cell carries InDesign's new-table edges explicitly — see
        // `new_table_cell`. Minted bare, a table was a fully-formed grid
        // with real row heights and column widths that painted nothing:
        // no content, no fills, and per-edge strokes the renderer reads
        // as absent rather than as inherited.
        let mut cells: Vec<paged_model::TableCell> = Vec::with_capacity((rows * cols) as usize);
        for c in 0..cols {
            for r in 0..rows {
                cells.push(crate::apply::new_table_cell(c, r));
            }
        }
        paged_model::Table {
            word: word.as_ref().map(WordTableSpec::to_model),
            self_id: Some(self_id.clone()),
            header_row_count: header,
            footer_row_count: footer,
            body_row_count: body,
            column_count: cols,
            rows: parse_rows,
            columns: parse_columns,
            cells,
            ..Default::default()
        }
    }
}

/// Wire-format description of a colour swatch (`<Color>`), mirroring
/// the editable fields of `paged_model::ColorEntry` with primitive,
/// `Deserialize`-able types (the AST `ColorEntry` is `Serialize`-only).
/// Carried by the swatch-collection mutations so create / edit /
/// delete-undo are lossless. `space` / `model` / `alternate_space` are
/// the IDML attribute strings (`ColorSpace::as_attr` etc.).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SwatchSpec {
    /// IDML `Self` id. `None` on create ⇒ the apply layer assigns a
    /// deterministic non-colliding `Color/u<n>`.
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `Space` attribute: `"CMYK"` | `"RGB"` | `"LAB"` | `"Gray"`.
    pub space: String,
    /// Channel values in `space` (4 for CMYK, 3 for RGB/Lab, 1 for Gray).
    pub value: Vec<f32>,
    /// `Model`: `"Process"` (default) | `"Spot"`.
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub alternate_space: Option<String>,
    #[serde(default)]
    pub alternate_value: Vec<f32>,
    #[serde(default)]
    pub tint: Option<f32>,
    #[serde(default)]
    pub alpha: Option<f32>,
    /// Engine ADR 1041 — a PATTERN swatch: when set, the swatch is the
    /// pattern (`space` and `value` are ignored, `""` and `[]` will do)
    /// and lives under a `Pattern/…` id (`Pattern/u<n>` when `selfId` is
    /// absent). A frame shows it by naming the id as its fill or stroke.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<PatternSpec>,
    /// Engine ADR 1056 — the theme slot (and DrawingML transforms) the
    /// swatch follows: a theme change recolours it. `value` stays the colour
    /// it shows until then. Honoured by `createSwatch`; `editSwatch` leaves
    /// a swatch's reference alone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme_ref: Option<ThemeRefSpec>,
}

/// Engine ADR 1056 — the slot a swatch follows, on the wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeRefSpec {
    /// One of `dk1` … `folHlink`.
    pub slot: String,
    /// The transforms after the slot, in order: `["lumMod", 60000]`.
    #[serde(default)]
    pub transforms: Vec<(String, i32)>,
}

/// Which style collection a `SetStyleProperty` targets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum StyleCollection {
    Paragraph,
    Character,
    Object,
    Cell,
    Table,
}

/// One stop of a gradient on the wire. Mirrors `GradientStopRef`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientStopSpec {
    /// `Color/<id>` reference for this stop.
    pub stop_color: String,
    /// 0..=100 position along the ramp.
    pub location_pct: f32,
    /// 0..=100 midpoint to the next stop; `None` ⇒ linear (50).
    #[serde(default)]
    pub midpoint_pct: Option<f32>,
    /// Engine ADR 1007 — the stop's opacity, 0..=100; `None` ⇒ 100.
    /// Clamped to the range on apply.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity_pct: Option<f32>,
    /// Engine ADR 1007 — the stop's own colour instead of a swatch.
    /// When set it wins over `stop_color`, which may then be `""`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<StopColorSpec>,
}

/// Engine ADR 1041 — a pattern swatch on the wire, the mirror of
/// `paged_model::PatternEntry`: the tile rectangle `0..width × 0..height`
/// in pattern units, its items (paths in the same space), the lattice and
/// the placement. Carried by `SwatchSpec::pattern`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PatternSpec {
    pub width: f32,
    pub height: f32,
    pub items: Vec<PatternItemSpec>,
    /// `"Grid"` (default) | `"BrickByRow"` | `"BrickByColumn"` |
    /// `"HexByColumn"` | `"HexByRow"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tile_type: Option<String>,
    /// A brick row's (column's) shift as a fraction of the pitch, 0..1;
    /// absent is 0.5.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brick_offset: Option<f32>,
    /// Extra space between columns / rows; negative overlaps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h_spacing: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_spacing: Option<f32>,
    /// `"LeftInFront"` (default) | `"RightInFront"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h_overlap: Option<String>,
    /// `"TopInFront"` (default) | `"BottomInFront"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_overlap: Option<String>,
    /// Placement on the frame's box: offset `[x, y]`, scale `[sx, sy]`,
    /// rotation in degrees (clockwise on the page).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation_deg: Option<f32>,
}

/// One path of a pattern tile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PatternItemSpec {
    pub anchors: Vec<PathAnchorSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subpath_starts: Vec<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subpath_open: Vec<bool>,
    /// `"NonZero"` (default) | `"EvenOdd"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_rule: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<PatternColorSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<PatternColorSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_weight: Option<f32>,
}

/// A pattern item's colour: a palette swatch (`swatch`), or its own
/// colour (`space` + `value`, as a swatch's).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PatternColorSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swatch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub value: Vec<f32>,
}

impl PatternColorSpec {
    fn to_model(&self) -> Result<paged_model::PatternColor, String> {
        if let Some(id) = &self.swatch {
            if id.starts_with(paged_model::PATTERN_ID_PREFIX) {
                return Err("a pattern item's colour is not a pattern".to_string());
            }
            return Ok(paged_model::PatternColor::Swatch(id.clone()));
        }
        let space = self.space.as_deref().unwrap_or("");
        let c = MeshColorSpec {
            space: space.to_string(),
            value: self.value.clone(),
            opacity_pct: None,
        }
        .to_model()?;
        Ok(paged_model::PatternColor::Inline(
            paged_model::InlineStopColor {
                space: c.space,
                value: c.value,
            },
        ))
    }

    fn from_model(c: &paged_model::PatternColor) -> Self {
        match c {
            paged_model::PatternColor::Swatch(id) => PatternColorSpec {
                swatch: Some(id.clone()),
                space: None,
                value: Vec::new(),
            },
            paged_model::PatternColor::Inline(c) => PatternColorSpec {
                swatch: None,
                space: Some(c.space.as_attr().to_string()),
                value: c.value.clone(),
            },
        }
    }
}

impl PatternSpec {
    /// The model's pattern under `self_id` (and `name`), or why the spec
    /// is not one: a tile that is not positive and finite, a non-finite
    /// point, an unknown tile type, overlap or fill rule, a colour of an
    /// unknown space or the wrong channel count.
    pub fn to_model(
        &self,
        self_id: String,
        name: Option<String>,
    ) -> Result<paged_model::PatternEntry, String> {
        use paged_model::{HorizontalOverlap, PatternTileKind, VerticalOverlap};
        let finite = |v: f32, what: &str| -> Result<f32, String> {
            if v.is_finite() {
                Ok(v)
            } else {
                Err(format!("a pattern's {what} is finite, not {v}"))
            }
        };
        if !(self.width.is_finite() && self.height.is_finite())
            || self.width <= 0.0
            || self.height <= 0.0
        {
            return Err(format!(
                "a pattern tile is positive and finite, not {} × {}",
                self.width, self.height
            ));
        }
        let kind = match self.tile_type.as_deref() {
            None => PatternTileKind::Grid,
            Some(t) => PatternTileKind::parse(t).ok_or_else(|| {
                format!(
                    "a tile type is Grid, BrickByRow, BrickByColumn, HexByColumn or HexByRow, not {t:?}"
                )
            })?,
        };
        let h_overlap = match self.h_overlap.as_deref() {
            None | Some("") | Some("LeftInFront") => HorizontalOverlap::LeftInFront,
            Some("RightInFront") => HorizontalOverlap::RightInFront,
            Some(o) => {
                return Err(format!(
                    "a horizontal overlap is LeftInFront or RightInFront, not {o:?}"
                ))
            }
        };
        let v_overlap = match self.v_overlap.as_deref() {
            None | Some("") | Some("TopInFront") => VerticalOverlap::TopInFront,
            Some("BottomInFront") => VerticalOverlap::BottomInFront,
            Some(o) => {
                return Err(format!(
                    "a vertical overlap is TopInFront or BottomInFront, not {o:?}"
                ))
            }
        };
        let brick_offset =
            finite(self.brick_offset.unwrap_or(0.5), "brick offset")?.rem_euclid(1.0);
        let h_spacing = finite(self.h_spacing.unwrap_or(0.0), "spacing")?;
        let v_spacing = finite(self.v_spacing.unwrap_or(0.0), "spacing")?;
        if self.width + h_spacing <= 0.0 || self.height + v_spacing <= 0.0 {
            return Err("a pattern's spacing leaves a positive pitch".to_string());
        }
        let offset = self.offset.unwrap_or([0.0, 0.0]);
        let scale = self.scale.unwrap_or([1.0, 1.0]);
        for v in offset.iter().chain(scale.iter()) {
            finite(*v, "placement")?;
        }
        if scale[0] == 0.0 || scale[1] == 0.0 {
            return Err("a pattern's scale is not zero".to_string());
        }
        let rotation_deg = finite(self.rotation_deg.unwrap_or(0.0), "rotation")?;
        let mut items = Vec::with_capacity(self.items.len());
        for item in &self.items {
            let mut anchors = Vec::with_capacity(item.anchors.len());
            for a in &item.anchors {
                for p in [a.anchor, a.left, a.right] {
                    finite_point(p)?;
                }
                anchors.push(a.to_parse());
            }
            let fill_rule = paged_model::FillRule::parse(item.fill_rule.as_deref().unwrap_or(""))
                .ok_or_else(|| {
                format!(
                    "a fill rule is NonZero or EvenOdd, not {:?}",
                    item.fill_rule
                )
            })?;
            let stroke_weight =
                finite(item.stroke_weight.unwrap_or(0.0), "stroke weight")?.max(0.0);
            items.push(paged_model::PatternItem {
                anchors,
                subpath_starts: item.subpath_starts.clone(),
                subpath_open: item.subpath_open.clone(),
                fill_rule,
                fill: item
                    .fill
                    .as_ref()
                    .map(PatternColorSpec::to_model)
                    .transpose()?,
                stroke: item
                    .stroke
                    .as_ref()
                    .map(PatternColorSpec::to_model)
                    .transpose()?,
                stroke_weight,
            });
        }
        Ok(paged_model::PatternEntry {
            self_id,
            name,
            width: self.width,
            height: self.height,
            layout: paged_model::PatternLayout {
                kind,
                brick_offset,
                h_spacing,
                v_spacing,
                h_overlap,
                v_overlap,
            },
            placement: paged_model::PatternPlacement {
                offset,
                scale,
                rotation_deg,
            },
            items,
        })
    }

    /// The wire form of a model pattern.
    pub fn from_model(p: &paged_model::PatternEntry) -> Self {
        use paged_model::{HorizontalOverlap, VerticalOverlap};
        let l = &p.layout;
        PatternSpec {
            width: p.width,
            height: p.height,
            items: p
                .items
                .iter()
                .map(|i| PatternItemSpec {
                    anchors: i.anchors.iter().map(PathAnchorSpec::from_parse).collect(),
                    subpath_starts: i.subpath_starts.clone(),
                    subpath_open: i.subpath_open.clone(),
                    fill_rule: (!i.fill_rule.is_non_zero())
                        .then(|| i.fill_rule.as_str().to_string()),
                    fill: i.fill.as_ref().map(PatternColorSpec::from_model),
                    stroke: i.stroke.as_ref().map(PatternColorSpec::from_model),
                    stroke_weight: (i.stroke_weight != 0.0).then_some(i.stroke_weight),
                })
                .collect(),
            tile_type: Some(l.kind.as_str().to_string()),
            brick_offset: Some(l.brick_offset),
            h_spacing: Some(l.h_spacing),
            v_spacing: Some(l.v_spacing),
            h_overlap: Some(
                match l.h_overlap {
                    HorizontalOverlap::LeftInFront => "LeftInFront",
                    HorizontalOverlap::RightInFront => "RightInFront",
                }
                .to_string(),
            ),
            v_overlap: Some(
                match l.v_overlap {
                    VerticalOverlap::TopInFront => "TopInFront",
                    VerticalOverlap::BottomInFront => "BottomInFront",
                }
                .to_string(),
            ),
            offset: Some(p.placement.offset),
            scale: Some(p.placement.scale),
            rotation_deg: Some(p.placement.rotation_deg),
        }
    }
}

/// Engine ADR 1048 — a frame's native mesh fill on the wire: the
/// mirror of `paged_model::MeshFill` (points in the frame's inner
/// coordinates; colours inline, `space` as a swatch's).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MeshFillSpec {
    /// A gradient mesh: one or more grids of patches.
    Mesh { grids: Vec<MeshGridSpec> },
    /// A freeform gradient: coloured points, and lines through some of
    /// them (each a list of point indices, two or more).
    Freeform {
        points: Vec<FreeformPointSpec>,
        #[serde(default)]
        lines: Vec<Vec<u32>>,
    },
}

/// One grid of a gradient mesh: `rows × cols` patches over
/// `(rows + 1) × (cols + 1)` nodes, row-major from the top-left.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MeshGridSpec {
    pub rows: u32,
    pub cols: u32,
    pub nodes: Vec<MeshNodeSpec>,
    /// Per patch (row-major) its interior control points `p11 p12 p21
    /// p22` — tensor patches; empty: Coons patches.
    #[serde(default)]
    pub tensor: Vec<[[f32; 2]; 4]>,
}

/// One mesh point: its position, its four handles (towards the previous
/// column, the next column, the previous row, the next row) and colour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MeshNodeSpec {
    pub point: [f32; 2],
    pub handles: [[f32; 2]; 4],
    pub color: MeshColorSpec,
}

/// A mesh or freeform point's colour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MeshColorSpec {
    /// `"CMYK"` | `"RGB"` | `"LAB"` | `"Gray"`, as a swatch's `space`.
    pub space: String,
    pub value: Vec<f32>,
    /// 0..=100; absent is 100 (clamped on apply).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity_pct: Option<f32>,
}

/// One freeform colour point.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct FreeformPointSpec {
    pub point: [f32; 2],
    pub color: MeshColorSpec,
    /// How far the colour holds before it blends, in percent (0..=100)
    /// of the frame's box diagonal; absent is 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spread_pct: Option<f32>,
}

impl MeshColorSpec {
    fn to_model(&self) -> Result<paged_model::MeshColor, String> {
        let space = paged_model::ColorSpace::from_attr(&self.space);
        let channels = match space {
            paged_model::ColorSpace::Cmyk => 4,
            paged_model::ColorSpace::Rgb | paged_model::ColorSpace::Lab => 3,
            paged_model::ColorSpace::Gray => 1,
            paged_model::ColorSpace::Unknown => {
                return Err(format!(
                    "a colour space is CMYK, RGB, LAB or Gray, not {:?}",
                    self.space
                ))
            }
        };
        if self.value.len() != channels || self.value.iter().any(|v| !v.is_finite()) {
            return Err(format!(
                "a {} colour has {channels} finite values, not {:?}",
                self.space, self.value
            ));
        }
        Ok(paged_model::MeshColor {
            space,
            value: self.value.clone(),
            opacity_pct: self
                .opacity_pct
                .filter(|o| o.is_finite())
                .map(|o| o.clamp(0.0, 100.0))
                .filter(|o| *o < 100.0),
        })
    }

    fn from_model(c: &paged_model::MeshColor) -> Self {
        MeshColorSpec {
            space: c.space.as_attr().to_string(),
            value: c.value.clone(),
            opacity_pct: c.opacity_pct,
        }
    }
}

fn finite_point(p: [f32; 2]) -> Result<[f32; 2], String> {
    if p.iter().all(|v| v.is_finite()) {
        Ok(p)
    } else {
        Err(format!("a point is finite, not {p:?}"))
    }
}

impl MeshFillSpec {
    /// The model's fill, or why the spec is not one: a grid whose node
    /// count is not `(rows + 1) × (cols + 1)`, a tensor list that is not
    /// one entry per patch, a line through a point that does not exist,
    /// an unknown colour space or a value that is not finite.
    pub fn to_model(&self) -> Result<paged_model::MeshFill, String> {
        match self {
            MeshFillSpec::Mesh { grids } => {
                let mut out = Vec::with_capacity(grids.len());
                for (gi, g) in grids.iter().enumerate() {
                    let grid = paged_model::MeshGrid {
                        rows: g.rows,
                        cols: g.cols,
                        nodes: g
                            .nodes
                            .iter()
                            .map(|n| {
                                Ok(paged_model::MeshNode {
                                    point: finite_point(n.point)?,
                                    handles: [
                                        finite_point(n.handles[0])?,
                                        finite_point(n.handles[1])?,
                                        finite_point(n.handles[2])?,
                                        finite_point(n.handles[3])?,
                                    ],
                                    color: n.color.to_model()?,
                                })
                            })
                            .collect::<Result<Vec<_>, String>>()?,
                        tensor: g
                            .tensor
                            .iter()
                            .map(|t| {
                                Ok([
                                    finite_point(t[0])?,
                                    finite_point(t[1])?,
                                    finite_point(t[2])?,
                                    finite_point(t[3])?,
                                ])
                            })
                            .collect::<Result<Vec<_>, String>>()?,
                    };
                    if !grid.is_well_formed() {
                        return Err(format!(
                            "grid {gi}: {} × {} patches need {} nodes and no tensor or {} \
                             tensor entries, not {} and {}",
                            g.rows,
                            g.cols,
                            (u64::from(g.rows) + 1) * (u64::from(g.cols) + 1),
                            u64::from(g.rows) * u64::from(g.cols),
                            g.nodes.len(),
                            g.tensor.len()
                        ));
                    }
                    out.push(grid);
                }
                Ok(paged_model::MeshFill::Mesh(paged_model::GradientMesh {
                    grids: out,
                }))
            }
            MeshFillSpec::Freeform { points, lines } => {
                let points = points
                    .iter()
                    .map(|p| {
                        Ok(paged_model::FreeformPoint {
                            point: finite_point(p.point)?,
                            color: p.color.to_model()?,
                            spread_pct: p
                                .spread_pct
                                .filter(|s| s.is_finite())
                                .map(|s| s.clamp(0.0, 100.0))
                                .filter(|s| *s > 0.0),
                        })
                    })
                    .collect::<Result<Vec<_>, String>>()?;
                for (li, l) in lines.iter().enumerate() {
                    if l.len() < 2 {
                        return Err(format!("line {li} runs through two points or more"));
                    }
                    if let Some(i) = l.iter().find(|&&i| i as usize >= points.len()) {
                        return Err(format!("line {li} names point {i}, which does not exist"));
                    }
                }
                Ok(paged_model::MeshFill::Freeform(
                    paged_model::FreeformGradient {
                        points,
                        lines: lines.clone(),
                    },
                ))
            }
        }
    }

    /// The wire form of the model's fill.
    pub fn from_model(fill: &paged_model::MeshFill) -> Self {
        match fill {
            paged_model::MeshFill::Mesh(m) => MeshFillSpec::Mesh {
                grids: m
                    .grids
                    .iter()
                    .map(|g| MeshGridSpec {
                        rows: g.rows,
                        cols: g.cols,
                        nodes: g
                            .nodes
                            .iter()
                            .map(|n| MeshNodeSpec {
                                point: n.point,
                                handles: n.handles,
                                color: MeshColorSpec::from_model(&n.color),
                            })
                            .collect(),
                        tensor: g.tensor.clone(),
                    })
                    .collect(),
            },
            paged_model::MeshFill::Freeform(f) => MeshFillSpec::Freeform {
                points: f
                    .points
                    .iter()
                    .map(|p| FreeformPointSpec {
                        point: p.point,
                        color: MeshColorSpec::from_model(&p.color),
                        spread_pct: p.spread_pct,
                    })
                    .collect(),
                lines: f.lines.clone(),
            },
        }
    }
}

/// Engine ADR 1007 — a gradient stop's inline colour on the wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct StopColorSpec {
    /// `"CMYK"` | `"RGB"` | `"LAB"` | `"Gray"`, as a swatch's `space`.
    pub space: String,
    /// Channel values in `space` (CMYK percent, RGB 0..=255, Lab
    /// `L* a* b*`, Gray percent).
    pub value: Vec<f32>,
}

/// B-04 — creation spec for a page-item group. Members are NodeIds
/// of page items: leaf shapes OR (v2 / W1.20) existing `Group`s, so
/// `createGroup` can nest a group-of-groups. The apply layer resolves
/// them to `FrameRef`s, orders them by current document order, and
/// performs the `frames_in_order` surgery so z-order is provably
/// unchanged (the new group takes the slot of its topmost member —
/// the InDesign semantic, identical to the flat v1 rule). `self_id`
/// follows the page-item `u<hex>` convention (minted when absent;
/// echoed resolved in the applied op so the wire reports `createdId`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GroupSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    pub members: Vec<NodeId>,
    /// W1.20 inverse-only — when the group being (re)created is NESTED
    /// inside a parent group, this carries `(parent_group_id,
    /// index_in_parent_members)` so `apply_create_group` re-nests it
    /// into the parent's `members` at the exact slot (rather than the
    /// default top-level `frames_in_order` placement). Wire callers
    /// creating a fresh top-level group omit it; it is filled by the
    /// `DissolveGroup` inverse so undo of a nested ungroup restores the
    /// parent→child link bytewise. `members` is likewise the captured
    /// `Group`'s own member NodeIds, so the group's transform + member
    /// order survive the round-trip.
    #[serde(default)]
    pub parent: Option<NestedParent>,
    /// W1.20 inverse-only — the group's own `ItemTransform` to restore
    /// on re-creation (a nested group carries its own transform, which
    /// a fresh top-level create never has). `None` ⇒ identity.
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
    /// C-63 inverse-only — the group's own `<BlendingSetting Opacity>`
    /// to restore on re-creation. Group opacity became settable
    /// (`FrameOpacity` on a `NodeId::Group`), and ungrouping drops the
    /// wrapper that carried it; without this an undo of that ungroup
    /// brought the group back fully opaque. A fresh create omits it.
    #[serde(default)]
    pub opacity: Option<f32>,
    /// C-63 inverse-only — the group's own `<BlendingSetting
    /// BlendMode>`; see [`GroupSpec::opacity`].
    #[serde(default)]
    pub blend_mode: Option<String>,
    /// Engine ADR 1010 — make the group a CLIP GROUP (Illustrator's
    /// Make Clipping Mask): the top-most member clips the others and is
    /// not painted itself. The top-most member must be a Rectangle, Oval
    /// or Polygon that hosts no pasted-in content; anything else is
    /// refused. Also what the `DissolveGroup` inverse carries, so undo of
    /// an ungroup brings the clip back.
    #[serde(default)]
    pub clip: bool,
}

/// W1.20 — `(parent_group_id, index_within_parent_members)` carried by
/// a `GroupSpec` when a group must be (re)created nested inside another
/// group rather than at the spread's top level. Inverse-only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NestedParent {
    pub group_id: String,
    pub index: u32,
}

/// C-28 — wire mirror of [`paged_model::OpacityMaskType`] (the same
/// mirror convention [`PathAnchorSpec`] follows: `paged-model` carries
/// no `tsify` dependency, so wire-visible enums are declared here and
/// converted at the boundary).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum OpacityMaskMode {
    /// The mask artwork's LUMINOSITY drives coverage — white shows,
    /// black hides, unpainted hides. Illustrator's default.
    #[default]
    Luminosity,
    /// The mask artwork's ALPHA drives coverage; colour ignored.
    Alpha,
}

impl OpacityMaskMode {
    pub fn to_model(self) -> paged_model::OpacityMaskType {
        match self {
            Self::Luminosity => paged_model::OpacityMaskType::Luminosity,
            Self::Alpha => paged_model::OpacityMaskType::Alpha,
        }
    }
    pub fn from_model(m: paged_model::OpacityMaskType) -> Self {
        match m {
            paged_model::OpacityMaskType::Luminosity => Self::Luminosity,
            paged_model::OpacityMaskType::Alpha => Self::Alpha,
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

/// Wire description of a gradient swatch, mirroring `GradientEntry`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct GradientSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `Type`: `"Linear"` | `"Radial"` | `"Conic"` (engine ADR 1007).
    pub kind: String,
    pub stops: Vec<GradientStopSpec>,
}

/// W1.22 (engine gap 22) — wire description of a `<NumberingList>`
/// resource, mirroring `paged_model::NumberingListDef`. The
/// CRUD ops (`CreateNumberingList` / `EditNumberingList` /
/// `DeleteNumberingList`) carry this. `self_id` is minted
/// (`NumberingList/u<n>`) when absent on create; echoed resolved in
/// the applied op. `continue_across_stories` is the field the renderer
/// reads for cross-story numbering continuity.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NumberingListSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `ContinueNumbersAcrossStories`. `None` ⇒ false (default).
    #[serde(default)]
    pub continue_across_stories: Option<bool>,
    /// `ContinueNumbersAcrossDocuments` (round-trip only). `None` ⇒ false.
    #[serde(default)]
    pub continue_across_documents: Option<bool>,
    /// Engine ADR 1018 — Word's per-level definitions, level 1 first.
    /// Additive: absent reads as none (an InDesign list).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub levels: Vec<NumberingLevelSpec>,
}

/// Engine ADR 1018 — one level of a Word list on the wire, mirroring
/// `paged_model::NumberingLevelDef`. Every field but `level` optional.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct NumberingLevelSpec {
    /// 1 to 9.
    pub level: u32,
    /// `NumberedList`, `BulletList` or `NoList`.
    #[serde(default)]
    pub list_type: Option<String>,
    /// An InDesign sample string (`"1, 2, 3, 4..."`) or Word's numFmt name
    /// (`decimal`, `lowerRoman`, `upperLetter`, …).
    #[serde(default)]
    pub format: Option<String>,
    /// The marker: `^1.^2.` (InDesign) or `%1.%2.` (Word).
    #[serde(default)]
    pub expression: Option<String>,
    /// `tab`, `space` or `nothing`: what follows the marker.
    #[serde(default)]
    pub suffix: Option<String>,
    #[serde(default)]
    pub start_at: Option<i32>,
    /// Word's lvlRestart: restart after a paragraph at level `1..=k`; 0 never.
    #[serde(default)]
    pub restart_after: Option<u32>,
    #[serde(default)]
    pub left_indent: Option<f32>,
    #[serde(default)]
    pub first_line_indent: Option<f32>,
    #[serde(default)]
    pub tab_position: Option<f32>,
    /// The bullet as a one-character string.
    #[serde(default)]
    pub bullet_character: Option<String>,
    #[serde(default)]
    pub bullet_font: Option<String>,
    #[serde(default)]
    pub marker_character_style: Option<String>,
}

impl NumberingLevelSpec {
    pub fn to_def(&self) -> paged_model::NumberingLevelDef {
        paged_model::NumberingLevelDef {
            level: self.level,
            list_type: self.list_type.clone(),
            format: self.format.clone(),
            expression: self.expression.clone(),
            suffix: self
                .suffix
                .as_deref()
                .and_then(paged_model::ListSuffix::from_name),
            start_at: self.start_at,
            restart_after: self.restart_after,
            left_indent: self.left_indent,
            first_line_indent: self.first_line_indent,
            tab_position: self.tab_position,
            bullet_character: self
                .bullet_character
                .as_deref()
                .and_then(|s| s.chars().next())
                .map(|c| c as u32),
            bullet_font: self.bullet_font.clone(),
            marker_character_style: self.marker_character_style.clone(),
        }
    }

    pub fn from_def(d: &paged_model::NumberingLevelDef) -> Self {
        Self {
            level: d.level,
            list_type: d.list_type.clone(),
            format: d.format.clone(),
            expression: d.expression.clone(),
            suffix: d.suffix.map(|s| s.as_name().to_string()),
            start_at: d.start_at,
            restart_after: d.restart_after,
            left_indent: d.left_indent,
            first_line_indent: d.first_line_indent,
            tab_position: d.tab_position,
            bullet_character: d
                .bullet_character
                .and_then(char::from_u32)
                .map(|c| c.to_string()),
            bullet_font: d.bullet_font.clone(),
            marker_character_style: d.marker_character_style.clone(),
        }
    }
}

/// Engine ADR 1018 — one paragraph's list state, exactly as the model
/// holds it (`None` is "inherit"), for `SetParagraphListState`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphListState {
    /// The paragraph's index in the story.
    pub paragraph: u32,
    #[serde(default)]
    pub level: Option<u32>,
    #[serde(default)]
    pub numbering_continue: Option<bool>,
    #[serde(default)]
    pub numbering_start_at: Option<i32>,
}

/// Wire description of a colour group, mirroring `ColorGroupEntry`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ColorGroupSpec {
    #[serde(default)]
    pub self_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// `Color/<id>` (or `Swatch/<id>`) member refs, in order.
    #[serde(default)]
    pub members: Vec<String>,
}

/// The canonical mutation primitive. A closed set, extended only with
/// deliberation. Collection mutations (swatches, styles) operate on the
/// document's `BTreeMap` palettes/stylesheets rather than the scene
/// tree, so they're top-level variants rather than `InsertNode`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind")]
pub enum Operation {
    SetProperty {
        node: NodeId,
        path: PropertyPath,
        value: Value,
    },
    InsertNode {
        parent: NodeId,
        position: usize,
        node: NodeSpec,
        /// Editor-ops — slot in the spread's `frames_in_order` z-order
        /// table. `None` ⇒ on top (new creations). `Some(slot)` is set
        /// by the `RemoveNode` inverse so undo-of-delete restores the
        /// exact stacking position, not just the kind-vec position.
        /// Ignored on spreads whose `frames_in_order` is empty (the
        /// renderer's legacy vec-walk fallback covers those).
        #[serde(default)]
        z_slot: Option<usize>,
    },
    RemoveNode {
        node: NodeId,
    },
    MoveNode {
        node: NodeId,
        new_parent: NodeId,
        position: usize,
    },
    /// v59 — **Arrange**: restack a page item WITHIN the sibling list it
    /// already belongs to. The one z-order primitive; nothing else in
    /// the algebra could express "bring to front".
    ///
    /// # Why this is not `MoveNode`
    ///
    /// `MoveNode { new_parent, position }` moves a node between spreads
    /// and positions it in its KIND vec (`Spread::text_frames`,
    /// `::rectangles`, …). That vec is not paint order: the renderer,
    /// the hit-tester and the scene tree all walk
    /// [`paged_model::Spread::frames_in_order`] whenever it is
    /// non-empty, and `MoveNode`'s forward path re-registers the node
    /// with `z_slot: None` — i.e. **on top**, whatever `position` said.
    /// So on any parsed document `MoveNode` cannot express a z change
    /// at all, and on a synthesised one it can only permute within a
    /// single kind. `ReorderNode` operates on the z table itself.
    ///
    /// # Scope — the containment guarantee
    ///
    /// The op takes **no parent**. It locates the node's current
    /// sibling list and permutes that list in place:
    ///
    ///   * top-level page item → the spread's `frames_in_order`
    ///     (materialised first via the render-neutral
    ///     `ensure_frames_in_order` when the parse left it empty);
    ///   * group member → that `Group::members`;
    ///   * B-18 pasted-in child → that `Spread::nested_children` entry.
    ///
    /// Because the destination list is *derived* from where the node
    /// already is, a reorder can never move an item out of a group,
    /// into a container behind [`Operation::PasteInto`]'s validation,
    /// or across spreads. Containment is structural, not checked.
    /// Reparenting stays with the ops built for it — `PasteInto` /
    /// `ReleaseFrom`, `CreateGroup` / `DissolveGroup`, `MoveNode`.
    ///
    /// An item that is nobody's sibling — a C-28 opacity-mask artwork,
    /// which is consumed BY the mask and painted from no list — is
    /// rejected with an honest error rather than silently no-op'd.
    ///
    /// # Honest limit — Arrange is WITHIN a layer
    ///
    /// The renderer sorts `frames_in_order` by `ItemLayer` before it
    /// paints (Q-10, `paged_renderer::pipeline::build_engine`), so the
    /// z table is only the tiebreaker *within* a layer. Bring-to-front
    /// therefore cannot lift an item above one on a higher layer — the
    /// op applies and the table changes, but nothing moves on canvas.
    /// This is InDesign's model, where crossing layers is a different
    /// gesture, not an Arrange. Pinned by
    /// `a_layer_sort_outranks_arrange_within_the_spread`.
    ///
    /// **THAT GESTURE IS A DIFFERENT OP (C-35, closed at v62).** Moving
    /// an item ACROSS layers is `SetProperty(ItemLayer)`, not a
    /// reorder: `apply_move_node` still accepts only `NodeId::Spread`
    /// as a parent, because a layer is not a container in IDML — it is
    /// a reference each leaf item carries. Reorder positions an item
    /// within its layer; `ItemLayer` chooses the layer. Both are
    /// needed, and a Layers panel drives both.
    ///
    /// This comment used to say the gesture was INEXPRESSIBLE and that
    /// adding it was "a wire change tracked as its own decision". That
    /// decision was taken; the path exists and the note below is what
    /// replaced it.
    ///
    /// # Both save paths carry it
    ///
    /// The new order rides `Spread::frames_in_order`, so it survives a
    /// `.paged` save (the native model part). It now survives `.idml`
    /// too: the writer gained a z-reorder save-back lane
    /// (`idml-export`'s `reorder.rs`) that splices each page item's
    /// serialised BYTES into its new slot. Byte-splicing rather than
    /// re-minting is the load-bearing choice — the `write_new_*`
    /// emitters rebuild only what the model tracks, so a re-mint would
    /// silently strip `<Image>`, `<TextWrapPreference>`,
    /// `<ClippingPathSettings>` and every unparsed attribute the first
    /// time someone pressed bring-to-front. Pinned by
    /// `a_reorder_survives_both_paged_and_idml_export`.
    ///
    /// # Inverse
    ///
    /// Always `ReorderNode { node, target: Index(slot_it_came_from) }`,
    /// whichever verb was applied — the same "exact stacking slot"
    /// property `RemoveNode`'s `z_slot` was built to preserve. One undo
    /// restores the previous order bytewise. `Index` counts the node's
    /// FINAL slot in the resulting list (0 = backmost / painted first),
    /// so remove-at-`to` + insert-at-`from` is an exact reversal.
    ReorderNode {
        node: NodeId,
        target: ZOrderTarget,
    },
    Batch {
        ops: Vec<Operation>,
    },
    /// Inverse-only (internal; no wire mutation produces it) — remove
    /// the story `story_id` from the document. The inverse of an
    /// `InsertNode` text frame whose insert CREATED that story (the
    /// wire's `insertTextFrame` mints one), so undoing the insert leaves
    /// no empty, frameless story behind. Captures the story whole; its
    /// inverse is [`Operation::RestoreStory`].
    RemoveStory {
        story_id: String,
    },
    /// Inverse-only (internal) — put back a story [`Operation::RemoveStory`]
    /// captured: `story_json` is the serialized parsed story, re-inserted
    /// at index `position` of the document's story list (clamped), so
    /// the redo of an undone insert lands on the exact prior state.
    RestoreStory {
        position: usize,
        story_json: String,
    },
    /// v0.71.13 — set story `story_id`'s paragraphs to `paragraphs_json` (a
    /// JSON `Vec<Paragraph>`), whole: what Update Table of Contents writes
    /// into a TOC story (ADR 165). Inverse: itself, carrying the
    /// paragraphs it replaced.
    ReplaceStoryParagraphs {
        story_id: String,
        paragraphs_json: String,
    },
    /// Inverse-only (internal) — replace paragraphs `[first, first +
    /// count)` of story `story_id` (of `cell`'s paragraph stream when
    /// set) with `paragraphs_json` (a JSON `Vec<Paragraph>`). The inverse
    /// of a range edit that splits runs (a character property or style, a
    /// hyperlink): undo puts the touched paragraphs back as they were, run
    /// boundaries included, so the model equals its before-state (findings
    /// SCR-10, SH-204). Its own inverse carries the paragraphs it replaced.
    RestoreParagraphs {
        story_id: String,
        cell: Option<CellAddr>,
        first: u32,
        count: u32,
        paragraphs_json: String,
    },
    /// Editor-ops (Page tool) — insert a new SINGLE-PAGE SPREAD
    /// immediately after the spread hosting `after_page_id` (or at
    /// the end when `None`). Page size clones the reference page
    /// (Letter 612×792 fallback); `master_id` is applied when given.
    /// `spread_self_id` / `page_self_id` are normally `None` (the
    /// apply layer mints fresh ids) — they are filled on the op echo
    /// so redo re-creates the exact ids. `restore_spread_json` is
    /// inverse-only: the `RemovePage` undo carries the full captured
    /// spread (lossless, including every page item) and the apply
    /// layer reinserts it verbatim at its original index.
    ///
    /// Kept top-level (like the layer ops) rather than `InsertNode`:
    /// a new spread has no pre-existing parent `NodeId` to address.
    InsertPage {
        #[serde(default)]
        after_page_id: Option<String>,
        #[serde(default)]
        master_id: Option<String>,
        #[serde(default)]
        spread_self_id: Option<String>,
        #[serde(default)]
        page_self_id: Option<String>,
        #[serde(default)]
        restore_spread_json: Option<String>,
    },
    /// Editor-ops (Page tool) — remove the page `page_id`. v1
    /// supports single-page spreads only (the hosting spread is
    /// removed wholesale and captured for undo); deleting a page out
    /// of a multi-page spread, or the document's only page, is
    /// rejected with `InvalidValue`.
    RemovePage {
        page_id: String,
    },
    /// Engine ADR 1312 — lay every page out again as facing spreads (page
    /// 1 alone on the right of the spine, then left/right pairs; mirrored
    /// for a right-to-left binding) or as one page per spread, each page's
    /// items moving with it, and record `FacingPages`. Inverse:
    /// `RestoreSpreads`.
    SetFacingPages {
        facing: bool,
    },
    /// Inverse-only (engine ADR 1312) — put back the spreads from index
    /// `first` on, captured whole (`capture_json`: the spreads and, when a
    /// facing change set it, the document's facing flag). The undo of
    /// `SetFacingPages` and of a page inserted into or removed from a
    /// facing document. Its inverse is itself, carrying what it replaced.
    /// A capture can also carry page labels (`Page@Name`) alone: the undo
    /// of a section edit that renamed a page whose label the section
    /// rules do not derive.
    RestoreSpreads {
        first: usize,
        capture_json: String,
    },
    /// Track M — reorder a layer to a new zero-based index in
    /// `designmap.layers`. Inverse moves it back. Layer-affecting
    /// op kept top-level (rather than `MoveNode { node: Layer }`)
    /// because layers don't sit under a NodeId parent — they live
    /// in the DesignMap vec.
    MoveLayer {
        layer_id: String,
        new_index: usize,
    },
    /// Track M — insert a new layer at `position` with `name`. When
    /// `self_id` is `None` the apply layer assigns one
    /// deterministically (`Layer/u<seq>`); when `Some` it's used
    /// verbatim so the RemoveLayer inverse can restore an exact id
    /// (including the layer's original `visible/locked/printable`
    /// flags via a Batch).
    ///
    /// `restore` is the apply layer's own: the inverse of a `RemoveLayer`
    /// carries there (JSON) what no other op can put back — the layer's
    /// parent, the child layers that were re-parented, and the items
    /// without a `Self` id that sat on it. Callers leave it `None`.
    InsertLayer {
        position: usize,
        name: String,
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        restore: Option<String>,
    },
    /// Track M — remove a layer. Its items stay, with their `ItemLayer`
    /// cleared (no item is left naming a layer the document does not
    /// hold), and its child layers move up to its own parent (none is
    /// left under a layer that is gone). The apply layer captures the
    /// removed layer's full state for the inverse, so undo restores its
    /// name, flags, position and parent bytewise, puts each item back on
    /// the layer and each child layer back under it.
    RemoveLayer {
        layer_id: String,
    },
    /// Collection mutation — create a `<Color>` swatch in the document
    /// palette. When `spec.self_id` is `None` the apply layer assigns a
    /// deterministic `Color/u<n>`. Inverse: `DeleteSwatch`.
    CreateSwatch {
        spec: SwatchSpec,
    },
    /// Collection mutation — replace a swatch's editable fields
    /// (colour, name, model, …) in place. `swatch_id` is the target's
    /// `Self`; `spec.self_id` is ignored. Covers rename (edit with a
    /// new name). Inverse: `EditSwatch` carrying the prior spec.
    EditSwatch {
        swatch_id: String,
        spec: SwatchSpec,
    },
    /// Collection mutation — delete a swatch. The apply layer captures
    /// the full entry so the inverse (`CreateSwatch`) restores it
    /// losslessly at its original id.
    DeleteSwatch {
        swatch_id: String,
    },
    /// Collection mutation — create a paragraph style. The editor sends
    /// `name` / `based_on` (the apply layer builds a default def, the
    /// rest inheriting via the cascade). `restore_json` is **inverse-
    /// only**: the `DeleteParagraphStyle` inverse fills it with the
    /// serialized captured def so undo is lossless; when present, the
    /// other fields are ignored. Inverse: `DeleteParagraphStyle`.
    CreateParagraphStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    /// Collection mutation — rename a paragraph style. Inverse restores
    /// the prior name.
    RenameParagraphStyle {
        style_id: String,
        name: String,
    },
    /// Collection mutation — delete a paragraph style. Inverse:
    /// `CreateParagraphStyle` carrying the captured def (`restore_json`).
    DeleteParagraphStyle {
        style_id: String,
    },
    /// Character-style analogue of `CreateParagraphStyle`.
    CreateCharacterStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    /// Character-style analogue of `RenameParagraphStyle`.
    RenameCharacterStyle {
        style_id: String,
        name: String,
    },
    /// Character-style analogue of `DeleteParagraphStyle`.
    DeleteCharacterStyle {
        style_id: String,
    },
    /// Object-style analogue of `CreateParagraphStyle`.
    CreateObjectStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    RenameObjectStyle {
        style_id: String,
        name: String,
    },
    DeleteObjectStyle {
        style_id: String,
    },
    /// Cell-style analogue of `CreateParagraphStyle`.
    CreateCellStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    RenameCellStyle {
        style_id: String,
        name: String,
    },
    DeleteCellStyle {
        style_id: String,
    },
    /// Table-style analogue of `CreateParagraphStyle`.
    CreateTableStyle {
        #[serde(default)]
        self_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        based_on: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    RenameTableStyle {
        style_id: String,
        name: String,
    },
    DeleteTableStyle {
        style_id: String,
    },
    /// Collection mutation — create a gradient swatch. `spec.self_id`
    /// `None` ⇒ assigned `Gradient/u<n>`. Inverse: `DeleteGradient`.
    /// B-04 — group LEAF page items on one spread. Reference-based:
    /// members stay in their per-kind vecs; a `Group` entry joins
    /// `spread.groups` and `frames_in_order` swaps the member entries
    /// for one `FrameRef::Group` at the earliest member's slot.
    /// Members CONTIGUOUS in z-order group paint-neutrally; scattered
    /// members deterministically collect at the earliest slot (the
    /// InDesign semantic). Inverse: `DissolveGroup` carrying the
    /// members' original slots so undo restores z-order exactly.
    CreateGroup {
        spec: GroupSpec,
    },
    /// B-04 — dissolve a group: members return to `frames_in_order`
    /// at the group's slot in stored order (or, when `restore_slots`
    /// is carried by an undo inverse, at their exact pre-group
    /// indices); the `Group` entry is removed (with a
    /// `FrameRef::Group` index fix-up across the spread). Inverse:
    /// `CreateGroup` with the captured spec.
    DissolveGroup {
        group_id: String,
        /// Snapshot-inverse data (cf. `prev_anchors`): the members'
        /// `frames_in_order` indices before grouping. Wire callers
        /// omit it.
        #[serde(default)]
        restore_slots: Option<Vec<u32>>,
    },
    /// C-64 — duplicate page items: a translated clone of each of
    /// `sources`, inserted DIRECTLY ABOVE its source in whichever list
    /// names the source (the spread's z-order, a group's members, a
    /// container's pasted-in children). A clone is the whole item: its
    /// struct verbatim, its label and image-metadata rows, a container's
    /// pasted-in children, a group's members (recursively), and — for a
    /// text frame — a copy of its story under a fresh id. `(dx, dy)` is
    /// the offset in spread space, applied through each clone's
    /// `ItemTransform`.
    ///
    /// Refused, by name and before anything is written: a node that is
    /// not a page item on a body spread; an object anchored in a story;
    /// an item serving as or carrying an opacity mask; a threaded text
    /// frame; a text frame whose story holds a table, an anchored
    /// object, a footnote or a hyperlink (each carries an id a plain
    /// copy would duplicate); a source that sits inside another source
    /// of the same op.
    ///
    /// `ids` / `story_ids` are the ids the clones take, in clone order
    /// (pre-order per source: a group before its members, a container
    /// before its children). A caller that mints ahead of the apply
    /// asks [`crate::duplicate_demand`] how many; both empty ⇒ the
    /// applier mints. The applied op echoes the resolved lists, so redo
    /// brings the clones back under the same ids. Inverse:
    /// `RemoveDuplicates`.
    DuplicateNodes {
        sources: Vec<NodeId>,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
    },
    /// C-64 — the inverse of `DuplicateNodes`: remove exactly the items
    /// and stories it minted (`ids`, `story_ids`), with the reference
    /// fix-up a removal needs in the z-table, in every group's members
    /// and in every container's children. Not a batch of `RemoveNode`s:
    /// that op cannot remove a group or a pasted-in child. The other
    /// fields ride along so ITS inverse is the original duplicate.
    /// Inverse-only; a wire caller has no use for it.
    RemoveDuplicates {
        sources: Vec<NodeId>,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
    },
    /// ADR 193 — paste page items: graft the copy `snippet` (the JSON of
    /// an `ItemSnippet`, what `extract_snippet` took at Copy or Cut) onto
    /// the spread `spread` (its `Self`), on top of its z-order, translated
    /// by `(dx, dy)` in spread space. A paste is the whole copy, as
    /// `DuplicateNodes` clones: every struct verbatim, side-map rows,
    /// pasted-in children, group members, and copies of the stories under
    /// fresh ids; the swatches, styles and conditions the items name are
    /// added where the document lacks them (`added`, `<kind>:<id>`, filled
    /// by the applier). An item whose layer the document lacks goes to the
    /// default layer.
    ///
    /// `ids` / `story_ids` are the ids the copies take, pre-order per root
    /// (a group before its members); both empty ⇒ the applier mints.
    /// Inverse: `RemoveSnippet`.
    InsertSnippet {
        snippet: String,
        spread: String,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        added: Vec<String>,
    },
    /// ADR 193 — the inverse of `InsertSnippet`: remove exactly the items,
    /// stories, hyperlinks and resources it added. The other fields ride
    /// along so ITS inverse is the original paste. Inverse-only.
    RemoveSnippet {
        snippet: String,
        spread: String,
        dx: f32,
        dy: f32,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        added: Vec<String>,
    },
    /// Engine ADR 1042 — Expand Appearance: the item becomes the item its
    /// live vector effects describe, for good — its path the effected
    /// outline, the vector entries gone from its stack, the paint moved
    /// where the effect says. An oval becomes a polygon; a group with a
    /// Pathfinder effect becomes one polygon in its place (its id). The
    /// other effects stay live. `restore` is inverse-only: the item's
    /// previous state, put back as it was.
    ExpandAppearance {
        node: NodeId,
        #[serde(default)]
        restore: Option<String>,
    },
    /// Engine ADR 1039 — make a symbol definition `symbol_id` named `name`
    /// from the page items `sources` (copied whole, as a snippet copies
    /// them, into definition space: the centre of their union box becomes
    /// the registration point). With `replace` the sources leave the page
    /// and an instance `instance_id` takes their place, drawn exactly where
    /// they were (Illustrator's New Symbol). `instance_id: None` ⇒ the
    /// applier mints one; the applied op carries it.
    /// Inverse: `RestoreSymbolState`.
    CreateSymbol {
        symbol_id: String,
        name: String,
        sources: Vec<NodeId>,
        #[serde(default)]
        replace: bool,
        #[serde(default)]
        instance_id: Option<String>,
        #[serde(default)]
        nine_slice: Option<[f32; 4]>,
    },
    /// Engine ADR 1039 — edit the definition `symbol_id`: new artwork from
    /// `sources` (when non-empty; the revision moves on and every instance
    /// draws the new artwork, its registration point where the old one
    /// was), a new `name`, new 9-slice guides (`Some([])` clears them). With
    /// `replace` the sources become an instance, as for `CreateSymbol`.
    /// Inverse: `RestoreSymbolState`.
    RedefineSymbol {
        symbol_id: String,
        #[serde(default)]
        sources: Vec<NodeId>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        nine_slice: Option<Vec<f32>>,
        #[serde(default)]
        replace: bool,
        #[serde(default)]
        instance_id: Option<String>,
    },
    /// Engine ADR 1039 — place an instance `instance_id` of `symbol_id` on
    /// the spread `spread` (its `Self`), on top of its z-order:
    /// `transform` maps definition space to spread space.
    /// Inverse: `RestoreSymbolState`.
    PlaceSymbolInstance {
        symbol_id: String,
        spread: String,
        transform: [f32; 6],
        #[serde(default)]
        instance_id: Option<String>,
        #[serde(default)]
        nine_slice: Option<[f32; 4]>,
    },
    /// Engine ADR 1039 — Break Link to Symbol: the instance `instance`
    /// becomes the definition's artwork as native page items at the
    /// instance's place in the z-order (one group when there is more than
    /// one root or the instance overrides opacity or blending), under the
    /// ids `ids` / `story_ids` (pre-order: the wrapping group first, then
    /// each root's subtree; empty ⇒ minted).
    /// Inverse: `RestoreSymbolState`.
    BreakSymbolLink {
        instance: String,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
    },
    /// Engine ADR 1039 — remove the definition `symbol_id`; every instance
    /// of it is broken into native items first (so nothing disappears).
    /// Inverse: `RestoreSymbolState`.
    DeleteSymbol {
        symbol_id: String,
    },
    /// Engine ADR 1039, inverse-only — put back the symbol store, the
    /// spreads and the stories a symbol op changed. `state` is the JSON of
    /// the captured state (`apply/symbol.rs`); its inverse is the state it
    /// replaced.
    RestoreSymbolState {
        state: String,
    },
    /// W1.20 (groups v2) — move/scale/rotate a group AS A UNIT. Unlike
    /// the v1 `SetProperty(Group, FrameTransform)` arm (which stores
    /// only the group's own `ItemTransform` and relies on the editor to
    /// pair it with per-leaf rebase ops in a Batch), this op does the
    /// whole composition atomically: it sets the group's own stored
    /// transform to `transform` AND rebases every descendant leaf's
    /// EFFECTIVE `item_transform` by the spread-space delta
    /// `P * transform * inv(prev) * inv(P)` (`P` the frame of the groups
    /// holding this one; the identity for a top-level group), so the
    /// members follow the group rigidly (renderer + hit-test agree —
    /// both read each leaf's pre-baked effective transform). Nested
    /// groups keep their own transforms: they are stored relative to
    /// this group, as IDML stores them, and move with it. Inverse: the
    /// same op carrying the captured `prev` as the new transform.
    SetGroupTransform {
        group: String,
        /// New `ItemTransform` `[a, b, c, d, tx, ty]`, relative to the
        /// group holding this one (spread space for a top-level group);
        /// `None` ⇒ identity.
        #[serde(default)]
        transform: Option<[f32; 6]>,
        /// Inverse-only: the group's transform before this op. Wire
        /// callers omit it; the apply layer captures it for the
        /// inverse so undo restores the prior geometry exactly.
        #[serde(default)]
        prev: Option<[f32; 6]>,
        /// Inverse-only: every descendant leaf's stored `ItemTransform`
        /// as it was before the op this one undoes, in walk order. Put
        /// back verbatim instead of rebased, so an undo restores the model
        /// exactly — an explicit identity stays explicit, and no rounding
        /// creeps in (finding SH-203). Wire callers omit it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        leaves: Option<Vec<Option<[f32; 6]>>>,
    },
    CreateGradient {
        spec: GradientSpec,
    },
    /// Replace a gradient's stops / kind / name in place. Inverse:
    /// `EditGradient` carrying the prior spec.
    EditGradient {
        gradient_id: String,
        spec: GradientSpec,
    },
    /// Delete a gradient; inverse `CreateGradient` restores it.
    DeleteGradient {
        gradient_id: String,
    },
    /// Collection mutation — create a colour group. Inverse:
    /// `DeleteColorGroup`.
    CreateColorGroup {
        spec: ColorGroupSpec,
    },
    /// Replace a colour group's name / members in place. Inverse:
    /// `EditColorGroup` carrying the prior spec.
    EditColorGroup {
        group_id: String,
        spec: ColorGroupSpec,
    },
    /// Delete a colour group; inverse `CreateColorGroup` restores it.
    DeleteColorGroup {
        group_id: String,
    },
    /// W1.22 (engine gap 22) — create a `<NumberingList>` resource.
    /// Inverse: `DeleteNumberingList`. // rides v35 (added before first
    /// consumer sync — v35 bumped in W1.23 but is not yet tagged /
    /// published; highest tag is v0.34.0).
    CreateNumberingList {
        spec: NumberingListSpec,
    },
    /// W1.22 — replace a numbering list's name / continuity flags in
    /// place. Inverse: `EditNumberingList` carrying the prior spec.
    /// // rides v35.
    EditNumberingList {
        list_id: String,
        spec: NumberingListSpec,
    },
    /// W1.22 — delete a numbering list; inverse `CreateNumberingList`
    /// restores it. // rides v35.
    DeleteNumberingList {
        list_id: String,
    },
    /// Style-options editing — set one property on a *style definition*
    /// (not the selection). Reuses the `PropertyPath` + `Value`
    /// vocabulary of `SetProperty`, so the style-editor panel renders
    /// with the same primitive leaves as the Character / Paragraph
    /// panels (per the panel-catalog plan §5.3). `collection` picks the
    /// target stylesheet; `style_id` the entry. Inverse carries the
    /// prior value. Paragraph + character defs are covered; object /
    /// cell / table style property editing is a follow-up.
    SetStyleProperty {
        collection: StyleCollection,
        style_id: String,
        path: PropertyPath,
        value: Value,
    },
    /// Engine ADR 1018 — re-parent a style: `based_on` is the new parent's
    /// self id in the same collection, `None` the collection's root (no
    /// parent). Refused when the parent is missing, is the style itself,
    /// or inherits from it (a cycle). Inverse: the same op with the prior
    /// parent. // rides v76 (added before first consumer sync).
    SetStyleBasedOn {
        collection: StyleCollection,
        style_id: String,
        #[serde(default)]
        based_on: Option<String>,
    },
    /// Engine ADR 1018 — move the paragraphs touching story chars
    /// `[start, end)` (the caret's paragraph when `start == end`) to list
    /// level `level`, or by `delta` levels from where each stands (Word's
    /// Tab / Shift+Tab in a list), clamped to 1..=9. Inverse:
    /// `SetParagraphListState`. // rides v76.
    SetListLevel {
        story_id: String,
        start: u32,
        end: u32,
        #[serde(default)]
        level: Option<u32>,
        #[serde(default)]
        delta: Option<i32>,
    },
    /// Engine ADR 1018 — Word's Restart Numbering on the paragraphs
    /// touching `[start, end)`: their count starts again
    /// (`NumberingContinue` false), at `start_at` when given. With
    /// `continue_numbering`, the reverse (Continue Numbering: the count
    /// goes on). Inverse: `SetParagraphListState`. // rides v76.
    RestartNumbering {
        story_id: String,
        start: u32,
        end: u32,
        #[serde(default)]
        start_at: Option<i32>,
        #[serde(default)]
        continue_numbering: bool,
    },
    /// Engine ADR 1018 — inverse-only: put each listed paragraph's list
    /// level, `NumberingContinue` and `NumberingStartAt` back exactly.
    /// Inverse: the same op with the values it replaced.
    SetParagraphListState {
        story_id: String,
        entries: Vec<ParagraphListState>,
    },
    /// Engine ADR 1022 — a Word bookmark: text destination `self_id`
    /// (`HyperlinkTextDestination/<id>`) named `name`, standing at char
    /// `offset` of paragraph `paragraph` of story `story_id`, at position
    /// `index` of the story's destinations (the end when absent). `REF` and
    /// `PAGEREF` fields and cross-references find it by name. Inverse:
    /// `DeleteTextAnchor`. // rides v77.
    InsertTextAnchor {
        story_id: String,
        paragraph: u32,
        offset: u32,
        self_id: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        index: Option<u32>,
    },
    /// Engine ADR 1022 — delete the text destination `anchor_id` from the
    /// story that holds it, and the bookmarks going to it. Inverse:
    /// `InsertTextAnchor` at its old position (restoring the bookmarks
    /// through a batch). // rides v77.
    DeleteTextAnchor {
        anchor_id: String,
    },
    /// Engine ADR 1022 — inverse-only: story `story_id`'s destinations,
    /// whole (a JSON `Vec<StoryDestination>`), as an edit that moved
    /// paragraphs left them. Inverse: itself with the prior list.
    SetStoryDestinations {
        story_id: String,
        destinations_json: String,
    },
    /// Engine ADR 1022 — an index marker in paragraph `paragraph` of story
    /// `story_id` for the topic path `topic` (level 1 first, up to four
    /// levels), sorted by `sort_order` when given. Topics the document
    /// lacks are created, nested under their parents, as InDesign's New
    /// Page Reference makes them. Inverse: `RestoreIndexMarkers`. // rides v77.
    InsertIndexMarker {
        story_id: String,
        paragraph: u32,
        topic: Vec<String>,
        #[serde(default)]
        sort_order: Option<String>,
    },
    /// Engine ADR 1022 — inverse-only: the index markers of one paragraph
    /// and the document's topics and their nesting, whole, as they were.
    RestoreIndexMarkers {
        story_id: String,
        paragraph: u32,
        markers_json: String,
        topics_json: String,
        parents_json: String,
    },
    /// Engine ADR 1052 — set content control `control_id` of story
    /// `story_id` to `value`: free text, a list item's value or display
    /// text, a date (`YYYY-MM-DD`) or a checkbox state (`true` / `false`).
    /// The control's runs become one run with the value's text. Inverse:
    /// `RestoreContentControl`. // rides v78.
    SetContentControlValue {
        story_id: String,
        control_id: String,
        value: String,
    },
    /// Engine ADR 1052 — inverse-only: content control `control_id`'s runs
    /// replaced by `runs_json` (a JSON `CharacterRun` list, each carrying
    /// the control). Inverse: the same op with the runs it replaced.
    /// // rides v78.
    RestoreContentControl {
        story_id: String,
        control_id: String,
        runs_json: String,
    },
    /// Engine ADR 1022 — create, replace (`def_json`: a JSON `TOCStyleDef`)
    /// or delete (`None`) TOC style `toc_style_id`. Inverse: the same op
    /// with the prior definition. // rides v77.
    SetTocStyle {
        toc_style_id: String,
        #[serde(default)]
        def_json: Option<String>,
    },
    /// SDK Phase 5 (v1 sweep) — multi-target Bezier boolean op.
    /// `kept` is the survivor (its path is replaced with the
    /// result); `others` are the inputs that disappear. For
    /// Subtract, `kept` is the "top" path being subtracted from;
    /// `others` are subtracted. The apply layer:
    ///   1. Reads each input's path (anchors + subpath_starts).
    ///   2. Runs `pathfinder::pathfinder_boolean` (flo_curves
    ///      curve-preserving CSG; output is real Bezier curves).
    ///   3. Builds an internal Batch:
    ///      `SetProperty(kept, FramePath, result)` +
    ///      `RemoveNode(other)` per other.
    ///   4. Applies the Batch; returns it as the AppliedOperation
    ///      so undo reverses the whole pathfinder in one Cmd-Z.
    PathfinderBoolean {
        kept: NodeId,
        others: Vec<NodeId>,
        // `kind` is reserved by serde for the enum discriminator
        // tag (`#[serde(tag = "kind")]` above) — use `opKind` on
        // the wire to disambiguate.
        #[serde(rename = "opKind")]
        op_kind: PathfinderKind,
    },
    /// B-22 — the REGION-level Pathfinder verbs, all six over one
    /// planar arrangement of `elements` (see [`crate::planar`]).
    /// `elements` is in TOP-TO-BOTTOM stacking order — index 0 is the
    /// frontmost object, the same convention `PathfinderBoolean`'s
    /// `kept`-is-top already uses.
    ///
    /// The apply layer resolves the arrangement's faces once, maps them
    /// to result regions per the verb, then builds an internal Batch —
    /// `SetProperty(ClosePath restore-branch)` on each input that
    /// carries a result, `InsertNode(Polygon)` for every extra region,
    /// `RemoveNode` for inputs left with nothing — and returns that
    /// Batch's inverse. One Cmd-Z restores every original.
    PathfinderRegion {
        elements: Vec<NodeId>,
        verb: PathfinderRegionVerb,
    },
    /// B-22 — Shape Builder's click/drag output: ONE element built from
    /// the selected faces of the arrangement of `elements`, united.
    /// `faces` carries the stable ids `requestPlanarRegions` reported.
    /// `mode` selects the named faces (`Keep`) or every other face
    /// (`Remove`; with no face named that is every face, so the op unites
    /// its inputs). The result is written onto the topmost input covering
    /// a selected face; every other input is removed — a face outside the
    /// selection is not kept. A Shape Builder that leaves the faces its
    /// gesture did not cross assembles those pieces itself and unites
    /// only the crossed faces through this op. Rides the same Batch
    /// machinery as `PathfinderRegion`.
    PathfinderFaces {
        elements: Vec<NodeId>,
        faces: Vec<String>,
        mode: FaceSelectMode,
    },
    /// Wave B — weld two OPEN single-contour path elements into one
    /// (InDesign's Join). The nearest endpoint pair of `kept` and
    /// `other` connects; `other`'s anchors are appended onto `kept`'s
    /// contour in the matching orientation and `other` is deleted.
    /// Coincident weld endpoints merge into one anchor; if BOTH
    /// endpoint pairs are coincident the result is a closed ring.
    ///
    /// Mirrors `PathfinderBoolean`'s machinery: the apply layer builds
    /// an internal Batch — `SetProperty(kept, ClosePath restore-branch,
    /// joined triple)` + `RemoveNode(other)` — and returns the Batch's
    /// inverse, so one Cmd-Z restores BOTH elements (the kept path's
    /// prior `(anchors, subpath_starts, subpath_open)` triple verbatim,
    /// the other element through the same `NodeSpec` capture RemoveNode
    /// always takes). Non-path, closed, or multi-contour inputs are
    /// rejected with an honest error and mutate nothing.
    JoinPaths {
        kept: NodeId,
        other: NodeId,
    },
    /// B-18 nested content (InDesign **paste-into**) — nest an
    /// existing TOP-LEVEL page item inside a container Rectangle /
    /// Oval / Polygon. The child leaves `frames_in_order` (its z slot
    /// is captured into the inverse) and joins the container's
    /// `Spread::nested_children` entry; the renderer then paints it
    /// clipped by the container's outline. **Geometry is preserved in
    /// document (spread) space**: the child's `item_transform` is not
    /// touched — the model stores nested transforms composed into
    /// spread space (the group-member convention), and the writer
    /// derives IDML's parent-relative form on export. `child_index`
    /// is the slot within the container's child list — inverse-only
    /// (redo restores the exact slot); `None` appends on top,
    /// InDesign's paste order. Validation (apply): container and
    /// child exist in the SAME spread, the container kind is
    /// Rectangle/Oval/Polygon, the child is a leaf page item
    /// (groups stay top-level — B-18 residual), the child is
    /// currently top-level (not grouped, not already nested), and
    /// nesting introduces no cycle. Inverse:
    /// `ReleaseFrom { child, restore_slot }` — one Cmd-Z pops the
    /// child back to its exact stacking position.
    PasteInto {
        container: NodeId,
        child: NodeId,
        #[serde(default)]
        child_index: Option<usize>,
    },
    /// B-18 — the inverse gesture: pop a nested child out of its
    /// container back to top level, world transform preserved (the
    /// stored transform is already spread-space, so the release is
    /// pure bookkeeping — the item does not move on canvas).
    /// `restore_slot` is the `frames_in_order` slot to re-insert at —
    /// inverse-only (undo-of-pasteInto restores the exact stacking
    /// position); `None` appends on top. Inverse:
    /// `PasteInto { container, child, child_index }` with the host
    /// and slot captured at apply time.
    ReleaseFrom {
        child: NodeId,
        #[serde(default)]
        restore_slot: Option<usize>,
    },
    /// C-28 — make an existing TOP-LEVEL page item the OPACITY MASK of
    /// another item on the same spread. The mask item leaves
    /// `frames_in_order` (its z slot is captured into the inverse) and
    /// joins the target's `Spread::opacity_masks` entry; the renderer
    /// then paints the target under a soft mask whose coverage comes
    /// from the mask item's artwork. Unlike `PasteInto` — a hard
    /// binary clip — this is CONTINUOUS coverage, so a black→white
    /// gradient fades the target out.
    ///
    /// **Geometry is untouched on both sides** (same convention as
    /// `PasteInto`): the mask covers what it geometrically overlaps.
    /// Validation (apply): both items exist on the SAME spread; both
    /// are Rectangle / Oval / GraphicLine / Polygon (a TextFrame's
    /// glyphs are emitted outside the mask bracket, so it is rejected
    /// with an error saying so); they are not the same item; the mask
    /// item is currently top-level (not grouped, not pasted-in, not
    /// already a mask); and the target carries no mask yet. Inverse:
    /// `ReleaseOpacityMask { target, restore_slot }` — one Cmd-Z pops
    /// the artwork back to its exact stacking position.
    ApplyOpacityMask {
        target: NodeId,
        mask: NodeId,
        #[serde(default)]
        mask_type: OpacityMaskMode,
        #[serde(default)]
        invert: bool,
        /// Illustrator's Clip (`paged_model::OpacityMask::clip`); on by
        /// default.
        #[serde(default = "crate::operation::default_true")]
        clip: bool,
    },
    /// C-28 — the inverse gesture: drop the mask relation and pop the
    /// artwork back to top level, world transform preserved (the
    /// stored transform was never touched, so nothing moves on
    /// canvas — the artwork simply becomes its own visible object
    /// again, exactly like Illustrator's Release Opacity Mask).
    /// `restore_slot` is **inverse-only**; `None` stacks on top.
    /// Inverse: `ApplyOpacityMask` with the mask id, mode and invert
    /// flag captured at apply time.
    ReleaseOpacityMask {
        target: NodeId,
        #[serde(default)]
        restore_slot: Option<usize>,
    },
    /// C-29 — attach an EXISTING story to an EXISTING path element,
    /// producing the `<TextPath>` the renderer already consumes
    /// (InDesign's Type on a Path). `host` must be a Rectangle /
    /// GraphicLine / Polygon — the kinds that carry `text_paths` and
    /// that the renderer's text-path pass walks. Validation (apply):
    /// the host exists and is one of those kinds; the story exists;
    /// the story is not already flowing into a text frame or onto
    /// another path (one story, one flow). Inverse:
    /// `DetachTextFromPath { host, index, restore }`.
    AttachTextToPath {
        host: NodeId,
        story_id: String,
        #[serde(default)]
        spec: TextPathSpec,
    },
    /// C-29 — remove a `<TextPath>` link from its host. **The story
    /// survives**: `AttachTextToPath` only ever *linked* an existing
    /// story, so unlinking is its exact inverse (InDesign's "Delete
    /// Type from Path" also deletes the text — the right gesture, but
    /// the wrong inverse, since it would destroy content the apply
    /// never created). `index` and `restore` are **inverse-only**:
    /// `index` names the slot on hosts carrying more than one
    /// `<TextPath>`, `restore` carries the removed entry's knobs so
    /// redo re-creates it identically. A user-initiated detach passes
    /// `None` for both and takes slot 0. Inverse:
    /// `AttachTextToPath` with the story id + knobs captured at apply
    /// time — or, for an entry those knobs do not rebuild (an imported
    /// one holding its `Self`, `PathEffect` or `PathAlignment`, or one
    /// that is not the host's last), the host's snapshot
    /// (`ExpandAppearance { restore }`).
    DetachTextFromPath {
        host: NodeId,
        #[serde(default)]
        index: Option<usize>,
        #[serde(default)]
        restore: Option<TextPathSpec>,
    },
    /// W0.5 — thread two text frames: rewrite `from`'s
    /// `NextTextFrame` to point at `to` so the story reflows into
    /// `to` on overflow. Validation (apply): both frames exist; `to`
    /// owns no story content of its own (InDesign only threads into
    /// empty frames); the link must not create a cycle (walk the
    /// existing chain). Invalidation: the story reflows. Inverse:
    /// `UnlinkFrames { frame: from }` (with the prior `next_text_frame`
    /// captured so undo restores any pre-existing link target).
    LinkFrames {
        from: String,
        to: String,
    },
    /// W0.5 — break the thread leaving `frame`: clear its
    /// `NextTextFrame`. Inverse re-links to the captured prior target
    /// via `LinkFrames`. The `prev_next` field is **inverse-only** —
    /// when set, `apply` restores `frame.next_text_frame` to it
    /// instead of clearing (so `UnlinkFrames` can serve as
    /// `LinkFrames`'s undo without a separate variant).
    UnlinkFrames {
        frame: String,
        #[serde(default)]
        prev_next: Option<String>,
        /// Inverse-only, and the other half of undoing a link.
        ///
        /// Threading is two facts, not one: the source points forward
        /// AND the target joins the source's story. Undo therefore has
        /// to put the target back on its own story, or the frame keeps
        /// rendering content it is no longer threaded to.
        ///
        /// `(target, parent_story, reserved)` — the story the target
        /// carried BEFORE the link. Absent on a user-initiated unlink,
        /// which has nothing to restore.
        #[serde(default)]
        restore_target: Option<(String, Option<String>, Option<String>)>,
    },
    /// W0.5 — apply a named paragraph or character style to a story
    /// range. Delegates to the same run/paragraph splitter as
    /// `SetProperty(AppliedCharacterStyle / AppliedParagraphStyle)`;
    /// the inverse is a `Batch` of per-segment style restorations the
    /// splitter captures. `scope` picks character- vs paragraph-level.
    ApplyStyle {
        story_id: String,
        start: u32,
        end: u32,
        /// `ParagraphStyle/<id>` or `CharacterStyle/<id>` ref.
        style: String,
        scope: StyleScope,
        /// v55 — cell qualifier. `None` ⇒ `[start, end)` addresses the story's
        /// BODY paragraphs; `Some` ⇒ it addresses the named table cell's own
        /// paragraph stream (cell-local offsets), mirroring `InsertText.cell`.
        /// Closes the "cell text can only pour at the default formatting" gap.
        #[serde(default)]
        cell: Option<CellAddr>,
        /// v65 — paragraph address (RFI C-53). `Some(i)` at paragraph scope
        /// styles exactly paragraph `i` of the stream (body, or `cell`'s own)
        /// and ignores `[start, end)`. It is the only way to name ONE empty
        /// paragraph: in the contiguous character space consecutive empty
        /// paragraphs share an offset.
        #[serde(default)]
        paragraph: Option<u32>,
    },
    /// W0.5 — insert a field marker (e.g. the auto current-page-number
    /// marker, U+E018) into a story at a character offset. v1 supports
    /// `PageNumber` only; `field` is extensible. Implemented as a
    /// single-character text insertion, so the inverse is a
    /// `DeleteRange` of that one character.
    InsertField {
        story_id: String,
        offset: u32,
        field: FieldKind,
        /// v69 — the insertion point in the `ContentSelection` unit
        /// (UTF-8 bytes plus one synthetic `\n` per paragraph boundary —
        /// the unit `insertText` and the editor's text caret use). When
        /// present it REPLACES `offset`: the engine converts it against the
        /// story as it is at apply time (so a batch that typed first still
        /// lands right) and echoes the resolved char `offset`. Lets a caller
        /// holding a caret place a field without converting units itself.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        content_offset: Option<u32>,
    },
    /// W0.5 — inverse-only companion to `InsertField`: remove the
    /// single field-marker character at `offset` (for a
    /// `FieldKind::Placeholder`, remove the whole tagged run starting
    /// at `offset`). Inverse re-inserts it via `InsertField`; for a
    /// placeholder the inverse captures the run's CURRENT value so a
    /// delete after re-resolution undoes faithfully.
    DeleteField {
        story_id: String,
        offset: u32,
        field: FieldKind,
    },
    /// v52 — insert an image-bearing anchored Rectangle into a story,
    /// anchored at the paragraph containing character `offset`. Sizes the
    /// frame `width`×`height` pt and sets `image_uri` as the frame's image
    /// link (the renderer's existing anchored-Rectangle image path, see
    /// `paged-renderer` `anchored.rs`, draws it inline). `self_id` is minted
    /// by the wire layer so the outcome can report a `createdId`. The inverse
    /// is a `RemoveAnchoredFrame` of that id. This is the CREATE door the
    /// anchored-object model always lacked (parse + render + property edits
    /// already existed).
    InsertAnchoredFrame {
        story_id: String,
        offset: u32,
        width: f32,
        height: f32,
        #[serde(default)]
        image_uri: Option<String>,
        self_id: String,
        /// v65 — paragraph address (RFI C-53). `Some(i)` anchors the frame
        /// in paragraph `i` of the story; `offset` stays the story offset
        /// and is clamped into that paragraph. An empty paragraph (a
        /// picture alone on its line) has no offset of its own otherwise.
        #[serde(default)]
        paragraph: Option<u32>,
        /// Engine ADR 1050 — a graphic frame (the v52 default) or a TEXT
        /// frame holding its own story, `frame_story`.
        #[serde(default)]
        frame_kind: AnchoredFrameInsertKind,
        /// Engine ADR 1050 — the story a text frame holds, minted by the
        /// wire layer. Created empty when it does not exist (the insert's
        /// inverse then removes it again); an existing story is attached,
        /// which is how the undo of a removal gets its text back.
        #[serde(default)]
        frame_story: Option<String>,
        /// Engine ADR 1050 — wrap, z-order, overlap and a text frame's
        /// insets. `None`: none of them (the v52 frame).
        #[serde(default)]
        layout: Option<AnchoredLayoutSpec>,
        /// Inverse-only: the whole frame a `RemoveAnchoredFrame` took out
        /// (JSON of `paged_model::AnchoredFrame`), put back verbatim — its
        /// anchoring settings, look and layout included. Wins over the
        /// fields above.
        #[serde(default)]
        restore: Option<String>,
        /// Engine ADR 1050 — the table cell whose paragraphs `paragraph`
        /// and `offset` address (a picture in a cell); `None`: the story's
        /// body.
        #[serde(default)]
        cell: Option<CellAddr>,
    },
    /// v52 — inverse-only companion to `InsertAnchoredFrame`: remove the
    /// anchored frame `self_id` from whichever paragraph of `story_id` holds
    /// it. The inverse re-inserts it (carrying its size + image link).
    RemoveAnchoredFrame {
        story_id: String,
        self_id: String,
    },
    /// v53 — the hyperlink CREATE door. Tag the runs of `story_id` in
    /// `[start, end)` (contiguous char offsets — the `apply::character`
    /// address space) with `source_id`, and register the two designmap
    /// resources a native clickable link needs: a `Hyperlink` (whose
    /// `source` is `source_id`, `destination` is `dest_id`) and a
    /// `HyperlinkDestination::Url(url)` under `dest_id`. All three ids are
    /// minted by the wire layer (mirroring `InsertAnchoredFrame`); the
    /// renderer's existing `links.rs` resolution (run → `Hyperlink.source`
    /// → `destination` → URL) then makes the span clickable. The
    /// hyperlink-object model (parse + render) already existed; this is the
    /// CREATE mutation it lacked. Inverse: `RemoveHyperlink`.
    InsertHyperlink {
        story_id: String,
        start: u32,
        end: u32,
        url: String,
        source_id: String,
        dest_id: String,
        hyperlink_id: String,
        /// v70 — a link to this page (its `Self` id) rather than `url`.
        #[serde(default)]
        page: Option<String>,
    },
    /// v0.71.13 — insert a footnote (ADR 163): its reference at contiguous
    /// story char `offset` (a reference marker character) and the note,
    /// whose text opens with its number and the document's separator,
    /// then `text`. `footnote_id` is the note's `Self`. `restore` is
    /// inverse-only: the removed note's paragraphs (JSON), put back as
    /// they were. Inverse: `RemoveFootnote`.
    InsertFootnote {
        story_id: String,
        offset: u32,
        /// The paragraph `offset` stands in, when it names one: the end of
        /// a paragraph and the start of the next share an offset.
        #[serde(default)]
        paragraph: Option<u32>,
        footnote_id: String,
        text: String,
        #[serde(default)]
        restore: Option<String>,
    },
    /// v0.71.13 — remove a footnote: its reference marker and the note.
    /// Inverse: `InsertFootnote` carrying the note's paragraphs.
    RemoveFootnote {
        story_id: String,
        footnote_id: String,
    },
    /// v72 — insert an editorial note (ADR 172): its place, a
    /// [`paged_model::NOTE_MARKER`] character, at contiguous story char
    /// `offset` (the `InsertFootnote` address space), and note `note_id`
    /// with `text` (paragraphs separated by U+000D), `user` as its
    /// `UserName` and `date` as its creation and modification dates.
    /// `restore` is inverse-only: the deleted note (JSON), put back as it
    /// was. Inverse: `DeleteNote`.
    InsertNote {
        story_id: String,
        offset: u32,
        #[serde(default)]
        paragraph: Option<u32>,
        note_id: String,
        text: String,
        #[serde(default)]
        user: Option<String>,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        restore: Option<String>,
    },
    /// v72 — set note `note_id`'s text and its modification date, both
    /// verbatim (`None` clears the date). Inverse: `EditNote` with what it
    /// replaced.
    EditNote {
        note_id: String,
        text: String,
        #[serde(default)]
        modification_date: Option<String>,
    },
    /// v72 — delete note `note_id` and its place. Inverse: `InsertNote`
    /// carrying the note.
    DeleteNote {
        note_id: String,
    },
    /// v74 — accept the tracked deletion whose place stands at contiguous
    /// story char `offset` (D-01): the text stays deleted, the change goes.
    /// Inverse: `RestoreTrackedChange`.
    AcceptTrackedChange {
        story_id: String,
        offset: u32,
    },
    /// v74 — reject the tracked deletion at `offset` (D-01): its text comes
    /// back where its place stood. Inverse: `RestoreTrackedChange`.
    RejectTrackedChange {
        story_id: String,
        offset: u32,
    },
    /// v74 — inverse-only: take out the `remove` chars at `offset` and put
    /// tracked deletion `change` (JSON) and its place back there. Inverse:
    /// the accept or reject it undoes.
    RestoreTrackedChange {
        story_id: String,
        offset: u32,
        remove: u32,
        change: String,
    },
    /// Engine ADR 1040 — record tracked change `change` over story chars
    /// `[start, end)` (of `cell`'s stream when set), or on paragraph
    /// `paragraph` for the paragraph kinds. What an importer writes for
    /// Word's `w:ins` / `w:del` / `w:rPrChange` / `w:pPrChange`, and what a
    /// tracked edit lowers to. Inverse: `RestoreParagraphs`.
    RecordChange {
        story_id: String,
        #[serde(default)]
        cell: Option<CellAddr>,
        start: u32,
        end: u32,
        #[serde(default)]
        paragraph: Option<u32>,
        change: ChangeSpec,
    },
    /// Engine ADR 1040 — accept tracked change `id` (all its runs and
    /// marks), every change by `author`, or every change; in story
    /// `story_id` only when set. An insertion's text stays, a deletion's
    /// goes, a formatting change keeps the new formatting. Inverse: the
    /// stories restored (`RestoreStoryReview`).
    AcceptChange {
        #[serde(default)]
        story_id: Option<String>,
        #[serde(default)]
        id: Option<String>,
        #[serde(default)]
        author: Option<String>,
    },
    /// Engine ADR 1040 — reject: an insertion's text goes, a deletion's
    /// stays, a formatting change puts the formatting before it back.
    /// Scoped as `AcceptChange`.
    RejectChange {
        #[serde(default)]
        story_id: Option<String>,
        #[serde(default)]
        id: Option<String>,
        #[serde(default)]
        author: Option<String>,
    },
    /// Engine ADR 1020 — a comment on story chars `[start, end)`; with
    /// `comment.parentId` a reply (the range is the thread's). The id is
    /// `comment.id` (the canvas mints one when absent). Inverse:
    /// `RestoreStoryReview`.
    InsertComment {
        story_id: String,
        #[serde(default)]
        cell: Option<CellAddr>,
        start: u32,
        end: u32,
        comment: CommentSpec,
    },
    /// Engine ADR 1020 — Resolve (or reopen) comment `comment_id`'s
    /// thread. Inverse: `RestoreStoryReview`.
    ResolveComment {
        comment_id: String,
        resolved: bool,
    },
    /// Engine ADR 1020 — delete comment `comment_id`: a root takes its
    /// replies and its range. Inverse: `RestoreStoryReview`.
    DeleteComment {
        comment_id: String,
    },
    /// Engine ADR 1020 — rewrite comment `comment_id`'s text (and date).
    /// Inverse: `RestoreStoryReview`.
    EditComment {
        comment_id: String,
        text: String,
        #[serde(default)]
        date: Option<String>,
    },
    // rides v78 (added before first consumer sync): the ADR 1055 comment threads.
    /// Engine ADR 1055 — a comment thread on something other than a text
    /// range: a page item, a page point, a region or a module address. The
    /// root is `comment`; its id is the thread's. Inverse:
    /// `RestoreCommentThreads`.
    InsertCommentThread {
        anchor: CommentAnchorSpec,
        /// `"comment"` (default) or `"note"`.
        #[serde(default)]
        thread_kind: Option<String>,
        comment: CommentSpec,
    },
    /// Engine ADR 1055 — a reply in thread `thread_id` (a document thread;
    /// a text thread is replied to with `InsertComment` and a `parentId`).
    /// A note takes no replies. Inverse: `RestoreCommentThreads`.
    ReplyCommentThread {
        thread_id: String,
        comment: CommentSpec,
    },
    /// Engine ADR 1055 — move thread `thread_id` to a new anchor (also how a
    /// thread whose target was deleted is re-anchored). Inverse:
    /// `RestoreCommentThreads`.
    SetCommentAnchor {
        thread_id: String,
        anchor: CommentAnchorSpec,
    },
    /// Engine ADR 1055 — add or update an author of the people list.
    /// Inverse: `RestoreCommentThreads`.
    SetPerson {
        person: PersonSpec,
    },
    /// Engine ADR 1056 — replace the document's theme (colour slots, font
    /// scheme) with `theme`, keeping the source part of the theme it replaces
    /// (the format scheme lives there) and marking the theme edited. The
    /// swatches that follow a theme slot take their new colours in the same
    /// step. Inverse: `RestoreTheme`.
    SetTheme {
        theme: ThemeSpec,
    },
    /// Engine ADR 1056 — set the colour of theme slot `slot` (`dk1` …
    /// `folHlink`) to `value` (`RRGGBB`). Needs a theme. Inverse: `RestoreTheme`.
    SetThemeColor {
        slot: String,
        value: String,
    },
    /// Engine ADR 1056 — set the `major` (headings) or `minor` (body) font
    /// set of the theme. Needs a theme. Inverse: `RestoreTheme`.
    SetThemeFonts {
        which: String,
        fonts: ThemeFontsSpec,
    },
    /// Inverse-only (engine ADR 1056) — set the document's theme to what it
    /// was (`None`: no theme). Its inverse carries what it replaced.
    RestoreTheme {
        #[serde(default)]
        theme_json: Option<String>,
        /// The `[id, value]` pairs of the swatches that follow a theme slot,
        /// as they were (JSON); `None` leaves the swatches alone.
        #[serde(default)]
        swatches_json: Option<String>,
        /// Engine ADR 1057 — every swatch's `[id, themeRef, value]` as it was
        /// (JSON); `None` leaves the swatches' references alone.
        #[serde(default)]
        refs_json: Option<String>,
        /// Engine ADR 1057 — the styles' `[kind, id, font, fontRef]` as they
        /// were (JSON); `None` leaves the styles alone.
        #[serde(default)]
        styles_json: Option<String>,
    },
    /// Engine ADR 1057 — make a theme from swatches: each `slots` entry sets
    /// a slot to its (plain RGB) swatch's colour and the swatch follows it;
    /// with `relink`, every other plain RGB swatch that is an exact Office
    /// tint of a slot follows that slot with the tint. Refused when the
    /// document has a theme. Inverse: `RestoreTheme`.
    CreateThemeFromSwatches {
        #[serde(default)]
        name: String,
        slots: Vec<ThemeSlotSwatchSpec>,
        #[serde(default)]
        relink: bool,
    },
    /// Engine ADR 1057 — make a paragraph or character style follow the
    /// theme's `major` or `minor` font (its face becomes that set's Latin
    /// face now and after every theme change), or with `which` absent stop
    /// following (the face stays). Inverse: `RestoreTheme`.
    SetStyleThemeFont {
        collection: StyleCollection,
        style_id: String,
        #[serde(default)]
        which: Option<String>,
    },
    /// Inverse-only (engine ADR 1055) — set the document's comment threads
    /// and people list to what they were. Its inverse carries what it replaced.
    RestoreCommentThreads {
        threads_json: String,
        people_json: String,
    },
    /// Inverse-only (engines ADR 1040 / 1020) — set story `story_id`'s
    /// paragraphs (when `paragraphs_json` is set) and comment threads to
    /// what they were. Its inverse carries what it replaced.
    RestoreStoryReview {
        story_id: String,
        #[serde(default)]
        paragraphs_json: Option<String>,
        comments_json: String,
    },
    /// v72 — create bookmark `bookmark_id` named `name` (ADR 173) under
    /// `parent` (the top level when `None`) at `index` among its children
    /// (the end when `None`), going to destination `destination` or else
    /// to page `page` through a new page destination `dest_id`. Inverse:
    /// `RestoreBookmarks`.
    CreateBookmark {
        bookmark_id: String,
        name: String,
        #[serde(default)]
        parent: Option<String>,
        #[serde(default)]
        index: Option<u32>,
        #[serde(default)]
        destination: Option<String>,
        #[serde(default)]
        page: Option<String>,
        dest_id: String,
    },
    /// v72 — delete bookmark `bookmark_id`, the bookmarks under it and the
    /// page destinations nothing else goes to. Inverse: `RestoreBookmarks`.
    DeleteBookmark {
        bookmark_id: String,
    },
    /// v72 — rename bookmark `bookmark_id`. Inverse: `RestoreBookmarks`.
    RenameBookmark {
        bookmark_id: String,
        name: String,
    },
    /// v72 — move bookmark `bookmark_id` and the bookmarks under it under
    /// `parent` (the top level when `None`) at `index` among its children
    /// (the end when `None`). Inverse: `RestoreBookmarks`.
    MoveBookmark {
        bookmark_id: String,
        #[serde(default)]
        parent: Option<String>,
        #[serde(default)]
        index: Option<u32>,
    },
    /// v73 — insert an endnote (ADR 174): its reference at contiguous
    /// story char `offset` (an endnote reference character) and its range
    /// `range_id` in the endnote story, after the range of the reference
    /// before it (the opening mark, its number, the separator, `text`, the
    /// closing mark). `restore` is inverse-only: the deleted note (JSON),
    /// put back as it was. The document must hold an endnote story
    /// (`CreateEndnoteStory`). Inverse: `DeleteEndnote`.
    InsertEndnote {
        story_id: String,
        offset: u32,
        #[serde(default)]
        paragraph: Option<u32>,
        endnote_id: String,
        range_id: String,
        text: String,
        #[serde(default)]
        restore: Option<String>,
    },
    /// v73 — delete endnote `endnote_id`: its reference and its range, with
    /// the break before it. Inverse: `InsertEndnote` carrying the note.
    DeleteEndnote {
        endnote_id: String,
    },
    /// v73 — the endnote story a first endnote makes (ADR 174): a page at
    /// the end (`spread_id` / `page_id`, minted when `None`), text frame
    /// `frame_id` over its margin box as the `<EndnoteTextFrame>`, and story
    /// `story_id` in it, the endnote story, holding the title. Inverse: the
    /// frame's and the page's removal.
    CreateEndnoteStory {
        #[serde(default)]
        spread_id: Option<String>,
        #[serde(default)]
        page_id: Option<String>,
        frame_id: String,
        story_id: String,
    },
    /// v72 — inverse-only: put the bookmarks, their nesting and the
    /// hyperlink destinations back as captured (`state`, JSON). Inverse:
    /// another `RestoreBookmarks`.
    RestoreBookmarks {
        state: String,
    },
    /// v53 — inverse-only companion to `InsertHyperlink`: clear the
    /// `hyperlink_source == source_id` tag from every run of `story_id` and
    /// drop the `Hyperlink`/`HyperlinkDestination` addressed by
    /// `hyperlink_id`/`dest_id`. The inverse re-creates the link (carrying
    /// the span it was tagged over + the URL).
    RemoveHyperlink {
        story_id: String,
        start: u32,
        end: u32,
        url: String,
        source_id: String,
        dest_id: String,
        hyperlink_id: String,
        /// v70 — the page the link went to, so the inverse recreates it.
        #[serde(default)]
        page: Option<String>,
    },
    /// Engine ADR 1026 — make page item `item_id` the source of a new
    /// hyperlink (a `HyperlinkPageItemSource`) to `url`, or to page `page`
    /// when given: a clickable shape, a PowerPoint shape's click action.
    /// Inverse: `DeleteHyperlink`, which removes the source with the link.
    InsertItemHyperlink {
        item_id: String,
        url: String,
        #[serde(default)]
        page: Option<String>,
        #[serde(default)]
        name: Option<String>,
        source_id: String,
        dest_id: String,
        hyperlink_id: String,
    },
    /// v0.71.13 — delete hyperlink `hyperlink_id` of any origin (ADR 164):
    /// every run its source tags stops linking, the record goes, and so
    /// does its URL or page destination when nothing else points at it.
    /// Inverse: `RestoreHyperlink`.
    DeleteHyperlink {
        hyperlink_id: String,
    },
    /// v0.71.13 — edit hyperlink `hyperlink_id` (ADR 164): `name` renames it
    /// (empty clears it); `page` or else `url` sends it somewhere new,
    /// rewriting its own destination of that kind in place, or moving it to
    /// a new destination `dest_id` when its destination is shared, a text
    /// anchor or of the other kind. Inverse: `RestoreHyperlink`.
    EditHyperlink {
        hyperlink_id: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        url: Option<String>,
        #[serde(default)]
        page: Option<String>,
        dest_id: String,
    },
    /// v0.71.13 — inverse-only: put a hyperlink back as captured (`state`, JSON):
    /// the record where it stood, its destinations as they were, and its
    /// source tag over the same runs. Inverse: another `RestoreHyperlink`.
    RestoreHyperlink {
        state: String,
    },
    /// v43 (D-01) — update the cached display value of the
    /// `FieldKind::Placeholder` run containing the story char
    /// `offset` (offsets come fresh from the
    /// `RequestDocumentPlaceholders` read door; the echoed op and its
    /// inverse are normalised to the run's START offset). `value:
    /// None` returns the field to its unresolved `<key>` display.
    /// Re-resolving is ONE undoable step: the inverse carries the
    /// prior value. The hosting story reflows.
    SetFieldValue {
        story_id: String,
        offset: u32,
        #[serde(default)]
        value: Option<String>,
    },
    /// v43 (D-14) — place (or clear) an image asset on a graphic
    /// frame. `frame` must be a Rectangle / Oval / Polygon. Sets the
    /// frame's `image_link` (the same `LinkResourceURI` lane parsed
    /// placed images use — the renderer resolves it through
    /// `AssetResolver::resolve_image` and renders the image iff the
    /// resolver serves the uri; an unreachable uri leaves the frame
    /// rendering exactly as before). `image_uri: None` clears the
    /// link (the inverse lane for place-onto-empty). `fit` writes the
    /// IDML `FittingOnEmptyFrame` vocabulary (`Proportionally` |
    /// `FillProportionally` | `FitContentToFrame` | `ContentAwareFit`;
    /// the same strings `PropertyPath::FrameFittingType` reads/writes,
    /// Rectangle-only — IDML nests `<FrameFittingOption>` only there):
    /// `Some("")` clears, `None` leaves the fitting untouched. Inverse
    /// restores the prior link/fit.
    PlaceImage {
        frame: NodeId,
        #[serde(default)]
        image_uri: Option<String>,
        #[serde(default)]
        fit: Option<String>,
    },
    /// C-1 Stage B (pixel save-back) — replace a placed graphic frame's
    /// INLINE image bytes (the decoded `image_bytes` lane the renderer
    /// prefers over a `<Link>` uri). The companion to the per-drag
    /// `SubmitPixelLayer` preview: where that ephemerally composites tiles
    /// over the frame during a gesture, this COMMITS the processed result
    /// as a single undoable document mutation. `frame` must be a Rectangle
    /// / Oval / Polygon. `bytes: Some(_)` installs the new inline payload
    /// (typically a freshly-encoded PNG/JPEG from the plugin pipeline) and
    /// marks the frame an image element (`has_image_element = true`) so it
    /// renders even when no `<Image>` was parsed; `bytes: None` clears the
    /// inline payload (the save-back-of-a-delete lane). The apply layer
    /// captures the prior bytes + prior `has_image_element` so the inverse
    /// (another `ReplaceImageBytes`, carrying `prior_has_image_element`)
    /// restores them losslessly — was-absent restores to absent. Does NOT
    /// touch `image_link` / `image_item_transform`: bytes outrank the link
    /// in the renderer (the same precedence parsed inline-CDATA images
    /// get), and the transform stays so the bytes land in the same place.
    ReplaceImageBytes {
        frame: NodeId,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        bytes: Option<Vec<u8>>,
        /// Inverse-only: the frame's `has_image_element` flag BEFORE the
        /// op, restored by the inverse. `None` on a forward op (the apply
        /// layer always sets it true; the inverse carries the captured
        /// prior). A forward op MAY also set it explicitly — the apply
        /// layer treats `None` as "true" for the forward direction.
        #[serde(default)]
        prior_has_image_element: Option<bool>,
    },
    /// Engine ADR 1308 — relink a placed picture: SET the graphic frame's
    /// link source (`image_uri`, IDML `LinkResourceURI`), its embedded
    /// bytes (`bytes`, the inline lane the renderer prefers over the link:
    /// the new source's contents when the host has them, absent to let the
    /// link draw), the picture's transform inside the frame
    /// (`image_transform`, IDML `<Image ItemTransform>`) and the link's
    /// recorded metadata (`metadata_json`, an `ImageMetadata` as JSON;
    /// absent drops the old source's colour space and ppi), in one step.
    /// Every field is set as given (absent clears), so the inverse is the
    /// same op with the values it replaced. The frame's box, path and
    /// fitting are untouched. `frame` is a Rectangle / Oval / Polygon.
    RelinkImage {
        frame: NodeId,
        #[serde(default)]
        image_uri: Option<String>,
        #[serde(default)]
        #[tsify(type = "number[] | null")]
        bytes: Option<Vec<u8>>,
        #[serde(default)]
        image_transform: Option<[f32; 6]>,
        #[serde(default)]
        metadata_json: Option<String>,
        /// Inverse-only: the frame's `has_image_element` to restore;
        /// absent (a forward relink) makes it an image frame.
        #[serde(default)]
        has_image_element: Option<bool>,
    },
    /// W0.5 — insert a ruler guide on the spread `spread_id`.
    /// `position` is the page-local coordinate on the perpendicular
    /// axis (x for Vertical, y for Horizontal); `page_index` is the
    /// zero-based page within the spread. `guide_id` is normally
    /// `None` (apply mints a deterministic `Guide/u<n>` recorded on
    /// the op echo); set verbatim by the inverse so redo re-creates
    /// the same id. Inverse: `DeleteGuide`.
    InsertGuide {
        spread_id: String,
        orientation: GuideOrientationSpec,
        position: f32,
        #[serde(default)]
        page_index: u32,
        #[serde(default)]
        guide_id: Option<String>,
    },
    /// W0.5 — move an existing guide to a new perpendicular-axis
    /// position. Inverse carries the prior position.
    MoveGuide {
        guide_id: String,
        position: f32,
    },
    /// W0.5 — delete a guide. Apply captures the full guide for the
    /// inverse (`InsertGuide` restores it at its original id/spread).
    DeleteGuide {
        guide_id: String,
    },
    /// W0.5 — flip a `<Condition>`'s `Visible` flag in the document
    /// condition table. Conditional text changes layout, so the whole
    /// document reflows. Inverse carries the prior visibility.
    SetConditionVisible {
        condition: String,
        visible: bool,
    },
    /// ADR 026 — set or clear (`None`) a story's grow rule: the
    /// chain gets generated pages while it oversets. The pages are derived
    /// at layout, so the inverse is simply the prior rule.
    SetFlowGrowRule {
        story_id: String,
        rule: Option<paged_model::FlowGrowRule>,
    },
    /// W0.5 — make every condition referenced by the named
    /// `<ConditionSet>` visible and every other condition hidden (the
    /// "show only this set" affordance). Apply captures the full prior
    /// visibility map so the inverse (`RestoreConditionVisibility`)
    /// can undo it in one step.
    ActivateConditionSet {
        set: String,
    },
    /// W0.5 — inverse-only companion to `ActivateConditionSet`:
    /// restore each listed condition's prior `Visible` flag.
    RestoreConditionVisibility {
        /// `(condition_id, prior_visible)` pairs.
        states: Vec<(String, bool)>,
    },
    /// W0.5 — set a page's `AppliedMaster` ref. `None` detaches the
    /// master ([None]). Inverse carries the prior master ref.
    ApplyMasterToPage {
        page: String,
        #[serde(default)]
        master: Option<String>,
    },
    /// v70 — a new master spread `master_id`: one page of the given size,
    /// or (with `duplicate_of`) a copy of that master with fresh ids for
    /// its pages and items. `restore_json` is echo/redo-only (the created
    /// master, so redo recreates its exact ids). Inverse: `DeleteMaster`.
    CreateMaster {
        master_id: String,
        #[serde(default)]
        name: Option<String>,
        width_pt: f32,
        height_pt: f32,
        #[serde(default)]
        duplicate_of: Option<String>,
        #[serde(default)]
        restore_json: Option<String>,
    },
    /// v70 — remove a master no page applies (refused otherwise).
    /// Inverse: `RestoreMaster` with the removed master.
    DeleteMaster {
        master_id: String,
    },
    /// v70 — `DeleteMaster`'s inverse: put back a removed master exactly.
    RestoreMaster {
        master_json: String,
    },
    /// v70 — set (or with `None` clear) a master's name. Inverse: the
    /// previous name.
    RenameMaster {
        master_id: String,
        #[serde(default)]
        name: Option<String>,
    },
    /// Engine ADR 1026 — set page `page`'s `OverrideList` (a body page's or
    /// a master page's): the master items it hides, because the page holds
    /// its own copies of them or does not show them. Duplicates are
    /// dropped. Inverse: the previous list.
    SetPageOverrides {
        page: String,
        overrides: Vec<String>,
    },
    /// Engine ADR 1026 — override master items on body page `page`
    /// (InDesign's Override; a PowerPoint slide's placeholder): copy
    /// `items`, all on one master the page shows, onto the page's spread
    /// where the master draws them, with their stories, labels and styles,
    /// and add them to the page's `OverrideList`. `ids` / `story_ids` are
    /// the copies' ids as `InsertSnippet` takes them (both empty: minted).
    /// `empty_text` empties the copies' stories, keeping the first
    /// paragraph's and first run's formatting (a new slide's placeholders,
    /// whose master text is a prompt). Inverse: the paste's
    /// `RemoveSnippet` and the previous list.
    OverrideMasterItems {
        page: String,
        items: Vec<String>,
        #[serde(default)]
        ids: Vec<String>,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        empty_text: bool,
    },
    /// v70 — apply `op` to the items of master spread `master_id` (its
    /// `Self` id): the master is the only spread `op` sees, so every item,
    /// text and style operation edits a layout's logo or footer as it
    /// would a page's. Page- and spread-structure ops are refused inside
    /// it. Inverse: `OnMaster` around the inner inverse.
    OnMaster {
        master_id: String,
        op: Box<Operation>,
    },
    /// v70 — move a page (its single-page spread) to follow
    /// `after_page_id`, or to the front when `None`: the slide sorter's
    /// reorder. The spreads restack in their new order when they were
    /// stacked; spreads that share one position keep it. Inverse:
    /// `SetSpreadOrder` with the previous order and transforms. In a
    /// facing document (engine ADR 1312, amendment 2026-11-14) any page
    /// moves with what sits on it and the pages re-pair; inverse
    /// `RestoreSpreads`.
    MovePage {
        page_id: String,
        #[serde(default)]
        after_page_id: Option<String>,
    },
    /// v70 — put the document's spreads in exactly this order, each with
    /// the transform given. `MovePage`'s inverse (and this op's own); every
    /// spread must be named once.
    SetSpreadOrder {
        spreads: Vec<SpreadPlacement>,
    },
    /// W0.5 — duplicate a single-page spread (the page plus every page
    /// item) immediately after the source, minting fresh self ids for
    /// the clone. Each text frame's story is COPIED (D-23), and every
    /// side map keyed by `Self` (margins, labels, …) follows the clone.
    /// Inverse: `RemovePageClone`. In a facing document (engine ADR 1312,
    /// amendment 2026-11-14) any page is copied, with what sits on it, and
    /// the pages re-pair; inverse `RestoreSpreads` then `RemovePageClone`.
    /// `clone_spread_json` is **echo/redo-only** — the apply layer
    /// fills it with the materialised clone so redo re-creates the
    /// exact ids and geometry.
    DuplicatePage {
        page: String,
        #[serde(default)]
        clone_spread_json: Option<String>,
    },
    /// Inverse-only (internal; paged.data D-23) — the undo of a
    /// `DuplicatePage`: remove the cloned page's spread (`cloned_page`),
    /// the story copies its frames own (`story_ids`) and the hyperlinks
    /// minted for their sources (`hyperlink_ids`). Its inverse is the
    /// `DuplicatePage` of `page` carrying the capture, so redo re-creates
    /// the exact ids.
    RemovePageClone {
        page: String,
        cloned_page: String,
        #[serde(default)]
        story_ids: Vec<String>,
        #[serde(default)]
        hyperlink_ids: Vec<String>,
    },
    /// W0.5 — insert a `<Section>` anchored at `at_page`. Inverse:
    /// `DeleteSection`. `self_id` is minted when `None` and echoed.
    InsertSection {
        at_page: String,
        #[serde(default)]
        prefix: Option<String>,
        #[serde(default)]
        numbering_style: Option<String>,
        #[serde(default)]
        start_at: Option<u32>,
        #[serde(default)]
        self_id: Option<String>,
    },
    /// W0.5 — edit fields of an existing `<Section>`. Each `Some`
    /// field overwrites; `None` leaves the field unchanged. Inverse
    /// carries the prior values as a full `EditSection`.
    EditSection {
        section_id: String,
        /// `Some(_)` overwrites `section_prefix` (inner `None` clears
        /// it); outer `None` leaves the prefix unchanged. The
        /// `double_option` deserialiser preserves the `Some(None)` vs
        /// `None` distinction a plain `#[serde(default)]` would lose.
        #[serde(default, deserialize_with = "double_option::deserialize")]
        prefix: Option<Option<String>>,
        #[serde(default)]
        numbering_style: Option<String>,
        /// Same double-option semantics as `prefix`.
        #[serde(default, deserialize_with = "double_option::deserialize")]
        start_at: Option<Option<u32>>,
    },
    /// v69 — document-scoped plugin metadata: set / replace / delete
    /// (`value: None`) one Label `KeyValuePair` on the DOCUMENT
    /// (`DesignMap::labels`). Same gates as the page-item carrier
    /// (`PropertyPath::PluginMetadata`): `x-paged:` key namespace, the
    /// optional `caller` namespace gate, 64 KiB, the JSON envelope. The
    /// inverse restores the prior value exactly (including "was absent"),
    /// so a plugin can name the live version of its container parts in a
    /// label that undo and redo keep true.
    SetDocumentMetadata {
        key: String,
        #[serde(default)]
        value: Option<String>,
        #[serde(default)]
        caller: Option<String>,
    },
    /// v71 — define a `<TextVariable>` (a CUSTOM text variable unless
    /// `variable_type` says otherwise). `self_id` is minted by the caller
    /// layer (`dTextVariablen<name>`, InDesign's own spelling) and must be
    /// free, and `name` unique. Inverse: `DeleteTextVariable`.
    CreateTextVariable {
        self_id: String,
        name: String,
        #[serde(default)]
        variable_type: Option<String>,
        #[serde(default)]
        contents: Option<String>,
        #[serde(default)]
        text_before: Option<String>,
        #[serde(default)]
        text_after: Option<String>,
    },
    /// v71 — remove a `<TextVariable>` definition. Refused while any
    /// story still holds an instance of it. Inverse: `CreateTextVariable`
    /// with the captured fields (the definition's other fields — date
    /// format, running-header style — are restored verbatim too).
    DeleteTextVariable {
        variable_id: String,
    },
    /// Engine ADR 1002 — define the XML tag `XMLTag/<name>` (`color`: its
    /// `TagColor`, an enumeration such as `Red`). Refused when the tag
    /// exists or the name is not an XML name. Inverse: `DeleteXmlTag`.
    CreateXmlTag {
        name: String,
        #[serde(default)]
        color: Option<String>,
    },
    /// Engine ADR 1002 — remove the definition of the XML tag `name`.
    /// Refused while an element uses it. Inverse: `RestoreXmlStructure`.
    DeleteXmlTag {
        name: String,
    },
    /// Engine ADR 1002 — tag a page item, or a story, with `tag`: a new
    /// element `self_id` under the structure's root. A text frame's element
    /// tags its story (InDesign's own rule). The tag is defined, and the
    /// root made (tagged `Root`), when missing. An item tagged already is
    /// retagged: its element keeps its id, attributes and ranges. `self_id`
    /// is minted by the caller layer. Inverse: `RestoreXmlStructure`.
    TagItem {
        item: String,
        tag: String,
        self_id: String,
    },
    /// Engine ADR 1002 — remove the element tagging a page item or a story
    /// (a text frame's: its story's), with the elements tagging the story's
    /// ranges. Inverse: `RestoreXmlStructure`.
    UntagItem {
        item: String,
    },
    /// Engine ADR 1002 — tag the story characters `[start, end)` with `tag`:
    /// a new element `self_id` inside the innermost tagged range holding
    /// them, taking in the tagged ranges they hold; one it would cut across
    /// is refused. An untagged story is tagged `Story` first, as InDesign
    /// does. Inverse: `RestoreXmlStructure`.
    TagRange {
        story_id: String,
        start: u32,
        end: u32,
        tag: String,
        self_id: String,
    },
    /// Engine ADR 1002 — remove the element `element` tagging a text range;
    /// the ranges it held stay tagged. Inverse: `RestoreXmlStructure`.
    UntagRange {
        element: String,
    },
    /// Engine ADR 1002 — set (`value: None`: remove) the attribute `name` of
    /// the XML element `element` (its id, or the page item or story it
    /// tags). Inverse: `RestoreXmlStructure`.
    SetXmlAttribute {
        element: String,
        name: String,
        #[serde(default)]
        value: Option<String>,
    },
    /// Engine ADR 1002 — inverse-only: put the XML structure back as
    /// captured (`state`, JSON: the tags, the root, the elements of the
    /// stories named, and whether the structure was edited). Inverse:
    /// another `RestoreXmlStructure`.
    RestoreXmlStructure {
        state: String,
    },
    /// W0.5 — inverse-only companion to `InsertSection`: remove the
    /// section by id. Inverse re-inserts it via `InsertSection` with
    /// the captured fields.
    DeleteSection {
        section_id: String,
    },

    // ---- W3.A1 — table structure --------------------------------
    // Indexed, structural table edits. Kept as top-level Operations
    // (not `SetProperty`) because `PropertyPath` is a fieldless enum
    // that can't carry a row/col index, and because row/column
    // insert/delete reshapes the cell grid (every higher row index
    // shifts) — the LinkFrames / InsertGuide precedent for
    // index-carrying structural ops. All address the table by
    // `(story_id, table_id)`; all reflow the host story.
    /// W3.A1 — set row `row`'s `SingleRowHeight` to `height` pt.
    /// `None` clears the per-row override (the row grows to fit
    /// content). Inverse carries the prior height.
    SetRowHeight {
        story_id: String,
        table_id: String,
        row: u32,
        #[serde(default)]
        height: Option<f32>,
        /// Engine ADR 1025 — `Some(false)` holds the row at exactly
        /// `height` (InDesign's `AutoGrow="false"`, Word's `hRule="exact"`),
        /// `Some(true)` lets it grow from it; `None` leaves it.
        #[serde(default)]
        auto_grow: Option<bool>,
        /// Inverse-only: put `AutoGrow` back to unset.
        #[serde(default)]
        clear_auto_grow: bool,
    },
    /// W3.A1 — set column `col`'s `SingleColumnWidth` to `width` pt.
    /// `None` clears the override. Inverse carries the prior width.
    SetColumnWidth {
        story_id: String,
        table_id: String,
        col: u32,
        #[serde(default)]
        width: Option<f32>,
    },
    /// W3.A1 — insert an empty body row at index `at` (0-based,
    /// clamped to `[0, body_row_count]`). Cells in rows ≥ `at` shift
    /// down by one; `body_row_count` increments; a fresh empty cell
    /// is minted per column. `restore` is **inverse-only**: the
    /// `DeleteTableRow` undo fills it with the captured removed row so
    /// re-insertion is byte-identical. Inverse: `DeleteTableRow` at
    /// the same index.
    InsertTableRow {
        story_id: String,
        table_id: String,
        at: u32,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W3.A1 — delete the row at index `at`. Apply captures the row's
    /// declaration + every cell originating in it into the inverse's
    /// `restore` blob so undo (`InsertTableRow { restore }`) is
    /// lossless. Cells in rows > `at` shift up by one. Rejected when
    /// `at` is out of range or the table has only one row.
    DeleteTableRow {
        story_id: String,
        table_id: String,
        at: u32,
    },
    /// W3.A1 — insert an empty column at index `at`. Cells in columns
    /// ≥ `at` shift right; `column_count` increments. `restore` is
    /// inverse-only (see `InsertTableRow`).
    InsertTableColumn {
        story_id: String,
        table_id: String,
        at: u32,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W3.A1 — delete the column at index `at`. Captures the column +
    /// its cells for the inverse, like `DeleteTableRow`.
    DeleteTableColumn {
        story_id: String,
        table_id: String,
        at: u32,
    },

    // ── W1.12a — header / footer row inserts (ride v35) ─────────────
    // IDML's `<Table HeaderRowCount="…" FooterRowCount="…">` carves the
    // row sequence into a header band (the first N rows), the body, and
    // a footer band (the last M rows). Header / footer rows replay
    // across NextTextFrame breaks (see `pipeline/tables.rs`). These ops
    // grow / shrink those bands. Insert mints an empty row at the band
    // boundary and bumps the band count; the inverse removes it. All
    // ride v35 — additive `Operation` variants on the unpublished
    // protocol (the W1.22 list-definition precedent).
    /// W1.12a — insert an empty row at the TOP of the header band
    /// (header index 0; existing header rows + the whole body shift
    /// down by one). `header_row_count` increments. Inverse:
    /// `RemoveHeaderRow`. `restore` is inverse-only (the `RemoveHeaderRow`
    /// undo re-inserts the captured row, like `InsertTableRow`).
    InsertHeaderRow {
        story_id: String,
        table_id: String,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W1.12a — remove the FIRST header row (the top of the table).
    /// Captures it for the inverse (`InsertHeaderRow { restore }`).
    /// `header_row_count` decrements. Rejected when the table has no
    /// header rows.
    RemoveHeaderRow {
        story_id: String,
        table_id: String,
    },
    /// W1.12a — insert an empty row at the BOTTOM of the footer band
    /// (after the last existing row). `footer_row_count` increments.
    /// Inverse: `RemoveFooterRow`.
    InsertFooterRow {
        story_id: String,
        table_id: String,
        #[serde(default)]
        restore: Option<TableLineRestoreJson>,
    },
    /// W1.12a — remove the LAST footer row (the bottom of the table).
    /// Captures it for the inverse. `footer_row_count` decrements.
    /// Rejected when the table has no footer rows.
    RemoveFooterRow {
        story_id: String,
        table_id: String,
    },

    // ── W1.12b — merge / split spans (ride v35) ─────────────────────
    /// W1.12b — set the `RowSpan` / `ColumnSpan` of the cell originating
    /// at `(row, col)`. Merging (`row_span` / `column_span` > 1) makes
    /// the cell cover the slots below / to the right of it — InDesign's
    /// "Merge Cells". Splitting back to `(1, 1)` is "Unmerge". The
    /// inverse carries the prior `(row_span, column_span)` so undo
    /// restores the exact prior spans. The renderer already widens /
    /// lengthens a cell's rect by its spans (`pipeline/tables.rs`), so a
    /// span change is immediately visible once the host story reflows.
    /// Cells the new span newly covers are NOT removed from the cell
    /// list (the renderer skips slots a span already painted); pruning
    /// covered cells is a future-fidelity follow-up.
    SetCellSpan {
        story_id: String,
        table_id: String,
        row: u32,
        col: u32,
        row_span: u32,
        column_span: u32,
    },
}

/// v55 — a table-cell address for cell-qualified range ops. Mirrors
/// `paged_canvas::selection::TextCellAddr` (which paged-mutate cannot depend on:
/// paged-canvas depends on THIS crate, not the other way round).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CellAddr {
    /// The hosting `<Table>`'s `Self` id.
    pub table_id: String,
    pub row: u32,
    pub col: u32,
}

/// Engine ADR 1025 — a preferred width as Word states it (`w:tblW`, `w:tcW`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(tag = "unit", content = "value", rename_all = "camelCase")]
pub enum TableWidthSpec {
    Auto,
    /// pt.
    Points(f32),
    /// Percent of the room the table stands in (of the table, for a cell).
    Percent(f32),
}

impl TableWidthSpec {
    fn to_model(self) -> paged_model::TableWidth {
        match self {
            Self::Auto => paged_model::TableWidth::Auto,
            Self::Points(v) => paged_model::TableWidth::Points(v),
            Self::Percent(v) => paged_model::TableWidth::Percent(v),
        }
    }
}

/// Engine ADR 1025 — one cell's preferred width.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct CellWidthSpec {
    pub row: u32,
    pub col: u32,
    pub width: TableWidthSpec,
}

/// Engine ADR 1025 — a table laid out by Word's rules
/// (`paged_model::WordTableLayout` on the wire): rows split across frames
/// unless listed in `cant_split_rows`, columns autofit their content when
/// `autofit`, the table indented by `indent` pt.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct WordTableSpec {
    #[serde(default)]
    pub indent: f32,
    #[serde(default)]
    pub autofit: bool,
    #[serde(default)]
    pub width: Option<TableWidthSpec>,
    #[serde(default)]
    pub cell_widths: Vec<CellWidthSpec>,
    #[serde(default)]
    pub cant_split_rows: Vec<u32>,
}

impl WordTableSpec {
    /// The model's layout this spec describes.
    pub fn to_model(&self) -> paged_model::WordTableLayout {
        paged_model::WordTableLayout {
            indent: self.indent,
            autofit: self.autofit,
            width: self.width.map(TableWidthSpec::to_model),
            cell_widths: self
                .cell_widths
                .iter()
                .map(|c| paged_model::CellWidth {
                    row: c.row,
                    col: c.col,
                    width: c.width.to_model(),
                })
                .collect(),
            cant_split_rows: self.cant_split_rows.clone(),
        }
    }
}

/// Engine ADR 1050 — what [`Operation::InsertAnchoredFrame`] makes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum AnchoredFrameInsertKind {
    /// A graphic frame (a rectangle, with the image when one is named).
    #[default]
    Graphic,
    /// A text frame with its own story: a Word text box.
    Text,
}

/// Engine ADR 1050 — the text wrap an anchored object makes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct AnchoredWrapSpec {
    /// IDML's `TextWrapMode`: `BoundingBoxTextWrap`, `ContourTextWrap`,
    /// `JumpObjectTextWrap`, `NextColumnTextWrap` or `None`.
    pub mode: String,
    /// `[top, left, bottom, right]` in pt: how far the text keeps away.
    #[serde(default)]
    pub offsets: [f32; 4],
    /// IDML's `TextWrapSide` (`BothSides`, `LeftSide`, `RightSide`,
    /// `LargestArea`, …); absent: both sides.
    #[serde(default)]
    pub side: Option<String>,
    /// A contour wrap's outline, points in pt from the frame's top-left
    /// (Word's `wp:wrapPolygon`); empty: the frame's box.
    #[serde(default)]
    pub polygon: Vec<[f32; 2]>,
}

/// Engine ADR 1050 — how an anchored object stands among its story's
/// text (`paged_model::AnchoredLayout` on the wire).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct AnchoredLayoutSpec {
    /// The wrap the object makes; a custom-positioned object only.
    #[serde(default)]
    pub wrap: Option<AnchoredWrapSpec>,
    /// Drawn under its story's text (Word's `behindDoc`).
    #[serde(default)]
    pub behind_text: bool,
    /// `false`: moved down clear of the story's objects already on the
    /// page (Word's `allowOverlap="0"`). Absent: may overlap.
    #[serde(default)]
    pub allow_overlap: Option<bool>,
    /// A text frame's insets, `[top, left, bottom, right]` pt.
    #[serde(default)]
    pub insets: Option<[f32; 4]>,
    /// A text frame's `VerticalJustification` (`TopAlign`,
    /// `CenterAlign`, `BottomAlign`).
    #[serde(default)]
    pub vertical_justification: Option<String>,
}

impl AnchoredLayoutSpec {
    /// The model's layout this spec describes.
    pub fn to_model(&self) -> paged_model::AnchoredLayout {
        let wrap = self.wrap.as_ref();
        paged_model::AnchoredLayout {
            text_wrap: wrap.map(|w| paged_model::TextWrap {
                mode: paged_model::TextWrapMode::from_idml(&w.mode),
                offsets: w.offsets,
                invert: None,
                contour_type: None,
                include_inside_edges: None,
                side: w
                    .side
                    .as_deref()
                    .and_then(paged_model::TextWrapSide::from_idml),
                apply_to_master_page_only: None,
            }),
            wrap_polygon: wrap.map(|w| w.polygon.clone()).unwrap_or_default(),
            behind_text: self.behind_text,
            allow_overlap: self.allow_overlap,
            inset_spacing: self.insets,
            vertical_justification: self.vertical_justification.clone(),
        }
    }

    /// The spec of a model layout (what an inverse carries).
    pub fn from_model(layout: &paged_model::AnchoredLayout) -> Self {
        Self {
            wrap: layout.text_wrap.map(|w| AnchoredWrapSpec {
                mode: w.mode.as_idml().to_string(),
                offsets: w.offsets,
                side: w.side.map(|s| s.as_idml().to_string()),
                polygon: layout.wrap_polygon.clone(),
            }),
            behind_text: layout.behind_text,
            allow_overlap: layout.allow_overlap,
            insets: layout.inset_spacing,
            vertical_justification: layout.vertical_justification.clone(),
        }
    }
}

/// Engine ADR 1040 — what [`Operation::RecordChange`] records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ChangeSpecKind {
    /// The range's text was inserted (`w:ins`).
    Insert,
    /// The range's text was deleted (`w:del`); it stays in the story.
    Delete,
    /// The range's character formatting changed (`w:rPrChange`).
    Format,
    /// The paragraph's formatting changed (`w:pPrChange`).
    ParaProps,
    /// The paragraph's mark was inserted (`w:pPr/w:rPr/w:ins`).
    InsertMark,
    /// The paragraph's mark was deleted (`w:pPr/w:rPr/w:del`).
    DeleteMark,
}

/// Engine ADR 1040 — one tracked change to record over a range or on a
/// paragraph. `id` absent: the change joins an adjacent change of the same
/// kind and author, else the engine mints one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ChangeSpec {
    pub kind: ChangeSpecKind,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    /// ISO 8601, as Word's `w:date`.
    #[serde(default)]
    pub date: Option<String>,
    /// `format`: the run's applied character style before the change (its
    /// other properties are taken as they are now, unless
    /// `before_character_properties` describes them).
    #[serde(default)]
    pub before_character_style: Option<String>,
    /// `paraProps`: the paragraph's applied style before the change.
    #[serde(default)]
    pub before_paragraph_style: Option<String>,
    /// Engine ADR 1098, amendment — `format`: the run's direct character
    /// properties before the change. Present, the look before is
    /// `before_character_style` and these properties alone (a look a
    /// format records in full, as Word's `w:rPrChange` does), not the run's
    /// properties now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_character_properties: Option<Vec<LookProperty>>,
    /// `paraProps`: the paragraph's direct properties before the change,
    /// as `before_character_properties` for a paragraph.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_paragraph_properties: Option<Vec<LookProperty>>,
}

/// Engine ADR 1098, amendment — one direct property of a look a tracked
/// change records ([`ChangeSpec`]): the path and value `SetProperty` on a
/// story range takes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub struct LookProperty {
    pub path: PropertyPath,
    pub value: Value,
}

/// Engine ADR 1020 — one comment of a thread on the wire. `parentId` makes
/// it a reply; `id` absent: the engine mints one.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CommentSpec {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub initials: Option<String>,
    #[serde(default)]
    pub date: Option<String>,
    /// Paragraphs separated by `\n`.
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub resolved: bool,
    #[serde(default)]
    pub parent_id: Option<String>,
    /// Engine ADR 1055 — when the comment was last edited (ISO 8601).
    #[serde(default)]
    pub modified: Option<String>,
    /// The author as an id of the people list.
    #[serde(default)]
    pub person: Option<String>,
    #[serde(default)]
    pub mentions: Vec<MentionSpec>,
    #[serde(default)]
    pub task: Option<CommentTaskSpec>,
    #[serde(default)]
    pub reactions: Vec<ReactionSpec>,
    /// A PDF review state: `accepted`, `rejected`, `cancelled`, `completed`.
    #[serde(default)]
    pub review_state: Option<String>,
    /// What the format this comment was read from wrote for it, kept so the
    /// writer can give it back unchanged (engine ADR 1055). Only a thread's
    /// comments keep one.
    #[serde(default)]
    pub source: Option<SourceBlobSpec>,
}

/// Engine ADR 1055 — the element a format wrote a comment as: `format` names
/// the family (`docx`, `xlsx`, `pptx`, `pdf`, `idml`, `odf`), `data` is its XML
/// (or the annotation dictionary as text, or the module's JSON).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SourceBlobSpec {
    pub format: String,
    pub data: String,
}

/// Engine ADR 1055 — a mention of a person inside a comment's text.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct MentionSpec {
    pub person: String,
    pub start: u32,
    pub end: u32,
}

/// Engine ADR 1055 — a reaction to a comment.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ReactionSpec {
    pub person: String,
    pub emoji: String,
}

/// Engine ADR 1055 — a task attached to a comment.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CommentTaskSpec {
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub priority: Option<u8>,
    #[serde(default)]
    pub title: Option<String>,
}

/// Engine ADR 1055 — an author of the people list.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct PersonSpec {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub initials: Option<String>,
    #[serde(default)]
    pub user_id: Option<String>,
    #[serde(default)]
    pub provider_id: Option<String>,
}

/// Engine ADR 1057 — a theme slot and the swatch (self id or name) it takes
/// its colour from.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSlotSwatchSpec {
    pub slot: String,
    pub swatch: String,
}

/// Engine ADR 1056 — one colour slot of a theme, on the wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeColorSpec {
    pub slot: String,
    /// `RRGGBB`, with or without `#`.
    pub value: String,
    #[serde(default)]
    pub system: Option<String>,
}

/// Engine ADR 1056 — the face a theme font set gives one script.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ScriptFontSpec {
    pub script: String,
    pub typeface: String,
}

/// Engine ADR 1056 — one half of a theme's font scheme, on the wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeFontsSpec {
    #[serde(default)]
    pub latin: Option<String>,
    #[serde(default)]
    pub east_asian: Option<String>,
    #[serde(default)]
    pub complex: Option<String>,
    #[serde(default)]
    pub scripts: Vec<ScriptFontSpec>,
}

/// Engine ADR 1056 — a theme, on the wire (`SetTheme`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSpec {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color_scheme_name: Option<String>,
    #[serde(default)]
    pub colors: Vec<ThemeColorSpec>,
    #[serde(default)]
    pub font_scheme_name: Option<String>,
    #[serde(default)]
    pub major: ThemeFontsSpec,
    #[serde(default)]
    pub minor: ThemeFontsSpec,
    /// The theme part as the file wrote it (OOXML text). Given, the theme
    /// is that file read in: the part is kept and the theme is not marked
    /// edited, so a writer re-emits it byte for byte. Absent, the document's
    /// own source is kept and the theme is marked edited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// Engine ADR 1055 — what a comment thread is attached to, on the wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CommentAnchorSpec {
    /// A page item, optionally at a point in the item's space.
    #[serde(rename_all = "camelCase")]
    Item {
        item: String,
        #[serde(default)]
        at: Option<[f64; 2]>,
    },
    /// A point on a page or artboard.
    #[serde(rename_all = "camelCase")]
    Page { page: String, at: [f64; 2] },
    /// A rectangle `[x, y, width, height]` of an item.
    #[serde(rename_all = "camelCase")]
    Region { item: String, rect: [f64; 4] },
    /// An address only the owning module resolves (an Excel cell).
    #[serde(rename_all = "camelCase")]
    Cell { item: String, address: String },
}

/// W0.5 — character- vs paragraph-level style application for
/// [`Operation::ApplyStyle`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum StyleScope {
    Paragraph,
    Character,
}

/// v59 — where [`Operation::ReorderNode`] puts its target inside the
/// sibling list it already belongs to.
///
/// **Both forms deliberately ship.** The four RELATIVE verbs are what a
/// UI and a plugin can actually express: they are read-modify-write
/// against whatever the list happens to be at apply time, so a
/// concurrent insert or delete between "the caller read the order" and
/// "the engine applied the op" cannot silently restack the wrong item —
/// there is no stale index to be wrong. They map 1:1 onto the Arrange
/// menu every DTP app ships (Illustrator's Object ▸ Arrange, InDesign's
/// Object ▸ Arrange, PowerPoint's Bring Forward…).
///
/// [`ZOrderTarget::Index`] is the absolute form, and it is what makes
/// the inverse EXACT: the apply layer records the slot the node came
/// from and hands back `Index(that slot)`. It is also the honest way to
/// express "restore this exact order" for a drag in a layers panel.
/// Because an absolute index CAN go stale, an out-of-range `Index` is
/// rejected loudly (`OperationError::InvalidPosition`) instead of being
/// clamped — a caller working from a stale model should hear about it.
///
/// Serialised externally-tagged (the [`FieldKind`] convention):
/// `"front"` / `"back"` / `"forward"` / `"backward"` / `{"index": 3}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum ZOrderTarget {
    /// Bring to front — the last slot, painted over everything else.
    Front,
    /// Send to back — slot 0, painted first.
    Back,
    /// Bring forward one slot. Already frontmost ⇒ a successful no-op
    /// (Illustrator's behaviour), whose inverse is still exact.
    Forward,
    /// Send backward one slot. Already backmost ⇒ a successful no-op.
    Backward,
    /// The node's FINAL slot in the resulting list, 0 = backmost.
    /// Out of range is an error, never a clamp.
    Index(usize),
}

/// W0.5 — the kind of field marker inserted by
/// [`Operation::InsertField`]. v1 implemented the two page-number
/// built-ins (single private-use marker chars the renderer
/// substitutes); v43 (D-01) adds the plugin `Placeholder` — a tagged,
/// edit-surviving anchor run whose text is the field's cached display
/// value (see `paged_model::PlaceholderField`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum FieldKind {
    PageNumber,
    NextPageNumber,
    /// v43 (D-01) — a plugin-owned tagged placeholder. Inserts a
    /// dedicated run tagged `(plugin, key)` whose text displays
    /// `value` (or the `<key>` token while `value` is `None`); the
    /// engine never re-resolves it — `Operation::SetFieldValue`
    /// updates the cached display.
    Placeholder {
        plugin: String,
        key: String,
        #[serde(default)]
        value: Option<String>,
    },
    /// v71 — an instance of a `<TextVariable>` (IDML
    /// `<TextVariableInstance AssociatedTextVariable>`): its own run,
    /// tagged with the variable's `Self`, whose text is the variable's
    /// resolved value. InDesign keeps it on save, unlike a placeholder.
    #[serde(rename_all = "camelCase")]
    TextVariable {
        variable_id: String,
    },
    /// Engine ADR 1022 — a Word field: its own run, tagged with the field
    /// read out of `code` (Word's instruction, `PAGEREF _Ref1 \h`), whose
    /// text is `result`. Without a result the canvas computes one before
    /// it inserts (a bare model shows the code in braces). // rides v77.
    Word {
        code: String,
        #[serde(default)]
        result: Option<String>,
    },
}

impl FieldKind {
    /// The Unicode marker char the parser uses to represent this field
    /// in a story's flattened text (mirrors
    /// `paged_model::AUTO_PAGE_NUMBER_MARKER` etc.). `None` for
    /// `Placeholder` — that field is a tagged run carrying its display
    /// text, not a single substituted marker char.
    pub fn marker_char(&self) -> Option<char> {
        match self {
            // U+E018 — IDML `<?ACE 18?>` auto current-page-number.
            FieldKind::PageNumber => Some('\u{E018}'),
            // U+E019 — IDML `<?ACE 19?>` next-page-number marker.
            FieldKind::NextPageNumber => Some('\u{E019}'),
            FieldKind::Placeholder { .. }
            | FieldKind::TextVariable { .. }
            | FieldKind::Word { .. } => None,
        }
    }
}

/// W0.5 — wire mirror of `paged_model::GuideOrientation`
/// (which is `Deserialize` but lives in the parse crate; kept here so
/// the operation wire type doesn't depend on the parser's
/// serialization shape).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[tsify(into_wasm_abi, from_wasm_abi)]
#[serde(rename_all = "camelCase")]
pub enum GuideOrientationSpec {
    Vertical,
    Horizontal,
}

impl GuideOrientationSpec {
    pub fn to_parse(self) -> paged_model::GuideOrientation {
        match self {
            GuideOrientationSpec::Vertical => paged_model::GuideOrientation::Vertical,
            GuideOrientationSpec::Horizontal => paged_model::GuideOrientation::Horizontal,
        }
    }
    pub fn from_parse(o: paged_model::GuideOrientation) -> Self {
        match o {
            paged_model::GuideOrientation::Vertical => GuideOrientationSpec::Vertical,
            paged_model::GuideOrientation::Horizontal => GuideOrientationSpec::Horizontal,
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

/// A spread's place in the document: its id and transform.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct SpreadPlacement {
    pub self_id: String,
    #[serde(default)]
    pub item_transform: Option<[f32; 6]>,
}

/// Hint to downstream caches about what the apply touched. Lists
/// instead of a single enum so a Batch aggregates by union without
/// losing per-node detail. Consumers (renderer, glyph cache, layout
/// cache) decide which lists to honour. Stays advisory — nothing in
/// `paged-mutate` invalidates anything itself.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct InvalidationHint {
    pub frame_geometry: Vec<NodeId>,
    pub frame_style: Vec<NodeId>,
    pub text_reflow: Vec<NodeId>,
    /// Set when the tree shape changed (any Insert/Remove/Move).
    pub structural: bool,
}

impl InvalidationHint {
    pub fn merge(&mut self, other: InvalidationHint) {
        self.frame_geometry.extend(other.frame_geometry);
        self.frame_style.extend(other.frame_style);
        self.text_reflow.extend(other.text_reflow);
        self.structural |= other.structural;
    }
}

/// Result of a successful `apply`. Holds the original op, the
/// pre-computed inverse op (ready to push onto an undo stack), and
/// the invalidation hint.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
pub struct AppliedOperation {
    pub op: Operation,
    pub inverse: Operation,
    pub invalidation: InvalidationHint,
}

// ------------------------------------------------------------------
// W0.3 — ItemTransform decomposition (gap 6/16)
// ------------------------------------------------------------------

/// W0.3 — the rotation / scale / flip / translation that compose an
/// IDML `ItemTransform` `[a, b, c, d, tx, ty]`. The matrix maps a
/// point `(x, y)` to `(a·x + c·y + tx, b·x + d·y + ty)`.
///
/// The decomposition is the standard QR-style polar form for the
/// linear 2×2 block `[[a, c], [b, d]]`:
///
/// 1. A negative determinant means the matrix includes a reflection.
///    One reflection has two readings: a mirror across the vertical
///    axis turned by θ (`flip_h`) or a mirror across the horizontal axis
///    turned by θ − 180° (`flip_v`), the same matrix. It reads as the
///    one that needs the smaller turn, `flip_h` on a tie (|θ| = 90°), so
///    an unturned item flipped vertically reads `flip_v` at 0°, not
///    `flip_h` at 180° (ADR 192). Both flips together are a 180° turn
///    and read as one.
/// 2. `angle_deg` is `atan2(b, a)` of the first basis vector (of the
///    de-reflected matrix), in (−180°, 180°].
/// 3. `scale_x` is `‖(a, b)‖` (always ≥ 0; the sign lives in the
///    flip flags); `scale_y` is the height of the parallelogram
///    (`det / scale_x`), also taken as a magnitude.
/// 4. `shear` is the off-axis skew (`(a·c + b·d) / scale_x²`),
///    captured for round-trip fidelity but NOT exposed as a wire
///    path — a sheared frame's `scale_y`/`angle` are only meaningful
///    once the shear is re-applied on recompose.
///
/// `recompose` is the exact left-inverse for the shear-free, single-
/// flip case (`recompose(decompose(m)) == m`); when both flips are
/// set it normalises to the equivalent 180°-rotation form, which is
/// the same matrix.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TransformDecomp {
    pub translate: [f32; 2],
    pub angle_deg: f32,
    pub scale_x: f32,
    pub scale_y: f32,
    pub shear: f32,
    pub flip_h: bool,
    pub flip_v: bool,
}

/// Decompose an IDML `ItemTransform` into rotation / scale / flip /
/// translation. `None` (no transform) decomposes to the identity.
pub fn decompose_transform(m: Option<[f32; 6]>) -> TransformDecomp {
    let [a, b, c, d, tx, ty] = m.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let det = a * d - b * c;
    // A negative determinant = the matrix mirrors. Fold the whole
    // reflection into the X axis so the polar decomposition below
    // operates on a proper (det ≥ 0) rotation·scale.
    let flip_h = det < 0.0;
    let sign = if flip_h { -1.0 } else { 1.0 };
    // Apply the X reflection up front: (a, b) → (sign·a, sign·b).
    let (a2, b2) = (sign * a, sign * b);
    let scale_x = (a2 * a2 + b2 * b2).sqrt();
    let angle_deg = if scale_x == 0.0 {
        0.0
    } else {
        b2.atan2(a2).to_degrees()
    };
    // The de-reflected determinant is non-negative; scale_y is the
    // parallelogram height. scale_x == 0 is a degenerate matrix; guard
    // the division.
    let det2 = sign * det; // == a2·d - b2·c, always ≥ 0
    let scale_y = if scale_x == 0.0 { 0.0 } else { det2 / scale_x };
    let shear = if scale_x == 0.0 {
        0.0
    } else {
        (a2 * c + b2 * d) / (scale_x * scale_x)
    };
    // The vertical reading of the same reflection: R(θ) = R(θ − 180°)
    // · (−I), so `R(θ) · [[−sx, k·sy], [0, sy]]` is
    // `R(θ − 180°) · [[sx, −k·sy], [0, −sy]]` — the same magnitudes and
    // shear, the turn 180° less, the mirror on Y.
    if flip_h && angle_deg.abs() > 90.0 + 1e-3 {
        let turned = if angle_deg > 0.0 {
            angle_deg - 180.0
        } else {
            angle_deg + 180.0
        };
        return TransformDecomp {
            translate: [tx, ty],
            angle_deg: turned,
            scale_x,
            scale_y,
            shear,
            flip_h: false,
            flip_v: true,
        };
    }
    TransformDecomp {
        translate: [tx, ty],
        angle_deg,
        scale_x,
        scale_y,
        shear,
        flip_h,
        flip_v: false,
    }
}

/// Recompose an `ItemTransform` from a [`TransformDecomp`], preserving
/// the translation. Inverse of [`decompose_transform`] for the
/// shear-free single-flip case. Order:
/// `T · R(angle) · shear · diag(±scale_x, ±scale_y)`.
pub fn recompose_transform(t: &TransformDecomp) -> [f32; 6] {
    let rad = t.angle_deg.to_radians();
    let (sin, cos) = rad.sin_cos();
    let sx = if t.flip_h { -t.scale_x } else { t.scale_x };
    let sy = if t.flip_v { -t.scale_y } else { t.scale_y };
    // First column = R · (sx, 0): the scaled+rotated X basis.
    let a = cos * sx;
    let b = sin * sx;
    // Second column = R · (shear·sx? , sy): fold shear into the Y
    // basis. shear is expressed in pre-rotation X units, so the
    // pre-rotation second column is (shear·? , sy) → we reconstruct
    // it as the rotated (shear-along-X, sy) vector.
    let pre_cx = t.shear * sy;
    let c = cos * pre_cx - sin * sy;
    let d = sin * pre_cx + cos * sy;
    [a, b, c, d, t.translate[0], t.translate[1]]
}

/// Serde default for a switch that is on unless a payload says otherwise.
pub(crate) fn default_true() -> bool {
    true
}

#[cfg(test)]
mod transform_decompose_tests {
    use super::*;

    fn approx(m1: [f32; 6], m2: [f32; 6]) {
        for i in 0..6 {
            assert!(
                (m1[i] - m2[i]).abs() < 1e-3,
                "component {i}: {} vs {}\n{m1:?}\n{m2:?}",
                m1[i],
                m2[i]
            );
        }
    }

    #[test]
    fn identity_round_trips() {
        let d = decompose_transform(None);
        assert!((d.angle_deg).abs() < 1e-4);
        assert!((d.scale_x - 1.0).abs() < 1e-4);
        assert!((d.scale_y - 1.0).abs() < 1e-4);
        assert!(!d.flip_h && !d.flip_v);
        approx(recompose_transform(&d), [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn pure_rotation_round_trips() {
        // 30° rotation, translation (10, 20).
        let rad = 30f32.to_radians();
        let (s, c) = rad.sin_cos();
        let m = [c, s, -s, c, 10.0, 20.0];
        let d = decompose_transform(Some(m));
        assert!((d.angle_deg - 30.0).abs() < 1e-2, "angle {}", d.angle_deg);
        assert!((d.scale_x - 1.0).abs() < 1e-3);
        assert!((d.scale_y - 1.0).abs() < 1e-3);
        assert!(!d.flip_h && !d.flip_v);
        assert_eq!(d.translate, [10.0, 20.0]);
        approx(recompose_transform(&d), m);
    }

    #[test]
    fn scale_and_rotation_round_trip() {
        // scale (2, 3) then rotate 45°, translate (5, -7).
        let rad = 45f32.to_radians();
        let (s, c) = rad.sin_cos();
        let (sx, sy) = (2.0f32, 3.0f32);
        let m = [c * sx, s * sx, -s * sy, c * sy, 5.0, -7.0];
        let d = decompose_transform(Some(m));
        assert!((d.angle_deg - 45.0).abs() < 1e-2);
        assert!((d.scale_x - 2.0).abs() < 1e-3, "sx {}", d.scale_x);
        assert!((d.scale_y - 3.0).abs() < 1e-3, "sy {}", d.scale_y);
        assert!(d.shear.abs() < 1e-3, "shear {}", d.shear);
        approx(recompose_transform(&d), m);
    }

    #[test]
    fn horizontal_flip_detected_via_negative_determinant() {
        // Mirror across the vertical axis: x → -x. det = -1.
        let m = [-1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        let d = decompose_transform(Some(m));
        assert!(d.flip_h, "negative-det matrix must flag flip_h");
        assert!((d.scale_x - 1.0).abs() < 1e-4);
        assert!((d.scale_y - 1.0).abs() < 1e-4);
        // Round-trip recomposes the same reflection.
        approx(recompose_transform(&d), m);
    }

    #[test]
    fn vertical_flip_recompose() {
        // FrameFlipV toggles flip_v; recompose negates scale_y. Start
        // from identity, set flip_v, recompose → y-mirror matrix.
        let mut d = decompose_transform(None);
        d.flip_v = true;
        approx(recompose_transform(&d), [1.0, 0.0, 0.0, -1.0, 0.0, 0.0]);
        // PN-202 — that y-mirror reads back as the vertical flip it was
        // given, unturned, not as a horizontal flip turned 180°.
        let re = decompose_transform(Some([1.0, 0.0, 0.0, -1.0, 0.0, 0.0]));
        assert!(re.flip_v && !re.flip_h, "{re:?}");
        assert!(re.angle_deg.abs() < 1e-4, "{re:?}");
        approx(recompose_transform(&re), [1.0, 0.0, 0.0, -1.0, 0.0, 0.0]);
        // Turning it off again is the identity.
        let mut off = re;
        off.flip_v = false;
        approx(recompose_transform(&off), [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn a_reflection_reads_as_the_flip_with_the_smaller_turn() {
        for deg in [-170.0_f32, -120.0, -60.0, 0.0, 30.0, 89.0, 135.0] {
            let rad = deg.to_radians();
            let (s, c) = rad.sin_cos();
            // R(deg) · diag(1, -1): a vertical mirror turned by `deg`.
            let m = [c, s, s, -c, 3.0, 4.0];
            let d = decompose_transform(Some(m));
            approx(recompose_transform(&d), m);
            assert!(d.angle_deg.abs() <= 90.0 + 1e-3, "{deg}: {d:?}");
            if deg.abs() <= 90.0 {
                assert!(d.flip_v && !d.flip_h, "{deg}: {d:?}");
                assert!((d.angle_deg - deg).abs() < 1e-3, "{deg}: {d:?}");
            } else {
                assert!(d.flip_h && !d.flip_v, "{deg}: {d:?}");
            }
        }
        // Exactly 90° is a tie and keeps the horizontal reading.
        let d = decompose_transform(Some([0.0, 1.0, 1.0, 0.0, 0.0, 0.0]));
        assert!(d.flip_h && !d.flip_v, "{d:?}");
    }

    /// The flip InDesign names (`absoluteFlip`) for the matrices its own
    /// Flip Vertical / Flip Horizontal made of items turned 0°, 30° and
    /// 120° (`tooling/oracle/indesign/flip-probe.json`).
    #[test]
    fn a_reflection_names_the_flip_indesign_names() {
        let (c, s) = (0.866_025_4_f32, 0.5_f32);
        for (m, vertical) in [
            ([1.0, 0.0, 0.0, -1.0], true),
            ([-1.0, 0.0, 0.0, 1.0], false),
            ([c, s, s, -c], true),
            ([-c, -s, -s, c], false),
            ([-s, c, c, s], false),
            ([s, -c, -c, -s], true),
        ] {
            let d = decompose_transform(Some([m[0], m[1], m[2], m[3], 0.0, 0.0]));
            assert_eq!((d.flip_v, d.flip_h), (vertical, !vertical), "{m:?}: {d:?}");
        }
    }

    #[test]
    fn translation_preserved_on_recompose() {
        let m = [2.0, 0.0, 0.0, 2.0, 33.0, 44.0];
        let d = decompose_transform(Some(m));
        assert_eq!(d.translate, [33.0, 44.0]);
        let re = recompose_transform(&d);
        assert!((re[4] - 33.0).abs() < 1e-4 && (re[5] - 44.0).abs() < 1e-4);
    }
}
