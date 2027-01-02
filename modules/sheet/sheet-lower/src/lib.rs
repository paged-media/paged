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

//! # sheet-lower — pure model -> `LoweredContent` IR (spec §8.2/§8.3, T0)
//!
//! Lowers one `(sheet, range, view options)` binding into the
//! [`LoweredContent`] IR a host frame is compiled from. T0 is a **single
//! frame**: no threading/pagination (that is T1 — `header_rows` is parsed
//! and carried but unused, documented below). Lowering is **pure** —
//! `&SheetModel -> LoweredContent`, no SDK, no mutation, no evaluation
//! (formula cells lower their *cached* `sheet_core::Cell::value`; spec:
//! lowered content is derived state).
//!
//! The Rust IR is the source of truth for the wire shape; the TS mirror
//! `packages/sheet-host-model/src/lowered.ts` is the SAME contract. serde
//! emits `camelCase` (so `widthPt`/`heightPt`/`rowSpan`/`colSpan`) and the
//! `align` field renders the LOWERCASE `Align` variant name
//! (`"general"`/`"left"`/`"center"`/`"right"`) via [`serialize_align`] —
//! `sheet_core::Align`'s own derive would emit `"General"`, so we override
//! it here without touching the frozen leaf crate.
//!
//! ## T0 rulings (each documented at its use site)
//!
//! - **Column width** (sheet ADR 544): the model's `col_widths` are the
//!   widths the workbook stores; `sheet_core::width` turns them into points
//!   as Excel does (a column nobody sized is 64 px = 48 pt for Calibri 11).
//! - **Row height** (spec §8.2): model `row_heights` are already points;
//!   absent => [`DEFAULT_ROW_PT`] (15.0 pt).
//! - **Cell text** (spec §8.3): "the lowered text *is* the formatted
//!   value" — each cell's style resolves to a number-format code
//!   (`StyleTable::num_fmt_of`), compiled via a local [`FormatCache`] and
//!   rendered by [`format_value`] with the workbook date system. Empty
//!   cells lower to `""` so the IR's `cells` vector covers the FULL range
//!   width positionally (the TS tab-joiner relies on positional columns).
//! - **Align** (Excel default): the style's `align` if not `General`,
//!   otherwise type-derived — numbers/dates right, text left, bool/error
//!   centered. T0 has no per-cell numeric-vs-date split beyond the format,
//!   so any `Number` is treated as right-aligned (dates are numbers).
//! - **Rules** (spec §8.2/§8.5, content space): with
//!   [`ViewOptions::include_grid_rules`], a horizontal rule sits at every
//!   row boundary `0..=rows` (`at` = cumulative y, spanning the full
//!   width) and a vertical rule at every column boundary `0..=cols`
//!   (`at` = cumulative x, spanning the full height). Origin is the
//!   range's top-left (frame-content coordinates).
//! - **Merges** (spec §8.2): model merges intersecting the range, clipped
//!   to the range and re-based so `row`/`col` are offsets *within* the
//!   range.
//!
//! ## Determinism (spec §12.4)
//!
//! Output is a deterministic function of `(model, sheet, range, opts)`:
//! the worksheet cell grid is a `BTreeMap` (ordered iteration) and the
//! lowering walks rows/cols in index order, so two runs yield
//! `serde_json`-equal output (asserted in tests).

use sheet_core::{Align, Cell, CellValue, SheetId, SheetModel};
use sheet_format::{FormatCache, FormatCtx};

// ---- Multi-frame pagination (spec §8.2, T1; the "killer feature"). ----
//
// `lower_range` (this file) is the single-frame primitive; `paginate` threads
// a tall range across an ordered list of frame content-boxes (S-05: the chain
// TOPOLOGY is still an SDK gap, so the caller supplies the ordered frames).
pub mod paginate;
pub use paginate::{
    paginate, paginate_lowered, paginate_sequence, FrameBox, Page, PaginateOptions,
};

// ---- Style resolution (IR v2, M1 style-map track; spec §8.3). ----
//
// The resolver that turns a cell's `StyleId` + a `VisualStyleSource` into the
// deduplicated `LoweredContent.styles` table + per-cell `style_key`. The SAME
// resolver feeds the grid scene (cross-surface parity).
pub mod style;
/// The per-cell styler both the page lowering and the grid scene call.
pub mod styler;
pub use cfdraw::{
    apply_delta, icon_shapes, place_icon, BarDraw, CellCf, CellCfSource, IconDraw, IconRect,
    IconShape, NoCf, VisualDelta,
};
pub use style::{
    resolve_delta, resolve_dxf_delta, resolve_visual, run_attrs, BorderLine, BorderLines,
    FillGradient, FillGradientStop, FillPattern, NoStyles, StyleResolver, VisualAttrs,
    VisualStyleSource, INDENT_LEVEL_PT,
};
pub use styler::CellStyler;
/// Excel named styles → document styles (sheet ADR 524).
pub mod docmap;
pub use docmap::{apply_doc_map, DocStyleMap, DocStyleTarget};

// ---- Conditional formatting → style overrides (T2 cond-fmt track; §10.4). ----
//
// Pure value-comparison + colour-scale evaluation that folds a matched cf rule's
// differential format into the lowered style (no `sheet-calc` / `sheet-xlsx`
// dep — the xlsx side converts its parsed cf model into these mirror types).
pub mod cfdraw;
pub mod condfmt;
// ---- Lowering over EXPLICIT tracks (ADR 510: the page side of a frame window). ----
pub mod table_band;
pub mod tracks;
pub use condfmt::{
    CfBlock, CfOperator, CfRule, CfRuleKind, ColorScale, DataBar, ScaleStop, SheetCondFmt,
};
pub use tracks::{
    heading_col_width_pt, lower_tracks, lower_tracks_cf, lower_tracks_styled, row_height_pt,
    TrackOptions, HEADING_INDEX,
};

// ---- T0 geometry rulings (spec §8.2). ----

/// The default row height in points (Excel's 15 pt for the default font).
/// Model `row_heights` are already points, so this is a direct fallback.
pub const DEFAULT_ROW_PT: f64 = 15.0;

/// The inset (pt) of a conditional-formatting data bar from its cell edges
/// (spec §8.2 page-draw lane) — a small margin so the drawn bar reads inside
/// the cell, never touching the grid rules. Clamped to a quarter of the cell
/// in `databar_rect` for tiny cells.
pub const DATABAR_INSET_PT: f64 = 1.5;

// ---- The IR (FROZEN wire shape; mirrored by lowered.ts). ----

