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

//! `PropertyPath`, the property a `SetProperty` names, and the address of a path point.

use super::*;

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
    /// Engine ADR 1398 — the text's stroke colour (`StrokeColor` on a run
    /// or a text style): `Value::ColorRef(Some(swatch))`; `ColorRef(None)`
    /// clears the level's own value (inherit). On a `StoryRange`, or a
    /// paragraph / character style through `SetStyleProperty`. Paint-only.
    CharacterStrokeColor,
    /// Engine ADR 1398 — the text stroke's weight in points
    /// (`StrokeWeight`): `Value::Length`, `Length(None)` clears (a stroke
    /// with no weight draws at 1 pt). Paint-only.
    CharacterStrokeWeight,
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
    /// Engine ADR 1501 — `<TextWrapPreference TextWrapSide="…">`, the side
    /// of the obstacle text stands on. `Value::Text` carrying the IDML
    /// token (`"BothSides"`, `"LeftSide"`, `"RightSide"`,
    /// `"SideTowardsSpine"`, `"SideAwayFromSpine"`, `"LargestArea"`); the
    /// empty string clears it (both sides). Same `Option<TextWrap>`
    /// handling as `FrameTextWrapContourType`.
    FrameTextWrapSide,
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
    /// W0.1 — OpenType features as a space-separated tag list
    /// (`Value::Text`), a view onto the run's discrete features (the
    /// `OTF*` toggles and `Ligatures`; engine ADR 134, amendment
    /// 2026-12-21). A read lists the features on. Bare tags
    /// (`"frac ordn ss01"`) write the whole set; signed tags
    /// (`"+frac -liga"`) turn those features on or off and keep the
    /// rest; empty clears the run's own settings. Tags the model cannot
    /// hold are kept as written. Reflow-affecting. Addressed against a
    /// `NodeId::StoryRange`.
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
    /// Engine ADR 1532 — what a page item shows, in words
    /// (`Spread::alt_texts`), on all six kinds. `Value::Text`; `""` removes
    /// it. A tagged PDF's `/Alt`.
    ItemAltText,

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

    // ---- engine ADR 1342 — the document's rulers -----------------------
    /// The ruler origin (`<ViewPreference RulerOrigin>`), on
    /// `NodeId::Document`: `Value::Text` `SpreadOrigin`, `PageOrigin` or
    /// `SpineOrigin`; `""` unsets it (the spread origin). Where a script
    /// that asks for the document's rulers measures positions from. Nothing
    /// on the page moves.
    DocumentRulerOrigin,
    /// The horizontal ruler units (`<ViewPreference
    /// HorizontalMeasurementUnits>`): `Value::Text`, one of
    /// `ViewPreference::UNITS`; `""` unsets it (points).
    DocumentHorizontalUnits,
    /// The vertical ruler units (`VerticalMeasurementUnits`), as
    /// [`Self::DocumentHorizontalUnits`].
    DocumentVerticalUnits,
    /// The rulers' zero point (`<Document ZeroPoint>`): `Value::Lengths`
    /// `[x, y]` pt from the ruler origin, `[]` unsets it (`[0, 0]`).
    DocumentZeroPoint,
    /// Engine ADR 1357 — `<DocumentPreference OverprintBlack>` on
    /// `NodeId::Document`: `Value::Bool`, default true. Every page repaints.
    DocumentOverprintBlack,
    /// Engine ADR 1378 — `<DocumentPreference PageWidth>`
    /// (`NodeId::Document`), pt: the page size of File ▸ Document Setup,
    /// which new pages take (each page keeps its own bounds).
    DocumentPageWidth,
    /// `<DocumentPreference PageHeight>`, pt.
    DocumentPageHeight,

    // ---- engine ADR 1393 — the placed content's turn ------------------
    /// The turn of a graphic frame's placed picture (rectangle, oval,
    /// polygon), degrees, as [`Self::FrameRotationAngle`] is the frame's:
    /// read as [`Self::ImageContentTransform`] decomposes. A write turns
    /// the picture about the centre of the frame's box, the RotateContent
    /// gesture's pivot, so its scale, its mirroring and the point under
    /// that centre stay; the frame does not move, and the inverse restores
    /// the matrix exactly. `Value::Length(None)` reads on a frame whose
    /// picture has no transform of its own (it fills the frame); a write
    /// there is refused.
    ImageContentRotationAngle,

    // ---- engine ADR 1397 — the text fill's tint ------------------------
    /// A run's fill tint (`FillTint`), percent 0–100: `Value::Length`,
    /// `Length(None)` clears the run's own value (its style's, else the
    /// swatch at full strength). On a `StoryRange`. Paint-only.
    CharacterFillTint,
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