/// The complete lowered region for one frame (spec §8.2). Column + row
/// geometry, grid rules, and merges — pure data the host translator
/// (`sheet_file::page`) compiles into Mutations. It computes none of
/// this; the engine already did.
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoweredContent {
    pub cols: Vec<LoweredCol>,
    pub rows: Vec<LoweredRow>,
    pub rules: RuleSet,
    pub merges: Vec<MergeSpan>,
    /// The style map (IR v2, M1 style-map track). Indexed by
    /// [`LoweredCell::style_key`]; key 0 is the default style. T0 emits a
    /// one-entry table (`[LoweredStyle::default_key0()]`); the style-map
    /// track populates real styles in Phase B. Additive — the TS mirror
    /// keeps it optional so existing fixtures stay valid.
    #[serde(default)]
    pub styles: Vec<LoweredStyle>,
    /// Conditional-formatting DATA BARS as drawn rects (spec §8.2/§10.4, the
    /// page-draw geometry lane). Each is one proportional rect inside a cell,
    /// in content-space pt (origin = the range top-left), with a `#RRGGBB`
    /// fill — the host lowers each to a `paged.draw` `insertPath`, exactly the
    /// native-vector lane charts use. Empty unless a data-bar cf rule covers a
    /// numeric cell in the range; the unstyled/styled lowering paths leave it
    /// empty (data bars come only from [`lower_range_condfmt`]). Additive on
    /// the wire (the TS mirror keeps it optional).
    #[serde(default)]
    pub databars: Vec<DataBarRect>,
    /// Conditional-format ICONS (W2.4, icon sets): each cell's icon as
    /// filled polygons in content space — the page draws them as paths, the
    /// grid fills them. Omitted on the wire when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub icons: Vec<IconRect>,
    /// How many leading rows are table HEADER rows (they repeat on every
    /// continuation frame of a threaded table): the frozen rows a frame
    /// window shows, plus the printed column-heading row. Only
    /// [`lower_tracks`] sets it; omitted on the wire when 0 (additive).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub header_rows: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// One column's geometry: its range-relative index and lowered width (pt).
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoweredCol {
    pub index: u32,
    pub width_pt: f64,
}

/// One row's geometry plus its cells. The `cells` vector covers the FULL
/// range width positionally (empty cells carry `text: ""`) so the host
/// tab-joiner aligns columns (spec §8.3 / S-03 degradation).
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoweredRow {
    pub index: u32,
    pub height_pt: f64,
    pub cells: Vec<LoweredCell>,
}

/// One lowered cell: the range-relative column, the FORMATTED text (the
/// number-format output IS the text, spec §8.3), and the resolved
/// alignment.
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoweredCell {
    pub col: u32,
    pub text: String,
    /// Serialized as the lowercase variant name to match `lowered.ts`'s
    /// `Align` union — `sheet_core::Align`'s own derive would emit
    /// PascalCase, so we override only the wire form here.
    #[serde(
        serialize_with = "serialize_align",
        deserialize_with = "deserialize_align"
    )]
    pub align: Align,
    /// Index into [`LoweredContent::styles`] (IR v2, M1 style-map track).
    /// `0` = the default style. T0 emits `0` everywhere (real per-cell
    /// styles arrive with the style-map track in Phase B). serde camelCase
    /// → `styleKey`.
    pub style_key: u32,
    /// The number format's repeat-fill character (`*x`, ruling
    /// `sheet.format.padding`). When set, `text` holds a TAB where the fill
    /// stands: the part before it sits at the cell's left edge, the part after
    /// at its right edge, and the character repeats between (the page puts a
    /// right tab stop with this leader at the cell's inner width; the grid
    /// painter repeats it). Omitted when the format has no fill.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    /// A rich-text cell's runs (W2.2): each run's text and style key; their
    /// texts spell `text`. Omitted for plain text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runs: Option<Vec<LoweredRun>>,
}

/// One run of a rich-text cell: its text and its style (a key into the same
/// styles table).
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Eq, Hash, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoweredRun {
    pub text: String,
    pub style_key: u32,
}

/// Excel's stacked text (`textRotation="255"`): one character per line.
pub fn stack_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len() * 2);
    for (i, ch) in text.chars().filter(|c| *c != '\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        out.push(ch);
    }
    out
}

/// One visual cell style (IR v2, M1 style-map track). A flat, host-ready
/// description (bold/italic, font, fills, borders) the translator maps to
/// frame styling. T0 only ever emits the default ([`LoweredStyle::
/// default_key0`]); the XLSX visual-parse + IR-styles track fills real
/// entries in Phase B. All `Option`/`bool` fields are additive on the wire
/// (the TS mirror keeps them optional).
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoweredStyle {
    pub key: u32,
    pub bold: bool,
    pub italic: bool,
    pub font_size_pt: Option<f64>,
    pub font_name: Option<String>,
    pub fill_rgb: Option<String>,
    pub text_rgb: Option<String>,
    pub border_top: bool,
    pub border_right: bool,
    pub border_bottom: bool,
    pub border_left: bool,
    /// Underlined text (Wave 6; omitted on the wire when false).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub underline: bool,
    /// Vertical alignment (`"top"` / `"center"` / `"justify"` /
    /// `"distributed"` / `"bottom"`); omitted when the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_align: Option<String>,
    /// Wrap text inside the cell (omitted when false).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub wrap: bool,
    /// Per-edge border lines (style, weight, colour); omitted when no edge
    /// carries one. The `border_*` flags above stay the presence summary.
    #[serde(default, skip_serializing_if = "BorderLines::is_empty")]
    pub border_lines: BorderLines,
    // ---- W2.2 (sheet ADR 518), each omitted on the wire when default. ----
    /// The document swatch the fill names: the page uses it instead of a
    /// minted content-addressed swatch (ADR 508 mints only without one).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_swatch: Option<String>,
    /// The document swatch the text colour names.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_swatch: Option<String>,
    /// The theme slot (and DrawingML transforms) the fill colour follows
    /// (engine ADR 1056): the page mints the fill's swatch with this
    /// reference, so applying a theme recolours the cell. Only where the
    /// workbook's theme resolves it to `fill_rgb`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_theme: Option<sheet_format::ThemeRef>,
    /// The same for the text colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_theme: Option<sheet_format::ThemeRef>,
    /// A pattern fill (not solid); `fill_rgb` holds its blend.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_pattern: Option<style::FillPattern>,
    /// A gradient fill; `fill_rgb` holds its mean colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_gradient: Option<style::FillGradient>,
    /// The indent in points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indent_pt: Option<f64>,
    /// `textRotation` (1–180, 255 = stacked).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<u32>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shrink: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub strike: bool,
    /// `"superscript"` / `"subscript"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vert_align: Option<String>,
    /// `"double"` / `"singleAccounting"` / `"doubleAccounting"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_style: Option<String>,
    /// `"fill"` / `"justify"` / `"centerContinuous"` / `"distributed"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h_align: Option<String>,
    /// The Excel named cell style (not Normal).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub named_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc_char_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc_para_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc_cell_style: Option<String>,
}

impl LoweredStyle {
    /// The default style at key 0: no emphasis, no explicit font/fill/text
    /// colour, no borders. T0 emits exactly this single entry.
    pub fn default_key0() -> Self {
        LoweredStyle {
            key: 0,
            bold: false,
            italic: false,
            font_size_pt: None,
            font_name: None,
            fill_rgb: None,
            text_rgb: None,
            border_top: false,
            border_right: false,
            border_bottom: false,
            border_left: false,
            underline: false,
            v_align: None,
            wrap: false,
            border_lines: BorderLines::default(),
            fill_swatch: None,
            text_swatch: None,
            fill_theme: None,
            text_theme: None,
            fill_pattern: None,
            fill_gradient: None,
            indent_pt: None,
            rotation: None,
            shrink: false,
            strike: false,
            vert_align: None,
            underline_style: None,
            h_align: None,
            named_style: None,
            doc_char_style: None,
            doc_para_style: None,
            doc_cell_style: None,
        }
    }
}

/// One conditional-formatting DATA BAR as a drawn rect (spec §8.2/§10.4 — the
/// page-draw geometry lane). The rect is in content-space pt (origin = the
/// range's top-left, the same frame-content system as [`Rule`]), sized so it
/// fills `fill_fraction` of the cell's width, inset slightly from the cell
/// edges (a publishing-clean bar that does not touch the grid rules). `fill`
/// is the bar colour as `#RRGGBB`. The host lowers each to a `paged.draw`
/// `insertPath` (the native-vector lane), NOT a style fill.
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DataBarRect {
    /// The cell's range-relative `(row, col)` (for host hit-testing / debug).
    pub row: u32,
    pub col: u32,
    /// The rect's content-space top-left + size (pt).
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// The bar's value share of the cell width, `[0, 1]` (carried so a host
    /// can re-derive or label the bar; `w` already encodes it).
    pub fill_fraction: f64,
    /// The bar fill colour, `#RRGGBB`.
    pub fill: String,
    /// A negative bar (W2.4; omitted when false).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub negative: bool,
    /// Drawn as a gradient fading to white (the 2006 look).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub gradient: bool,
    /// The bar's border colour, `#RRGGBB`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border: Option<String>,
    /// The axis x (content-space pt) when the bar range holds negatives.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub axis_x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub axis_color: Option<String>,
    /// The document swatch the bar colour names.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swatch: Option<String>,
}

/// The horizontal/vertical rule sets (spec §8.2 grid rules).
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct RuleSet {
    /// Horizontal rules — run along x at a given y (`at`).
    pub h: Vec<Rule>,
    /// Vertical rules — run along y at a given x (`at`).
    pub v: Vec<Rule>,
}

/// One drawn line. `at` is the offset along the rule's cross-axis (y for an
/// h-rule, x for a v-rule); `from`..`to` is the extent along its own axis.
/// All content-space pt with origin at the range's top-left.
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub at: f64,
    pub from: f64,
    pub to: f64,
}

/// A merged span anchored at its top-left cell, re-based to range-relative
/// coordinates (spec §8.2).
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MergeSpan {
    pub row: u32,
    pub col: u32,
    pub row_span: u32,
    pub col_span: u32,
}

/// Per-frame view options (spec §8.2). `header_rows` is **parsed and
/// carried but UNUSED in T0**: repeated-header threading is a T1 feature
/// (`sheet.lower.pagination.*`); keeping the field now freezes the call
/// shape so T1 needs no signature change.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct ViewOptions {
    pub include_grid_rules: bool,
    pub header_rows: u32,
}

impl Default for ViewOptions {
    /// Rules on, no header threading — the plain single-frame default.
    fn default() -> Self {
        ViewOptions {
            include_grid_rules: true,
            header_rows: 0,
        }
    }
}

/// An inclusive, 0-based cell range to lower. Endpoints are NOT required to
/// be ordered; [`lower_range`] normalizes them.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct CellRange {
    pub r0: u32,
    pub c0: u32,
    pub r1: u32,
    pub c1: u32,
}

impl CellRange {
    /// `(top, left, bottom, right)` with `top <= bottom` and
    /// `left <= right` — the canonical inclusive box.
    fn normalized(&self) -> (u32, u32, u32, u32) {
        (
            self.r0.min(self.r1),
            self.c0.min(self.c1),
            self.r0.max(self.r1),
            self.c0.max(self.c1),
        )
    }
}

/// serde hook: render `Align` as the agreed lowercase variant name. The TS
/// contract (`lowered.ts`) is the wire authority — `"general"`/`"left"`/
/// `"center"`/`"right"`.
fn serialize_align<S>(align: &Align, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    s.serialize_str(align_str(*align))
}

/// The inverse of [`serialize_align`]; an unknown name is General.
fn deserialize_align<'de, D>(d: D) -> Result<Align, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let s: std::borrow::Cow<'de, str> = serde::Deserialize::deserialize(d)?;
    Ok(match s.as_ref() {
        "left" => Align::Left,
        "center" => Align::Center,
        "right" => Align::Right,
        _ => Align::General,
    })
}

/// `Align` -> its lowercase wire token.
fn align_str(align: Align) -> &'static str {
    match align {
        Align::General => "general",
        Align::Left => "left",
        Align::Center => "center",
        Align::Right => "right",
    }
}

/// Lower a `(sheet, range, view options)` binding to the [`LoweredContent`]
/// IR for one frame (spec §8.2, T0). Pure: reads the model, never mutates
/// or evaluates. An unknown `sheet` lowers to an empty-but-shaped region
/// (column/row geometry from the range, no cells/merges) rather than
/// panicking — lowering is best-effort derived state.
///
/// This is the unstyled door (frozen signature): every cell resolves to the
/// default style (key 0). Callers with a [`VisualStyleSource`] (the parsed
/// XLSX visual styles) use [`lower_range_styled`] to populate the IR-v2
/// styles table.
pub fn lower_range(
    model: &SheetModel,
    sheet: SheetId,
    range: CellRange,
    opts: &ViewOptions,
) -> LoweredContent {
    lower_range_styled(model, sheet, range, opts, &style::NoStyles)
}

/// Lower a `(sheet, range, view options)` binding, resolving REAL visual
/// styles through `visual` into the IR-v2 [`LoweredContent::styles`] table +
/// per-cell `style_key` (spec §8.3, the style-map track). Identical to
/// [`lower_range`] in every other respect; passing [`style::NoStyles`]
/// reproduces it exactly. The grid scene resolves the SAME styles for the
/// SAME cells (`sheet_grid::grid_scene_styled`) — the cross-surface-parity
/// contract.
pub fn lower_range_styled(
    model: &SheetModel,
    sheet: SheetId,
    range: CellRange,
    opts: &ViewOptions,
    visual: &impl style::VisualStyleSource,
) -> LoweredContent {
    lower_range_condfmt(
        model,
        sheet,
        range,
        opts,
        visual,
        &condfmt::SheetCondFmt::default(),
    )
}

/// Lower a `(sheet, range, view options)` binding with CONDITIONAL FORMATTING
/// folded into the styles (spec §10.4, §8.3; the M2 cond-fmt track). For every
/// cell, the base visual style (`visual`) is resolved, then any matching cf
/// rule's differential format is folded ON TOP (the §8.3 "constrained local
/// override"). Cells whose cf result equals their base style keep the base key;
/// cf-painted cells get their own deduped key — so two cells with the same base
/// style but different cf outcomes correctly carry DIFFERENT `style_key`s
/// (which the `StyleId`-cached resolver alone cannot express).
///
/// Identical to [`lower_range_styled`] in geometry/text/rules/merges; passing an
/// empty [`condfmt::SheetCondFmt`] reproduces it exactly (every cell's effective
/// style equals its base). Pure: cf evaluation reads ONLY the cell's cached
/// value + the range's value domain — never the calc engine (`sheet-lower` has
/// no `sheet-calc` dep). `expression` rules that need a formula evaluator are
/// DEFERRED (apply no override; documented in `condfmt`).
///
/// Styles go through [`styler::CellStyler`] — the same per-cell path the grid
/// scene uses, so a cell's `style_key` and style are equal on both surfaces.
pub fn lower_range_condfmt(
    model: &SheetModel,
    sheet: SheetId,
    range: CellRange,
    opts: &ViewOptions,
    visual: &impl style::VisualStyleSource,
    cf: &condfmt::SheetCondFmt,
) -> LoweredContent {
    lower_range_cf(model, sheet, range, opts, visual, cf, None)
}

/// [`lower_range_condfmt`] with conditional formatting evaluated through `src` (W2.4,
/// the session's `sheet_calc::cf` evaluator) instead of the static rules.
pub fn lower_range_cf(
    model: &SheetModel,
    sheet: SheetId,
    range: CellRange,
    opts: &ViewOptions,
    visual: &impl style::VisualStyleSource,
    cf: &condfmt::SheetCondFmt,
    src: Option<&dyn crate::cfdraw::CellCfSource>,
) -> LoweredContent {
    let (top, left, bottom, right) = range.normalized();
    let ws = model.sheet(sheet);

    let ctx = FormatCtx::new(model.calc.date_system, model.calc.locale);
    let mut cache = FormatCache::default();
    // The style table is built as cells are walked (row/col index order —
    // deterministic), base style folded with cf.
    let mut styler = styler::CellStyler::new(visual, cf, ws).with_cf_source(src);

    // ---- Columns: range-relative index + width (pt). ----
    let mut cols = Vec::with_capacity((right - left + 1) as usize);
    let mut col_x: Vec<f64> = Vec::with_capacity((right - left + 2) as usize);
    let mut x = 0.0_f64;
    for c in left..=right {
        col_x.push(x);
        // A hidden column is not lowered (it keeps its boundary at zero
        // width, so `col_x` stays indexed by range-relative column).
        if ws.is_some_and(|w| w.col_hidden(c)) {
            continue;
        }
        let width_pt = model.col_width_pt(sheet, c);
        cols.push(LoweredCol {
            index: c - left,
            width_pt,
        });
        x += width_pt;
    }
    col_x.push(x); // trailing boundary
    let total_width = x;

    // ---- Rows: range-relative index + height (pt) + cells. ----
    // Data bars (spec §8.2 page-draw geometry lane) accumulate as we walk: a
    // numeric cell under a data-bar cf rule yields one proportional drawn rect
    // in content-space pt (col_x/row_y give the cell box). NOT a style fill.
    let mut databars: Vec<DataBarRect> = Vec::new();
    let mut icons: Vec<IconRect> = Vec::new();
    let mut rows = Vec::with_capacity((bottom - top + 1) as usize);
    let mut row_y: Vec<f64> = Vec::with_capacity((bottom - top + 2) as usize);
    let mut y = 0.0_f64;
    for r in top..=bottom {
        // Hidden rows (saved hidden, or hidden by a filter view) are not
        // lowered; the surviving rows keep their range-relative `index`, so
        // a consumer maps model rows exactly as before (Wave 7).
        if ws.is_some_and(|w| w.row_hidden(r)) {
            continue;
        }
        row_y.push(y);
        let height_pt = ws
            .and_then(|w| w.row_heights.get(&r).copied())
            .unwrap_or(DEFAULT_ROW_PT);

        // Cells cover the FULL range width positionally (empty => "").
        let mut cells = Vec::with_capacity((right - left + 1) as usize);
        for c in left..=right {
            if ws.is_some_and(|w| w.col_hidden(c)) {
                continue;
            }
            let (text, align, style_key, fill, runs) = match ws.and_then(|w| w.cell(r, c)) {
                Some(cell) => {
                    let d = lower_cell_cf(&mut styler, model, r, c, cell, &mut cache, &ctx);
                    // cf evaluates at the cell's MODEL (absolute) coordinates.
                    let key = styler.key_for_display(r, c, cell, d.color);
                    let runs = styler.runs(sheet, (r, c), cell, &d.text);
                    // Data-bar geometry (the page-draw lane): a separate pass
                    // from the style override — a cell can carry both a dxf
                    // style and a drawn bar (Excel layers them).
                    let cell_x = col_x[(c - left) as usize];
                    let cell_w = col_x[(c - left + 1) as usize] - cell_x;
                    if let Some(bar) = styler.databar(r, c, cell) {
                        databars.push(bar_rect(
                            r - top,
                            c - left,
                            (cell_x, y, cell_w, height_pt),
                            &bar,
                        ));
                    }
                    if let Some(icon) = styler.icon(r, c, cell) {
                        icons.push(place_icon(
                            r - top,
                            c - left,
                            &icon,
                            cell_x,
                            y,
                            height_pt,
                            DATABAR_INSET_PT,
                        ));
                    }
                    (d.text, d.align, key, d.fill.map(String::from), runs)
                }
                None => (
                    String::new(),
                    Align::General,
                    styler.key_for_empty(r, c),
                    None,
                    None,
                ),
            };
            cells.push(LoweredCell {
                col: c - left,
                text,
                align,
                style_key,
                fill,
                runs,
            });
        }

        rows.push(LoweredRow {
            index: r - top,
            height_pt,
            cells,
        });
        y += height_pt;
    }
    row_y.push(y); // trailing boundary
    let total_height = y;

    // ---- Grid rules (content-space, origin = range top-left). ----
    let rules = if opts.include_grid_rules {
        let h = row_y
            .iter()
            .map(|&at| Rule {
                at,
                from: 0.0,
                to: total_width,
            })
            .collect();
        let mut xs = col_x.clone();
        xs.dedup();
        let v = xs
            .iter()
            .map(|&at| Rule {
                at,
                from: 0.0,
                to: total_height,
            })
            .collect();
        RuleSet { h, v }
    } else {
        RuleSet::default()
    };

    // ---- Merges: intersect the range, clip, re-base to range-relative. ----
    let merges = lower_merges(ws, sheet, top, left, bottom, right);

    // The deduped IR-v2 styles table the cells' `style_key`s index into.
    // With `NoStyles` and no cf this is exactly
    // `[LoweredStyle::default_key0()]` (the frozen-`lower_range` table).
    let styles = styler.into_styles();
    // Stacked text (`textRotation="255"`): one character per line, on both
    // surfaces (the grid applies the same `stack_text`).
    for row in &mut rows {
        for cell in &mut row.cells {
            if styles
                .get(cell.style_key as usize)
                .is_some_and(|s| s.rotation == Some(sheet_core::visual::ROTATION_STACKED))
            {
                cell.text = stack_text(&cell.text);
                cell.runs = None;
                cell.fill = None;
            }
        }
    }

    LoweredContent {
        cols,
        rows,
        rules,
        merges,
        styles,
        databars,
        icons,
        header_rows: 0,
    }
}

/// Build one [`DataBarRect`] for a cell at content-space `(cell_x, cell_y)`
/// with size `(cell_w, cell_h)`: the bar's `start..end` share of the cell's
/// inner width (inset by [`DATABAR_INSET_PT`] on every edge, so it reads as
/// a bar inside the cell without touching the rules), its colours, the axis.
/// Both surfaces build their bars here.
pub fn bar_rect(
    row: u32,
    col: u32,
    (cell_x, cell_y, cell_w, cell_h): (f64, f64, f64, f64),
    bar: &BarDraw,
) -> DataBarRect {
    let inset = DATABAR_INSET_PT.min(cell_w / 4.0).min(cell_h / 4.0);
    let avail_w = (cell_w - 2.0 * inset).max(0.0);
    let (s, e) = (bar.start.clamp(0.0, 1.0), bar.end.clamp(0.0, 1.0));
    let hex = |c: (u8, u8, u8)| format!("#{:02X}{:02X}{:02X}", c.0, c.1, c.2);
    DataBarRect {
        row,
        col,
        x: cell_x + inset + avail_w * s,
        y: cell_y + inset,
        w: avail_w * (e - s).max(0.0),
        h: (cell_h - 2.0 * inset).max(0.0),
        fill_fraction: (e - s).max(0.0),
        fill: hex(bar.color),
        negative: bar.negative,
        gradient: bar.gradient,
        border: bar.border.map(hex),
        axis_x: bar
            .axis
            .map(|a| cell_x + inset + avail_w * a.clamp(0.0, 1.0)),
        axis_color: bar.axis.map(|_| hex(bar.axis_color)),
        swatch: bar.color_swatch.clone(),
    }
}

/// A cell's display with its conditional formatting: a differential number
/// format renders the text, and "show bar / icon only" hides it (W2.4).
pub fn lower_cell_cf<S: VisualStyleSource>(
    styler: &mut CellStyler<'_, S>,
    model: &SheetModel,
    row: u32,
    col: u32,
    cell: &Cell,
    cache: &mut FormatCache,
    ctx: &FormatCtx,
) -> CellDisplay {
    let code = styler.cf_num_fmt(row, col, cell);
    let mut d = lower_cell_display_code(model, cell, code.as_deref(), cache, ctx);
    if styler.hides_value(row, col, cell) {
        d.text.clear();
        d.fill = None;
    }
    d
}

/// Lower one cell to `(formatted text, resolved align)`. The text is the
/// number-format render of the cell's CACHED value (spec §8.3 — never
/// evaluated); the align is the Excel default resolution. Public so the grid
/// scene renders a cell's text through the very same function.
pub fn lower_cell(
    model: &SheetModel,
    cell: &Cell,
    cache: &mut FormatCache,
    ctx: &FormatCtx,
) -> (String, Align) {
    let code = model.styles.num_fmt_of(cell.style);
    // A malformed stored format code must not break lowering — fall back to
    // General (its compile cannot fail), matching the calc/format engines'
    // never-panic posture.
    let text = match cache.get(code) {
        Ok(fmt) => sheet_format::format_value(&cell.value, fmt, ctx),
        Err(_) => sheet_format::format_general_in(&cell.value, ctx.locale),
    };
    let style_align = model.styles.style(cell.style).align;
    let align = resolve_align(style_align, &cell.value);
    (text, align)
}

/// What a cell shows of a value it is too narrow for.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Narrow {
    /// As much of the text as there is room for.
    #[default]
    Text,
    /// `#` from side to side.
    Hashes,
    /// The number at these bytes of the text with fewer decimals or an
    /// exponent, and `#` when that does not fit either.
    Number { start: usize, end: usize },
}

impl Narrow {
    /// Only General rounds to the cell; any other format says its digits.
    fn of(
        value: &CellValue,
        code: &str,
        text: &str,
        cache: &mut FormatCache,
        ctx: &FormatCtx,
    ) -> Self {
        let number = match value {
            CellValue::Text(_) | CellValue::Empty => return Self::Text,
            CellValue::Bool(_) | CellValue::Error(_) => return Self::Hashes,
            CellValue::Number(n) => *n,
        };
        if code.eq_ignore_ascii_case("general") {
            let start = text.len() - text.trim_start_matches('-').len();
            let end = text.len();
            return Self::Number { start, end };
        }
        if !code.to_ascii_lowercase().contains("general") {
            return Self::Hashes;
        }
        let written = cache.get("General").ok().and_then(|general| {
            let value = CellValue::Number(number.abs());
            let number = sheet_format::format_value_display(&value, general, ctx).text;
            Some((text.find(&number)?, number.len()))
        });
        match written {
            Some((start, n)) => Self::Number {
                start,
                end: start + n,
            },
            None => Self::Hashes,
        }
    }
}

/// One cell as it displays: its text (a TAB where a repeat fill stands), its
/// alignment, the number format's colour and the fill character. What both
/// surfaces render a cell's text from ([`lower_cell`] is its text and
/// alignment with the fill character written once).
#[derive(Clone, Debug, PartialEq)]
pub struct CellDisplay {
    pub text: String,
    pub align: Align,
    pub color: Option<sheet_format::FormatColor>,
    pub fill: Option<char>,
    pub narrow: Narrow,
    /// The style names no alignment: `align` is the value's own.
    pub general: bool,
}

/// [`lower_cell`] with the number format's colour and repeat fill
/// (rulings `sheet.format.color-brackets`, `sheet.format.padding`).
pub fn lower_cell_display(
    model: &SheetModel,
    cell: &Cell,
    cache: &mut FormatCache,
    ctx: &FormatCtx,
) -> CellDisplay {
    lower_cell_display_code(model, cell, None, cache, ctx)
}

/// [`lower_cell_display`] through `code` instead of the cell's own number
/// format (a conditional format's differential number format, W2.4).
pub fn lower_cell_display_code(
    model: &SheetModel,
    cell: &Cell,
    code: Option<&str>,
    cache: &mut FormatCache,
    ctx: &FormatCtx,
) -> CellDisplay {
    let code = code.unwrap_or_else(|| model.styles.num_fmt_of(cell.style));
    let (text, color, fill) = match cache.get(code) {
        Ok(fmt) => {
            let d = sheet_format::format_value_display(&cell.value, fmt, ctx);
            match d.fill {
                Some(f) => {
                    let mut t = String::with_capacity(d.text.len());
                    for (i, ch) in d.text.chars().enumerate() {
                        t.push(if i == f.at { '\t' } else { ch });
                    }
                    (t, d.color, Some(f.ch))
                }
                None => (d.text, d.color, None),
            }
        }
        Err(_) => {
            let text = sheet_format::format_general_in(&cell.value, ctx.locale);
            (text, None, None)
        }
    };
    let style_align = model.styles.style(cell.style).align;
    CellDisplay {
        narrow: Narrow::of(&cell.value, code, &text, cache, ctx),
        text,
        align: resolve_align(style_align, &cell.value),
        general: style_align == Align::General,
        color,
        fill,
    }
}

/// Excel-default alignment (T0 ruling): an explicit non-`General` style
/// alignment wins; otherwise it is type-derived — numbers/dates right
/// (dates are numbers in T0, so any `Number` is right), text left,
/// bool/error centered, and a blank/`Empty` cell stays `General`
/// (nothing to align).
fn resolve_align(style_align: Align, value: &CellValue) -> Align {
    if style_align != Align::General {
        return style_align;
    }
    match value {
        CellValue::Number(_) => Align::Right,
        CellValue::Text(_) => Align::Left,
        CellValue::Bool(_) | CellValue::Error(_) => Align::Center,
        CellValue::Empty => Align::General,
    }
}

/// Collect the model merges that intersect the range, clipped to it and
/// re-based so `(row, col)` are offsets within the range (spec §8.2). A
/// merge that overlaps a range edge is clipped to the visible portion; its
/// span counts only the in-range rows/cols. Iteration order follows the
/// stored `merges` vector (deterministic).
fn lower_merges(
    ws: Option<&sheet_core::Worksheet>,
    sheet: SheetId,
    top: u32,
    left: u32,
    bottom: u32,
    right: u32,
) -> Vec<MergeSpan> {
    let Some(ws) = ws else { return Vec::new() };
    let mut out = Vec::new();
    for m in &ws.merges {
        let n = m.normalized();
        // Merges are sheet-local in the model; guard the sheet match
        // defensively (RangeRef carries a sheet on each endpoint).
        if n.start.sheet != sheet {
            continue;
        }
        let (mr0, mc0, mr1, mc1) = (n.start.row, n.start.col, n.end.row, n.end.col);
        // Intersect with the range box; a merge whose leading rows are hidden
        // anchors at its first VISIBLE row (none visible → not lowered).
        let mut ir0 = mr0.max(top);
        while ir0 <= mr1.min(bottom) && ws.row_hidden(ir0) {
            ir0 += 1;
        }
        let mut ic0 = mc0.max(left);
        while ic0 <= mc1.min(right) && ws.col_hidden(ic0) {
            ic0 += 1;
        }
        let ir1 = mr1.min(bottom);
        let ic1 = mc1.min(right);
        if ir0 > ir1 || ic0 > ic1 {
            continue; // no overlap
        }
        out.push(MergeSpan {
            row: ir0 - top,
            col: ic0 - left,
            row_span: ir1 - ir0 + 1,
            col_span: ic1 - ic0 + 1,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use sheet_core::{CellStyle, StyleId};

    /// Build a 1-sheet model with the given cells set at `(row, col)`.
    fn model_with(cells: &[(u32, u32, Cell)]) -> (SheetModel, SheetId) {
        let mut m = SheetModel::new();
        let s = m.add_sheet("Sheet1");
        let ws = m.sheet_mut(s).unwrap();
        for (r, c, cell) in cells {
            ws.set_cell(*r, *c, cell.clone());
        }
        (m, s)
    }

    fn num(n: f64) -> Cell {
        Cell {
            value: CellValue::Number(n),
            ..Default::default()
        }
    }

    fn text(s: &str) -> Cell {
        Cell {
            value: CellValue::from(s),
            ..Default::default()
        }
    }

    #[test]
    fn only_a_general_number_is_shortened() {
        let ctx = FormatCtx::new(Default::default(), Default::default());
        let mut cache = FormatCache::default();
        let mut of =
            |v: CellValue, code: &str, text: &str| Narrow::of(&v, code, text, &mut cache, &ctx);
        let number = |start, end| Narrow::Number { start, end };
        let n = CellValue::Number;
        assert_eq!(of(n(-1234.5), "General", "-1234.5"), number(1, 7));
        // Eleven digits are all it shows.
        assert_eq!(
            of(n(123456789.123), "General", "123456789.1"),
            number(0, 11)
        );
        let unit = "\"Q1 \"General\" kg\"";
        assert_eq!(of(n(0.1), unit, "Q1 0.1 kg"), number(3, 6));
        assert_eq!(of(n(0.5), "0.0", "0.5"), Narrow::Hashes);
        let text = CellValue::Text("1234.5".into());
        assert_eq!(of(text, "General", "1234.5"), Narrow::Text);
        assert_eq!(of(CellValue::Bool(true), "General", "TRUE"), Narrow::Hashes);
    }

    #[test]
    fn cols_rows_geometry_defaults() {
        let (m, s) = model_with(&[]);
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 1,
                c1: 1,
            },
            &ViewOptions::default(),
        );
        assert_eq!(lc.cols.len(), 2);
        assert_eq!(lc.rows.len(), 2);
        // A default column is 64 px wide.
        assert!((lc.cols[0].width_pt - 48.0).abs() < 1e-9);
        assert_eq!(lc.cols[1].index, 1);
        // Default row height 15 pt.
        assert!((lc.rows[0].height_pt - 15.0).abs() < 1e-9);
        // Every row carries a full-width cells vector (positional).
        assert_eq!(lc.rows[0].cells.len(), 2);
        assert_eq!(lc.rows[0].cells[0].col, 0);
        assert_eq!(lc.rows[0].cells[0].text, "");
        assert_eq!(lc.rows[0].cells[0].align, Align::General);
    }

    #[test]
    #[allow(non_snake_case)]
    fn hidden_columns_are_not_lowered__feat__sheet_lower_page() {
        let (mut m, s) = model_with(&[(0, 0, text("a")), (0, 1, text("b")), (0, 2, text("c"))]);
        let ws = m.sheet_mut(s).unwrap();
        ws.col_meta.push(sheet_core::ColMeta {
            min: 1,
            max: 1,
            hidden: true,
            ..Default::default()
        });
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 2,
            },
            &ViewOptions {
                include_grid_rules: true,
                ..ViewOptions::default()
            },
        );
        let idx: Vec<u32> = lc.cols.iter().map(|c| c.index).collect();
        assert_eq!(idx, vec![0, 2]);
        let cells: Vec<(u32, &str)> = lc.rows[0]
            .cells
            .iter()
            .map(|c| (c.col, c.text.as_str()))
            .collect();
        assert_eq!(cells, vec![(0, "a"), (2, "c")]);
        assert_eq!(lc.rules.v.len(), 3, "one rule per visible boundary");
    }

    #[test]
    fn explicit_col_width_and_row_height() {
        let (mut m, s) = model_with(&[]);
        let ws = m.sheet_mut(s).unwrap();
        ws.col_widths.insert(0, 10.0); // 10 ch -> 52.5 pt
        ws.row_heights.insert(0, 30.0); // already pt
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 0,
            },
            &ViewOptions::default(),
        );
        assert!((lc.cols[0].width_pt - 52.5).abs() < 1e-9);
        assert!((lc.rows[0].height_pt - 30.0).abs() < 1e-9);
    }

    #[test]
    fn normalizes_swapped_range() {
        let (m, s) = model_with(&[(0, 0, num(1.0))]);
        let forward = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 1,
                c1: 1,
            },
            &ViewOptions::default(),
        );
        let swapped = lower_range(
            &m,
            s,
            CellRange {
                r0: 1,
                c0: 1,
                r1: 0,
                c1: 0,
            },
            &ViewOptions::default(),
        );
        assert_eq!(forward, swapped);
    }

    #[test]
    fn align_type_derived() {
        let (m, s) = model_with(&[
            (0, 0, num(42.0)),
            (0, 1, text("hi")),
            (
                0,
                2,
                Cell {
                    value: CellValue::Bool(true),
                    ..Default::default()
                },
            ),
        ]);
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 2,
            },
            &ViewOptions::default(),
        );
        let cells = &lc.rows[0].cells;
        assert_eq!(cells[0].align, Align::Right); // number
        assert_eq!(cells[1].align, Align::Left); // text
        assert_eq!(cells[2].align, Align::Center); // bool
    }

    #[test]
    fn explicit_style_align_overrides_type() {
        let mut m = SheetModel::new();
        let s = m.add_sheet("Sheet1");
        let style = m.styles.intern_style(CellStyle {
            align: Align::Center,
            ..Default::default()
        });
        let ws = m.sheet_mut(s).unwrap();
        ws.set_cell(
            0,
            0,
            Cell {
                value: CellValue::Number(1.0),
                style,
                ..Default::default()
            },
        );
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 0,
            },
            &ViewOptions::default(),
        );
        // Number would default Right; the explicit Center style wins.
        assert_eq!(lc.rows[0].cells[0].align, Align::Center);
    }

    #[test]
    fn text_is_number_formatted() {
        let mut m = SheetModel::new();
        let s = m.add_sheet("Sheet1");
        let fmt = m.styles.intern_num_fmt("0.00");
        let style = m.styles.intern_style(CellStyle {
            num_fmt: fmt,
            ..Default::default()
        });
        let ws = m.sheet_mut(s).unwrap();
        ws.set_cell(
            0,
            0,
            Cell {
                value: CellValue::Number(3.5),
                style,
                ..Default::default()
            },
        );
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 0,
            },
            &ViewOptions::default(),
        );
        assert_eq!(lc.rows[0].cells[0].text, "3.50");
    }

    #[test]
    fn formula_cell_lowers_cached_value() {
        // A formula cell carries a cached value; lowering renders THAT,
        // never re-evaluating (spec: derived state).
        let mut m = SheetModel::new();
        let s = m.add_sheet("Sheet1");
        let fid = m.intern_formula(sheet_core::Formula {
            root: sheet_core::Expr::Lit(sheet_core::LitValue::Number(sheet_core::OrderedF64::new(
                999.0,
            ))),
        });
        let ws = m.sheet_mut(s).unwrap();
        ws.set_cell(
            0,
            0,
            Cell {
                value: CellValue::Number(7.0), // cached result != formula literal
                formula: Some(fid),
                style: StyleId(0),
            },
        );
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 0,
            },
            &ViewOptions::default(),
        );
        assert_eq!(lc.rows[0].cells[0].text, "7");
    }

    #[test]
    fn rules_at_every_boundary() {
        let (m, s) = model_with(&[]);
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 1,
                c1: 1,
            },
            &ViewOptions::default(),
        );
        // 2 rows -> 3 horizontal boundaries; 2 cols -> 3 vertical.
        assert_eq!(lc.rules.h.len(), 3);
        assert_eq!(lc.rules.v.len(), 3);
        // First h-rule at y=0, last at total height (2 * 15 = 30).
        assert_eq!(lc.rules.h[0].at, 0.0);
        assert!((lc.rules.h[2].at - 30.0).abs() < 1e-9);
        // h-rules span the full width (2 * 48 pt).
        let w = 2.0 * 48.0;
        assert!((lc.rules.h[0].to - w).abs() < 1e-9);
        // v-rules span the full height.
        assert!((lc.rules.v[0].to - 30.0).abs() < 1e-9);
        assert!((lc.rules.v[2].at - w).abs() < 1e-9);
    }

    #[test]
    fn rules_omitted_when_disabled() {
        let (m, s) = model_with(&[]);
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 1,
                c1: 1,
            },
            &ViewOptions {
                include_grid_rules: false,
                header_rows: 0,
            },
        );
        assert!(lc.rules.h.is_empty());
        assert!(lc.rules.v.is_empty());
    }

    #[test]
    fn merges_clipped_and_rebased() {
        use sheet_core::{CellRef, RangeRef};
        let mut m = SheetModel::new();
        let s = m.add_sheet("Sheet1");
        let ws = m.sheet_mut(s).unwrap();
        // A merge B2:D4 (rows 1..=3, cols 1..=3) in absolute model coords.
        let mk = |row, col| CellRef {
            sheet: s,
            row,
            col,
            row_abs: false,
            col_abs: false,
        };
        ws.merges.push(RangeRef {
            start: mk(1, 1),
            end: mk(3, 3),
        });
        // Lower range C3:E5 (rows 2..=4, cols 2..=4) — overlaps the merge in
        // rows 2..=3, cols 2..=3.
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 2,
                c0: 2,
                r1: 4,
                c1: 4,
            },
            &ViewOptions::default(),
        );
        assert_eq!(lc.merges.len(), 1);
        let ms = &lc.merges[0];
        // Clipped overlap is rows 2..=3, cols 2..=3 -> range-relative
        // (top=2,left=2): row 0, col 0, 2x2.
        assert_eq!(ms.row, 0);
        assert_eq!(ms.col, 0);
        assert_eq!(ms.row_span, 2);
        assert_eq!(ms.col_span, 2);
    }

    #[test]
    fn merge_outside_range_dropped() {
        use sheet_core::{CellRef, RangeRef};
        let mut m = SheetModel::new();
        let s = m.add_sheet("Sheet1");
        let ws = m.sheet_mut(s).unwrap();
        let mk = |row, col| CellRef {
            sheet: s,
            row,
            col,
            row_abs: false,
            col_abs: false,
        };
        // Merge far away (rows 10..=11).
        ws.merges.push(RangeRef {
            start: mk(10, 10),
            end: mk(11, 11),
        });
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 2,
                c1: 2,
            },
            &ViewOptions::default(),
        );
        assert!(lc.merges.is_empty());
    }

    #[test]
    fn unknown_sheet_lowers_empty_shape() {
        let (m, _s) = model_with(&[]);
        // Sheet id 99 does not exist.
        let lc = lower_range(
            &m,
            99,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 1,
                c1: 1,
            },
            &ViewOptions::default(),
        );
        // Geometry still derives from the range; no cells/merges crash.
        assert_eq!(lc.cols.len(), 2);
        assert_eq!(lc.rows.len(), 2);
        assert_eq!(lc.rows[0].cells.len(), 2);
        assert!(lc.merges.is_empty());
    }

    #[test]
    #[allow(non_snake_case)]
    fn format_colour_and_fill_reach_the_lowered_cell__feat__sheet_format_engine() {
        let mut m = SheetModel::new();
        let s = m.add_sheet("S");
        let red_blue = m.styles.intern_num_fmt("[Red]0;[Blue]-0");
        let red_blue = m.styles.intern_style(CellStyle {
            num_fmt: red_blue,
            ..Default::default()
        });
        let acct = m.styles.intern_num_fmt("$* #,##0");
        let acct = m.styles.intern_style(CellStyle {
            num_fmt: acct,
            ..Default::default()
        });
        let ws = m.sheet_mut(s).unwrap();
        for (c, n, style) in [(0, 5.0, red_blue), (1, -5.0, red_blue), (2, 1234.0, acct)] {
            ws.set_cell(
                0,
                c,
                Cell {
                    value: CellValue::Number(n),
                    style,
                    ..Default::default()
                },
            );
        }
        let lc = lower_range_styled(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 2,
            },
            &ViewOptions::default(),
            &NoStyles,
        );
        let cells = &lc.rows[0].cells;
        let rgb = |k: u32| lc.styles[k as usize].text_rgb.clone();
        assert_eq!(cells[0].text, "5");
        assert_eq!(rgb(cells[0].style_key).as_deref(), Some("#FF0000"));
        assert_eq!(cells[1].text, "-5");
        assert_eq!(rgb(cells[1].style_key).as_deref(), Some("#0000FF"));
        // The accounting fill: a TAB where the fill stands, the character
        // carried beside it.
        assert_eq!(cells[2].text, "$\t1,234");
        assert_eq!(cells[2].fill.as_deref(), Some(" "));
        assert_eq!(cells[2].style_key, 0);
    }

    #[test]
    fn align_serializes_lowercase() {
        let cell = LoweredCell {
            col: 0,
            text: "x".into(),
            align: Align::Right,
            style_key: 0,
            fill: None,
            runs: None,
        };
        let json = serde_json::to_string(&cell).unwrap();
        // camelCase keys + lowercase align variant + the additive styleKey.
        assert_eq!(json, r#"{"col":0,"text":"x","align":"right","styleKey":0}"#);
    }

    #[test]
    fn sheet_lower_ir_styles_table() {
        // IR v2 (M1 style-map track): the content carries a styles table and
        // every cell carries a style_key. T0 emits the single default entry
        // (key 0) and style_key 0 everywhere.
        let (m, s) = model_with(&[(0, 0, num(1.0))]);
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 0,
            },
            &ViewOptions::default(),
        );
        assert_eq!(lc.styles, vec![LoweredStyle::default_key0()]);
        assert_eq!(lc.styles[0].key, 0);
        assert_eq!(lc.rows[0].cells[0].style_key, 0);
        // The wire shape carries camelCase `styleKey` and a `styles` array.
        let json = serde_json::to_string(&lc).unwrap();
        assert!(json.contains("\"styleKey\":0"));
        assert!(json.contains("\"styles\":["));
        assert!(!json.contains("style_key"));
        assert!(!json.contains("font_size_pt"));
    }

    #[test]
    fn camelcase_keys() {
        let (m, s) = model_with(&[(0, 0, num(1.0))]);
        let lc = lower_range(
            &m,
            s,
            CellRange {
                r0: 0,
                c0: 0,
                r1: 0,
                c1: 0,
            },
            &ViewOptions::default(),
        );
        let json = serde_json::to_string(&lc).unwrap();
        assert!(json.contains("\"widthPt\""));
        assert!(json.contains("\"heightPt\""));
        // No snake_case leaks.
        assert!(!json.contains("width_pt"));
        assert!(!json.contains("height_pt"));
    }

    #[test]
    fn deterministic_two_runs() {
        let (m, s) = model_with(&[(0, 0, num(1.0)), (1, 1, text("z")), (0, 1, num(2.5))]);
        let range = CellRange {
            r0: 0,
            c0: 0,
            r1: 1,
            c1: 1,
        };
        let a = lower_range(&m, s, range, &ViewOptions::default());
        let b = lower_range(&m, s, range, &ViewOptions::default());
        assert_eq!(a, b);
        assert_eq!(
            serde_json::to_string(&a).unwrap(),
            serde_json::to_string(&b).unwrap()
        );
    }
}
