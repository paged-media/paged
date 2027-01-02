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

//! # sheet-grid — the sheets-mode vector grid scene (spec §8.1, T1)
//!
//! Pure `&SheetModel -> GridScene`: a windowed, virtualized view of one
//! worksheet for the live grid a sheet frame shows while it is entered
//! (ADR 510). Where `sheet-lower` compiles a FIXED range into page content,
//! `sheet-grid` produces the view from a top-left cell bounded by a box —
//! only the cells visible in that window are materialized, so a 1M-row
//! sheet costs O(visible cells), never O(sheet).
//!
//! ## One window, one style path
//!
//! - **Which tracks** — [`frame_window`] is the single answer: the frozen
//!   tracks first, then the scrolled body from the top-left cell, hidden and
//!   filtered rows skipped, whole tracks only. The scene's viewport lists
//!   those tracks (`row_indices` / `col_indices`) with their cumulative
//!   offsets; `first_row` / `first_col` name the first BODY track.
//! - **How a cell looks** — every populated cell goes through
//!   [`sheet_lower::CellStyler`], the same per-cell resolver the page
//!   lowering uses (base visual style + conditional formatting folded on
//!   top), and its text through [`sheet_lower::lower_cell_display`]. A cell's
//!   `style_key` and style equal what the page lowering gives the same cell
//!   when it lowers the same window.
//! - **Merges** — merged areas intersecting the window become
//!   [`GridMerge`] rectangles (split at the frozen band), carrying the
//!   anchor cell's text and style; gridlines inside a merge are omitted and
//!   the covered cells are not emitted as cells.
//! - **Text overflow** — a left- or right-aligned text cell that does not
//!   wrap names how far it may spill into empty neighbours
//!   ([`GridCell::overflow_to`]), as Excel draws it.
//!
//! ## IR reuse (documented spec §4 deviation)
//!
//! The scene's `styles`/`gridlines` reuse `sheet_lower::LoweredStyle` and
//! `sheet_lower::RuleSet` so the grid and the page lowering share ONE
//! style/rule wire shape (see the crate's Cargo.toml note). `sheet-lower`
//! is pure IR, so this does not cross the §4 SDK-isolation rule.

mod look;
mod tracks;
mod view;

pub use look::{DocumentLook, StyleLook};
pub use tracks::{SheetTracks, Tracks};
pub use view::{
    object_at, object_box, page_scene, row_heading_width_pt, view_scene, Area, CellAt,
    FilterButton, Guide, GuideAxis, Marks, ObjectAt, ObjectKind, ObjectMark, Reference,
    SheetObject, SheetObjects, SheetRect, SheetView, Strip, Strips, ViewWindow,
};

use sheet_core::{Align, CellValue, SheetId, SheetModel};
use sheet_format::{FormatCache, FormatCtx};
use sheet_lower::condfmt::SheetCondFmt;
use sheet_lower::{
    CellStyler, LoweredRun, LoweredStyle, Narrow, NoStyles, Rule, RuleSet, VisualStyleSource,
};

// Re-use the page-lowering geometry rulings so a column is the same width on
// both surfaces (spec §8.2 — character-unit columns, point rows).
use sheet_lower::{DATABAR_INSET_PT, DEFAULT_ROW_PT};

// ---- The grid scene IR (wire shape; serde camelCase). ----

/// The complete vector scene for one grid viewport (spec §8.1). Pure data
/// the grid surface draws: the windowed viewport geometry, the visible
/// populated cells, the style table, the gridlines, the merged areas, and
/// the (optional) selection rectangle.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GridScene {
    pub viewport: GridViewport,
    /// The visible populated cells, in display order (row-major). A cell
    /// inside a merged area is not listed; the [`GridMerge`] carries it.
    pub cells: Vec<GridCell>,
    /// The style table `GridCell::style_key` indexes (key 0 = default).
    pub styles: Vec<LoweredStyle>,
    /// Gridlines at the visible track boundaries, broken where a merged area
    /// spans the boundary.
    pub gridlines: RuleSet,
    pub selection: Option<GridSelection>,
    /// The frozen row/column split rendered in this viewport (spec §8.1).
    /// The frozen tracks are pinned at the top/left of the viewport (they
    /// lead `row_indices` / `col_indices`); this names the requested split
    /// and the split-line offsets. `None` when no pane is frozen.
    pub freeze: Option<GridFreeze>,
    /// Cell-comment indicators for the VISIBLE cells that carry a comment
    /// (preserve-first; spec §10.2). The renderer draws a small corner marker
    /// (the classic Excel comment triangle); the comment text rides in the
    /// panel / hover, not the scene. Empty unless the caller supplies the
    /// sheet's commented cells.
    pub comments: Vec<GridCommentMarker>,
    /// Conditional-formatting DATA BARS for the VISIBLE numeric cells covered by
    /// a `dataBar` cf rule (spec §8.2/§10.4 — the same drawn-rect geometry the
    /// page lowering emits). Each is one proportional rect in viewport-local
    /// pt. Empty unless the caller supplies the sheet's conditional formats.
    pub databars: Vec<GridDataBar>,
    /// The merged areas intersecting the window, one rect per pane they
    /// show in (a merge crossing the frozen split yields one per side).
    pub merges: Vec<GridMerge>,
    /// Conditional-format icons of the visible cells (W2.4), as the page
    /// lowering places them (viewport-local pt). Omitted when empty.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub icons: Vec<sheet_lower::IconRect>,
    /// The sparklines of the VISIBLE cells (`x14:sparklineGroups`, sheet
    /// ADR 519): each cell's viewport-local box and the sparkline's
    /// primitives in that box's own pt space. Empty unless the caller
    /// supplies them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sparklines: Vec<GridSparkline>,
    /// The hyperlinks over visible cells (W2.3): one clickable rect per
    /// visible cell box of a linked range (viewport-local pt). Empty unless
    /// the caller supplies them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<GridLink>,
    /// The pictures that show in the viewport (W2.3): drawing pictures at
    /// their anchor, images in cells fitted into the cell. Empty unless the
    /// caller supplies them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pictures: Vec<GridPicture>,
    /// Text that reaches in from cells scrolled out on the left, when the
    /// scene lists the tracks its box cuts ([`SceneSpec::cut`]).
    #[serde(skip)]
    pub spilled: Vec<GridSpill>,
}

/// One clickable hyperlink rect in a grid viewport (viewport-local pt).
#[derive(serde::Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GridLink {
    pub row: u32,
    pub col: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// The external target, when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// The place in the workbook, when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tooltip: Option<String>,
}

/// One picture drawn in a grid viewport: its media part (the bytes come
/// from the session by that name) and its box (viewport-local pt). An image
/// in a cell is fitted into the box keeping its aspect ratio.
#[derive(serde::Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GridPicture {
    pub id: String,
    pub media: String,
    pub content_type: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub in_cell: bool,
    /// The part of the image its crop leaves (`[x, y, w, h]`, the image's
    /// own pixels; `dml_native::crop`); absent: all of it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub src: Option<[f64; 4]>,
    /// The picture's corrections, the engine's filter stack (engine ADR
    /// 1037): the grid draws the picture through them as the page does.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub adjustments: Vec<sheet_chart::native::RasterOp>,
}

/// One sparkline drawn in a grid viewport: its cell, the cell's box in
/// viewport-local pt, and the chart primitives (sheet-chart's IR) placed in
/// the box (origin its top-left).
#[derive(serde::Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GridSparkline {
    pub row: u32,
    pub col: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub prims: Vec<sheet_chart::Primitive>,
}

impl GridViewport {
    /// The viewport-local box `(x, y, w, h)` of a displayed cell.
    pub fn cell_box(&self, row: u32, col: u32) -> Option<(f64, f64, f64, f64)> {
        let ri = self.row_indices.iter().position(|r| *r == row)?;
        let ci = self.col_indices.iter().position(|c| *c == col)?;
        let (x0, x1) = (*self.x_offsets.get(ci)?, *self.x_offsets.get(ci + 1)?);
        let (y0, y1) = (*self.y_offsets.get(ri)?, *self.y_offsets.get(ri + 1)?);
        Some((x0, y0, x1 - x0, y1 - y0))
    }
}

/// One conditional-formatting DATA BAR drawn in a grid viewport: the page
/// lowering's own [`sheet_lower::DataBarRect`] (built by the same
/// `bar_rect`), with the absolute `(row, col)` and a viewport-local rect.
pub type GridDataBar = sheet_lower::DataBarRect;

/// One cell-comment indicator on a grid cell (preserve-first display). Its
/// absolute `(row, col)` plus the viewport-local content-space top-right corner
/// of the cell (`x`, `y`) where the renderer draws the marker triangle.
#[derive(serde::Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct GridCommentMarker {
    pub row: u32,
    pub col: u32,
    /// The cell's top-right corner, viewport-local pt (the marker anchor).
    pub x: f64,
    pub y: f64,
}

/// The frozen-pane split shown in a grid viewport (spec §8.1). `rows`/`cols`
/// are the number of leading SHEET rows/columns held fixed (as requested);
/// `frozen_width_pt` / `frozen_height_pt` are the split-line offsets — the pt
/// extent of the frozen tracks actually shown (hidden frozen rows take no
/// room), equal to `x_offsets[frozen_cols]` / `y_offsets[frozen_rows]`.
#[derive(serde::Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct GridFreeze {
    /// Leading sheet rows held fixed at the top.
    pub rows: u32,
    /// Leading sheet columns held fixed at the left.
    pub cols: u32,
    /// pt offset of the vertical split line (the frozen column band's width).
    pub frozen_width_pt: f64,
    /// pt offset of the horizontal split line (the frozen row band's height).
    pub frozen_height_pt: f64,
}

/// The windowed viewport: the displayed tracks and their cumulative pt
/// offsets. `row_indices` / `col_indices` are the SHEET indices shown, in
/// display order — the frozen tracks first (`frozen_rows` / `frozen_cols` of
/// them), then the scrolled body; hidden rows are skipped. `rows` / `cols`
/// are their counts. `x_offsets` / `y_offsets` carry `cols + 1` / `rows + 1`
/// entries — the leading edge of every displayed track PLUS a trailing edge;
/// offsets are viewport-local (the first displayed track starts at 0).
/// `first_row` / `first_col` are the first BODY track (the first entry after
/// the frozen band); without a frozen band and hidden rows the tracks are
/// `first_row..first_row + rows`, as before the index arrays existed.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GridViewport {
    pub first_row: u32,
    pub first_col: u32,
    pub rows: u32,
    pub cols: u32,
    /// Cumulative pt boundaries along x (len == `cols + 1`, incl. trailing).
    pub x_offsets: Vec<f64>,
    /// Cumulative pt boundaries along y (len == `rows + 1`, incl. trailing).
    pub y_offsets: Vec<f64>,
    /// Sheet row of each displayed row track (len == `rows`), increasing.
    pub row_indices: Vec<u32>,
    /// Sheet column of each displayed column track (len == `cols`), increasing.
    pub col_indices: Vec<u32>,
    /// How many leading entries of `row_indices` / `col_indices` are frozen.
    pub frozen_rows: u32,
    pub frozen_cols: u32,
    /// The next track past the last whole one, when part of it is inside the
    /// box (the live grid may draw it greyed past the print edge). Not part
    /// of `row_indices` / `col_indices`; no cells are materialized for it.
    pub partial_row: Option<u32>,
    pub partial_col: Option<u32>,
}

/// One materialized visible cell: its absolute `(row, col)`, the FORMATTED
/// text (the number-format render IS the text, spec §8.3), the resolved
/// alignment, and its style key. Only POPULATED cells inside the viewport
/// are emitted — a cell with text or with a non-default style (a styled
/// empty cell still paints its fill and borders); blanks are drawn from the
/// viewport geometry.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GridCell {
    pub row: u32,
    pub col: u32,
    pub text: String,
    /// Lowercase serde like the page lowering (`"general"`/`"left"`/… ).
    #[serde(serialize_with = "serialize_align")]
    pub align: Align,
    pub style_key: u32,
    /// The text wraps inside the cell (from the style; omitted when false).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub wrap: bool,
    /// Vertical alignment (`"top"` / `"center"` / `"bottom"`, from the
    /// style); omitted for the default (bottom).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub v_align: Option<String>,
    /// For a left- or right-aligned, non-wrapping TEXT cell: the farthest
    /// sheet column its text may spill into — the run of empty neighbours to
    /// the right (left-aligned) or left (right-aligned), stopped by the next
    /// cell with text, a merged area, the frozen split or the window edge.
    /// The painter clips the text there (it measures; the engine does not).
    /// Omitted when the immediate neighbour is occupied.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overflow_to: Option<u32>,
    /// The number format's repeat-fill character; `text` then holds a TAB
    /// where it stands (see `sheet_lower::LoweredCell::fill`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    /// A rich-text cell's runs (see `sheet_lower::LoweredCell::runs`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runs: Option<Vec<LoweredRun>>,
    /// What shows when the cell is too narrow, for the view that measures.
    #[serde(skip)]
    pub narrow: Narrow,
    /// The style names no alignment, so turned text has its own.
    #[serde(skip)]
    pub general: bool,
}

/// A cell scrolled out of the window on the left whose text reaches into it.
#[derive(Debug, PartialEq)]
pub struct GridSpill {
    /// Its `overflow_to` is the last column the text may show in.
    pub cell: GridCell,
    /// Where the cell's sides are, in points from the sheet's left edge.
    pub left: f64,
    pub right: f64,
}

/// One merged area as shown in a viewport pane. `row` / `col` /
/// `row_span` / `col_span` are the whole merged area in sheet coordinates
/// (its anchor is the top-left cell); `x` / `y` / `w` / `h` are the visible
/// part in this pane (viewport-local pt). The anchor cell's formatted text,
/// alignment and style ride on every rect of the merge, so the painter
/// draws the text inside the visible part.
#[derive(serde::Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GridMerge {
    pub row: u32,
    pub col: u32,
    pub row_span: u32,
    pub col_span: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub text: String,
    #[serde(serialize_with = "serialize_align")]
    pub align: Align,
    pub style_key: u32,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub wrap: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub v_align: Option<String>,
    /// The anchor's repeat-fill character (see [`GridCell::fill`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    /// The anchor's rich-text runs (see [`GridCell::runs`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runs: Option<Vec<LoweredRun>>,
    #[serde(skip)]
    pub narrow: Narrow,
    #[serde(skip)]
    pub general: bool,
    /// The whole area, shown or not: left, top, right and bottom in points
    /// from the sheet's corner.
    #[serde(skip)]
    pub on_sheet: [f64; 4],
}

/// A selection rectangle, anchored at `(anchor_row, anchor_col)` and
/// spanning `rows`×`cols` SHEET tracks. The session folds it in.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GridSelection {
    pub anchor_row: u32,
    pub anchor_col: u32,
    pub rows: u32,
    pub cols: u32,
}

/// Per-scene options. `include_gridlines` toggles the [`RuleSet`] at every
/// visible track boundary (like the page lowering's grid rules); `freeze_rows`
/// / `freeze_cols` are the frozen-pane split (spec §8.1) to render — the number
/// of leading SHEET rows/columns held fixed (0 = none).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct GridOptions {
    pub include_gridlines: bool,
    /// Leading frozen rows (spec §8.1); 0 = no frozen row band.
    pub freeze_rows: u32,
    /// Leading frozen columns (spec §8.1); 0 = no frozen column band.
    pub freeze_cols: u32,
}

impl Default for GridOptions {
    fn default() -> Self {
        GridOptions {
            include_gridlines: true,
            freeze_rows: 0,
            freeze_cols: 0,
        }
    }
}

// ---- The frame window: which tracks a sheet frame shows (ADR 510). ----

/// What a sheet frame asks for: the top-left cell it was left at, the box
/// the cells must fit (pt), and the frozen split. The SAME spec is asked by
/// the live grid (with the heading strips taken off the box) and by the page
/// lowering (the whole content box), so the two surfaces can never disagree
/// about which rows and columns are shown or how wide they are.
#[derive(serde::Deserialize, Copy, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FrameWindowSpec {
    /// The first scrolled (non-frozen) row and column shown.
    pub top_row: u32,
    pub left_col: u32,
    /// The box the cells must fit, pt.
    pub width_pt: f64,
    pub height_pt: f64,
    /// Leading sheet rows / columns held fixed above / left of the body.
    #[serde(default)]
    pub freeze_rows: u32,
    #[serde(default)]
    pub freeze_cols: u32,
}

/// The tracks a frame shows, in display order: the frozen tracks first, then
/// the scrolled body from the top-left cell. Hidden and filtered rows are
/// skipped. Only WHOLE tracks are listed (a native page table cannot clip a
/// column); the first track that does not fit whole is reported separately
/// as `partial_*`, so the live grid can draw it greyed past the print edge.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FrameWindow {
    /// Sheet row indices shown, top to bottom (frozen rows first).
    pub rows: Vec<u32>,
    /// Sheet column indices shown, left to right (frozen columns first).
    pub cols: Vec<u32>,
    /// pt height of each entry in `rows`.
    pub row_heights_pt: Vec<f64>,
    /// pt width of each entry in `cols`.
    pub col_widths_pt: Vec<f64>,
    /// How many leading entries of `rows` / `cols` are frozen tracks.
    pub frozen_rows: u32,
    pub frozen_cols: u32,
    /// Sum of `col_widths_pt` / `row_heights_pt`: the area the whole tracks
    /// cover (the print edge).
    pub width_pt: f64,
    pub height_pt: f64,
    /// The next track after the last whole one, if any of it is visible.
    pub partial_row: Option<u32>,
    pub partial_col: Option<u32>,
}

/// Compute the tracks a frame shows for `spec` (ADR 510). Pure and O(visible
/// tracks + skipped hidden rows). At least one body row and column are always
/// shown, even when the first one is wider or taller than the box, so a
/// frame never renders empty. The listed rows and columns are strictly
/// increasing (the body starts after the frozen band). Hidden columns are
/// skipped like hidden rows.
pub fn frame_window(model: &SheetModel, sheet: SheetId, spec: &FrameWindowSpec) -> FrameWindow {
    window_of(&SheetTracks::of(model, sheet), spec, false)
}

/// [`frame_window`] over a sheet whose tracks are known. With `cut` the
/// tracks the box cuts are listed too, as a surface that clips them shows.
pub fn window_of(tracks: &SheetTracks, spec: &FrameWindowSpec, cut: bool) -> FrameWindow {
    let rows = axis(
        &tracks.rows,
        spec.freeze_rows,
        spec.top_row,
        spec.height_pt,
        cut,
    );
    let cols = axis(
        &tracks.cols,
        spec.freeze_cols,
        spec.left_col,
        spec.width_pt,
        cut,
    );
    FrameWindow {
        rows: rows.shown,
        cols: cols.shown,
        row_heights_pt: rows.sizes,
        col_widths_pt: cols.sizes,
        frozen_rows: rows.frozen,
        frozen_cols: cols.frozen,
        width_pt: cols.total,
        height_pt: rows.total,
        partial_row: rows.partial,
        partial_col: cols.partial,
    }
}

/// The tracks a window shows on one axis.
struct Axis {
    shown: Vec<u32>,
    sizes: Vec<f64>,
    frozen: u32,
    total: f64,
    partial: Option<u32>,
}

/// The frozen tracks, then the body from `first`, as far as `room` reaches.
fn axis(tracks: &Tracks, freeze: u32, first: u32, room: f64, cut: bool) -> Axis {
    let mut out = Axis {
        shown: Vec::new(),
        sizes: Vec::new(),
        frozen: 0,
        total: 0.0,
        partial: None,
    };
    let add = |out: &mut Axis, i: u32| {
        let size = tracks.size(i);
        out.shown.push(i);
        out.sizes.push(size);
        out.total += size;
    };
    let mut at = tracks.shown_from(0);
    while let Some(i) = at.filter(|i| *i < freeze) {
        add(&mut out, i);
        at = tracks.shown_from(i + 1);
    }
    out.frozen = out.shown.len() as u32;
    at = tracks.shown_from(first.max(freeze));
    while let Some(i) = at {
        let body = out.shown.len() as u32 > out.frozen;
        let fits = match cut {
            true => out.total < room,
            false => out.total + tracks.size(i) <= room,
        };
        if body && !fits {
            out.partial = (out.total < room).then_some(i);
            break;
        }
        add(&mut out, i);
        at = tracks.shown_from(i + 1);
    }
    out
}

/// serde hook: render `Align` as the agreed lowercase variant name (the
/// same wire token the page lowering uses).
fn serialize_align<S>(align: &Align, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    s.serialize_str(align_str(*align))
}

fn align_str(align: Align) -> &'static str {
    match align {
        Align::General => "general",
        Align::Left => "left",
        Align::Center => "center",
        Align::Right => "right",
    }
}

/// Generate the [`GridScene`] for a worksheet viewport (spec §8.1), unstyled
/// (every cell resolves to the default style).
///
/// The window is [`frame_window`] for the scroll origin `(first_row,
/// first_col)`, the box `(max_width_pt, max_height_pt)` and the frozen split
/// in `opts`. Only POPULATED cells inside the window are materialized — so
/// the scene cost is O(visible cells), not O(sheet). An unknown `sheet`
/// yields an empty-but-shaped scene (geometry from the defaults, no cells).
pub fn grid_scene(
    model: &SheetModel,
    sheet: SheetId,
    first_row: u32,
    first_col: u32,
    max_width_pt: f64,
    max_height_pt: f64,
    opts: &GridOptions,
) -> GridScene {
    grid_scene_with_comments(
        model,
        sheet,
        first_row,
        first_col,
        max_width_pt,
        max_height_pt,
        opts,
        &[],
    )
}

/// As [`grid_scene`], plus the sheet's commented cells (`comment_cells`,
/// absolute `(row, col)`): the scene emits a [`GridCommentMarker`] for each
/// commented cell visible in the window (preserve-first display; spec
/// §10.2). An empty `comment_cells` reproduces [`grid_scene`] exactly.
#[allow(clippy::too_many_arguments)]
pub fn grid_scene_with_comments(
    model: &SheetModel,
    sheet: SheetId,
    first_row: u32,
    first_col: u32,
    max_width_pt: f64,
    max_height_pt: f64,
    opts: &GridOptions,
    comment_cells: &[(u32, u32)],
) -> GridScene {
    grid_scene_with_cf(
        model,
        sheet,
        first_row,
        first_col,
        max_width_pt,
        max_height_pt,
        opts,
        comment_cells,
        &SheetCondFmt::default(),
    )
}

/// As [`grid_scene_with_comments`], plus the sheet's conditional-format model
/// (`cf`): cf dxf rules and colour scales fold into the cell styles and data
/// bars become [`GridDataBar`] rects — the same per-cell path the page
/// lowering takes. Base styles stay default (no visual-style source); the
/// session calls [`grid_scene_styled`] with the workbook's styles.
#[allow(clippy::too_many_arguments)]
pub fn grid_scene_with_cf(
    model: &SheetModel,
    sheet: SheetId,
    first_row: u32,
    first_col: u32,
    max_width_pt: f64,
    max_height_pt: f64,
    opts: &GridOptions,
    comment_cells: &[(u32, u32)],
    cf: &SheetCondFmt,
) -> GridScene {
    let spec = FrameWindowSpec {
        top_row: first_row,
        left_col: first_col,
        width_pt: max_width_pt,
        height_pt: max_height_pt,
        freeze_rows: opts.freeze_rows,
        freeze_cols: opts.freeze_cols,
    };
    grid_scene_styled(
        model,
        sheet,
        &spec,
        opts.include_gridlines,
        comment_cells,
        cf,
        &NoStyles,
    )
}

/// A merged area's visible part in one pane, in display-track indices
/// (`dr0..dr1` × `dc0..dc1`, exclusive ends) — the working form of a
/// [`GridMerge`].
#[derive(Clone, Copy, Debug)]
struct Fragment {
    /// Index into the worksheet's `merges`.
    merge: usize,
    /// The merged area in sheet coordinates.
    area: (u32, u32, u32, u32),
    dr0: usize,
    dr1: usize,
    dc0: usize,
    dc1: usize,
}

/// The display indices `lo..hi` (inside the pane `seg`) whose sheet track
/// lies in `[t0, t1]`. `tracks` is strictly increasing.
fn band(tracks: &[u32], seg: (usize, usize), t0: u32, t1: u32) -> (usize, usize) {
    let s = &tracks[seg.0..seg.1];
    let lo = s.partition_point(|&t| t < t0);
    let hi = s.partition_point(|&t| t <= t1);
    (seg.0 + lo, seg.0 + hi.max(lo))
}

/// The panes of one axis: the frozen tracks and the body (empty ones dropped).
fn panes(frozen: usize, total: usize) -> Vec<(usize, usize)> {
    [(0, frozen), (frozen, total)]
        .into_iter()
        .filter(|(a, b)| a < b)
        .collect()
}

/// Generate the [`GridScene`] for the window `spec` asks for (ADR 510), with
/// the workbook's visual styles (`visual`) and conditional formats (`cf`)
/// resolved through the page lowering's own per-cell path
/// ([`sheet_lower::CellStyler`]).
///
/// Cells are walked in display order (frozen rows first, then the body;
/// within a row, frozen columns first), so for a window with no frozen band
/// a cell's `style_key` and the styles table equal the page lowering's for
/// the range the window covers. Styles of merge anchors outside the window
/// are resolved after the walk, so they only ever append to the table.
///
/// Work is O(displayed rows · log n + visible populated cells + merges).
pub fn grid_scene_styled(
    model: &SheetModel,
    sheet: SheetId,
    spec: &FrameWindowSpec,
    include_gridlines: bool,
    comment_cells: &[(u32, u32)],
    cf: &SheetCondFmt,
    visual: &impl VisualStyleSource,
) -> GridScene {
    grid_scene_cf(
        model,
        sheet,
        spec,
        include_gridlines,
        comment_cells,
        cf,
        visual,
        None,
    )
}

/// [`grid_scene_styled`] with conditional formatting evaluated through `src` (W2.4,
/// the session's `sheet_calc::cf` evaluator) instead of the static rules.
pub fn grid_scene_cf(
    model: &SheetModel,
    sheet: SheetId,
    spec: &FrameWindowSpec,
    include_gridlines: bool,
    comment_cells: &[(u32, u32)],
    cf: &SheetCondFmt,
    visual: &impl VisualStyleSource,
    src: Option<&dyn sheet_lower::cfdraw::CellCfSource>,
) -> GridScene {
    let ask = SceneSpec {
        window: *spec,
        scroll: (0.0, 0.0),
        cut: false,
        cells: true,
        gridlines: include_gridlines,
    };
    let tracks = SheetTracks::of(model, sheet);
    grid_scene_in(model, sheet, &tracks, &ask, comment_cells, cf, visual, src)
}

/// What [`grid_scene_in`] is asked for.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct SceneSpec {
    pub window: FrameWindowSpec,
    /// How far the body is scrolled into its first column and row. The
    /// scene's offsets and boxes are those of what shows: the first body
    /// track is cut by this and what follows it moves.
    pub scroll: (f64, f64),
    /// List the tracks the box cuts too, not only whole ones.
    pub cut: bool,
    /// Materialize the cells. Without them the scene holds the window, the
    /// boxes of the merged areas and the frozen split: what a pointer needs.
    pub cells: bool,
    pub gridlines: bool,
}

/// How many cells back a row is searched for text that reaches into the
/// window, and how far away that text may start.
const SPILL_CELLS: usize = 64;
const SPILL_PT: f64 = 3000.0;

/// What a merged area shows: its first cell, lowered.
#[derive(Clone, Default)]
struct Anchor {
    text: String,
    align: Align,
    key: u32,
    fill: Option<String>,
    narrow: Narrow,
    general: bool,
    runs: Option<Vec<LoweredRun>>,
}

/// [`grid_scene_cf`] over a sheet whose tracks are known.
#[allow(clippy::too_many_arguments)]
pub fn grid_scene_in(
    model: &SheetModel,
    sheet: SheetId,
    tracks: &SheetTracks,
    ask: &SceneSpec,
    comment_cells: &[(u32, u32)],
    cf: &SheetCondFmt,
    visual: &impl VisualStyleSource,
    src: Option<&dyn sheet_lower::cfdraw::CellCfSource>,
) -> GridScene {
    let spec = &ask.window;
    let include_gridlines = ask.gridlines;
    let ws = model.sheet(sheet);
    let win = window_of(
        tracks,
        &FrameWindowSpec {
            width_pt: spec.width_pt + ask.scroll.0,
            height_pt: spec.height_pt + ask.scroll.1,
            ..*spec
        },
        ask.cut,
    );
    let n_rows = win.rows.len();
    let n_cols = win.cols.len();
    let fr = win.frozen_rows as usize;
    let fc = win.frozen_cols as usize;

    let x_offsets = offsets(&win.col_widths_pt, fc, ask.scroll.0);
    let y_offsets = offsets(&win.row_heights_pt, fr, ask.scroll.1);
    let total_width = x_offsets[n_cols];
    let total_height = y_offsets[n_rows];
    let row_panes = panes(fr, n_rows);
    let col_panes = panes(fc, n_cols);
    let row_pos = |r: u32| win.rows.binary_search(&r).ok();
    let col_pos = |c: u32| win.cols.binary_search(&c).ok();

    // ---- Merged areas intersecting the window, one fragment per pane. ----
    let mut frags: Vec<Fragment> = Vec::new();
    if let (Some(ws), Some(&row_lo), Some(&row_hi), Some(&col_lo), Some(&col_hi)) = (
        ws,
        win.rows.first(),
        win.rows.last(),
        win.cols.first(),
        win.cols.last(),
    ) {
        for (mi, m) in ws.merges.iter().enumerate() {
            let n = m.normalized();
            if n.start.sheet != sheet {
                continue;
            }
            let area = (n.start.row, n.start.col, n.end.row, n.end.col);
            if area.2 < row_lo || area.0 > row_hi || area.3 < col_lo || area.1 > col_hi {
                continue;
            }
            for &rp in &row_panes {
                let (dr0, dr1) = band(&win.rows, rp, area.0, area.2);
                if dr0 >= dr1 {
                    continue;
                }
                for &cp in &col_panes {
                    let (dc0, dc1) = band(&win.cols, cp, area.1, area.3);
                    if dc0 >= dc1 {
                        continue;
                    }
                    frags.push(Fragment {
                        merge: mi,
                        area,
                        dr0,
                        dr1,
                        dc0,
                        dc1,
                    });
                }
            }
        }
    }
    // Per display row, the fragments covering it (cells under a merge are
    // carried by the merge, not emitted as cells).
    let mut frags_by_row: Vec<Vec<usize>> = vec![Vec::new(); n_rows];
    for (fi, f) in frags.iter().enumerate() {
        for row in &mut frags_by_row[f.dr0..f.dr1] {
            row.push(fi);
        }
    }

    // ---- Materialize ONLY visible populated cells (virtualization). ----
    let ctx = FormatCtx::new(model.calc.date_system, model.calc.locale);
    let mut cache = FormatCache::default();
    let mut styler = CellStyler::new(visual, cf, ws).with_cf_source(src);
    let mut cells: Vec<GridCell> = Vec::new();
    // Per emitted cell: (display row, display col, holds a text value).
    let mut meta: Vec<(usize, usize, bool)> = Vec::new();
    let mut databars: Vec<GridDataBar> = Vec::new();
    let mut icons: Vec<sheet_lower::IconRect> = Vec::new();
    // merge index -> its anchor, once seen.
    let mut anchors: std::collections::HashMap<usize, Anchor> = std::collections::HashMap::new();
    let empties = styler.styles_empty_cells();
    if let Some(ws) = ws.filter(|_| ask.cells) {
        for (dr, &r) in win.rows.iter().enumerate() {
            for &(a, b) in &col_panes {
                let (lo, hi) = (win.cols[a], win.cols[b - 1]);
                // The cells to visit in display order: every shown column when
                // empty cells can be styled (a table, a conditional format —
                // walked inline so style keys come in the page's order), else
                // only the populated ones.
                let items: Vec<(usize, u32, Option<&sheet_core::Cell>)> = if empties {
                    (a..b)
                        .map(|dc| (dc, win.cols[dc], ws.cell(r, win.cols[dc])))
                        .collect()
                } else {
                    ws.cells
                        .range((r, lo)..=(r, hi))
                        .filter_map(|(&(_, c), cell)| col_pos(c).map(|dc| (dc, c, Some(cell))))
                        .collect()
                };
                for (dc, c, cell) in items {
                    let Some(cell) = cell else {
                        if frags_by_row[dr]
                            .iter()
                            .any(|&fi| dc >= frags[fi].dc0 && dc < frags[fi].dc1)
                        {
                            continue;
                        }
                        let key = styler.key_for_empty(r, c);
                        if key == 0 {
                            continue;
                        }
                        meta.push((dr, dc, false));
                        cells.push(GridCell {
                            row: r,
                            col: c,
                            text: String::new(),
                            align: Align::General,
                            style_key: key,
                            wrap: false,
                            v_align: None,
                            overflow_to: None,
                            fill: None,
                            runs: None,
                            narrow: Narrow::Text,
                            general: false,
                        });
                        continue;
                    };
                    let d = sheet_lower::lower_cell_cf(
                        &mut styler,
                        model,
                        r,
                        c,
                        cell,
                        &mut cache,
                        &ctx,
                    );
                    let key = styler.key_for_display(r, c, cell, d.color);
                    let cell_x = x_offsets[dc];
                    let cell_w = x_offsets[dc + 1] - cell_x;
                    let cell_y = y_offsets[dr];
                    let cell_h = y_offsets[dr + 1] - cell_y;
                    // The SAME geometry as the page lowering (`bar_rect`,
                    // `place_icon`).
                    if let Some(bar) = styler.databar(r, c, cell) {
                        databars.push(sheet_lower::bar_rect(
                            r,
                            c,
                            (cell_x, cell_y, cell_w, cell_h),
                            &bar,
                        ));
                    }
                    if let Some(icon) = styler.icon(r, c, cell) {
                        icons.push(sheet_lower::place_icon(
                            r,
                            c,
                            &icon,
                            cell_x,
                            cell_y,
                            cell_h,
                            DATABAR_INSET_PT,
                        ));
                    }
                    let (text, align, fill) = (d.text, d.align, d.fill.map(String::from));
                    let covering = frags_by_row[dr]
                        .iter()
                        .map(|&fi| frags[fi])
                        .find(|f| dc >= f.dc0 && dc < f.dc1);
                    if let Some(f) = covering {
                        if (r, c) == (f.area.0, f.area.1) {
                            let anchor = Anchor {
                                text,
                                align,
                                key,
                                fill,
                                narrow: d.narrow,
                                general: d.general,
                                runs: None,
                            };
                            anchors.insert(f.merge, anchor);
                        }
                        continue;
                    }
                    if text.is_empty() && key == 0 {
                        continue; // nothing to draw beyond the blank grid
                    }
                    // Rich-text runs (a merged area's come after the walk).
                    let runs = styler.runs(sheet, (r, c), cell, &text);
                    meta.push((dr, dc, matches!(cell.value, CellValue::Text(_))));
                    cells.push(GridCell {
                        row: r,
                        col: c,
                        text,
                        align,
                        style_key: key,
                        wrap: false,
                        v_align: None,
                        overflow_to: None,
                        fill,
                        runs,
                        narrow: d.narrow,
                        general: d.general,
                    });
                }
            }
        }
        // Anchors outside the window (scrolled away, or hidden), and the runs
        // of all of them: resolved after the walk so they only append to the
        // styles table.
        for f in &frags {
            let (r, c) = (f.area.0, f.area.1);
            let Some(cell) = ws.cell(r, c) else {
                continue;
            };
            let anchor = anchors.entry(f.merge).or_insert_with(|| {
                let d = sheet_lower::lower_cell_display(model, cell, &mut cache, &ctx);
                Anchor {
                    key: styler.key_for_display(r, c, cell, d.color),
                    text: d.text,
                    align: d.align,
                    fill: d.fill.map(String::from),
                    narrow: d.narrow,
                    general: d.general,
                    runs: None,
                }
            });
            if anchor.runs.is_none() {
                anchor.runs = styler.runs(sheet, (r, c), cell, &anchor.text);
            }
        }
    }
    let mut spilled: Vec<(usize, GridSpill)> = Vec::new();
    if let Some(ws) = ws.filter(|_| ask.cells && ask.cut && fc < n_cols) {
        // The columns between the frozen ones and the body's first.
        let passed = ask.window.freeze_cols..win.cols[fc];
        for (dr, &r) in win.rows.iter().enumerate() {
            let reaching = ws
                .cells
                .range((r, passed.start)..(r, passed.end.max(passed.start)))
                .rev()
                .take(SPILL_CELLS)
                .find(|(_, cell)| cell.value != CellValue::Empty);
            let Some((&(_, c), cell)) = reaching else {
                continue;
            };
            let CellValue::Text(_) = cell.value else {
                continue;
            };
            let (left, right) = (tracks.cols.start(c), tracks.cols.start(c + 1));
            if tracks.cols.start(passed.end) - right > SPILL_PT || left == right {
                continue;
            }
            let d = sheet_lower::lower_cell_cf(&mut styler, model, r, c, cell, &mut cache, &ctx);
            let merged = |m: &sheet_core::RangeRef| {
                let n = m.normalized();
                (n.start.row..=n.end.row).contains(&r) && (n.start.col..=n.end.col).contains(&c)
            };
            if !matches!(d.align, Align::Left | Align::General) || ws.merges.iter().any(merged) {
                continue;
            }
            let cell = GridCell {
                row: r,
                col: c,
                style_key: styler.key_for_display(r, c, cell, d.color),
                runs: styler.runs(sheet, (r, c), cell, &d.text),
                text: d.text,
                align: d.align,
                wrap: false,
                v_align: None,
                overflow_to: None,
                fill: None,
                narrow: Narrow::Text,
                general: false,
            };
            spilled.push((dr, GridSpill { cell, left, right }));
        }
    }
    let styles = styler.into_styles();
    let style_of = |key: u32| styles.get(key as usize).unwrap_or(&styles[0]);

    // ---- Wrap / vertical alignment from the style; overflow hints. ----
    for cell in &mut cells {
        let s = style_of(cell.style_key);
        cell.wrap = s.wrap;
        cell.v_align = s.v_align.clone();
        // Stacked text: one character per line, as the page lowers it.
        if s.rotation == Some(sheet_core::visual::ROTATION_STACKED) {
            cell.text = sheet_lower::stack_text(&cell.text);
            cell.runs = None;
            cell.fill = None;
            cell.narrow = Narrow::Text;
        }
    }
    let mut start = 0;
    while start < cells.len() {
        let dr = meta[start].0;
        let mut end = start;
        while end < cells.len() && meta[end].0 == dr {
            end += 1;
        }
        // Occupied display columns in this row: cells with text + merges.
        let mut occupied: Vec<usize> = (start..end)
            .filter(|&i| !cells[i].text.is_empty())
            .map(|i| meta[i].1)
            .collect();
        for &fi in &frags_by_row[dr] {
            occupied.extend(frags[fi].dc0..frags[fi].dc1);
        }
        occupied.sort_unstable();
        for i in start..end {
            let (_, dc, is_text) = meta[i];
            let cell = &cells[i];
            if !is_text || cell.wrap || cell.text.is_empty() || cell.fill.is_some() {
                continue;
            }
            let (seg_lo, seg_hi) = if dc < fc { (0, fc) } else { (fc, n_cols) };
            let to = match cell.align {
                Align::Left | Align::General => {
                    let next = occupied[occupied.partition_point(|&o| o <= dc)..]
                        .first()
                        .copied()
                        .unwrap_or(seg_hi)
                        .min(seg_hi);
                    (next > dc + 1).then(|| win.cols[next - 1])
                }
                Align::Right => {
                    let p = occupied.partition_point(|&o| o < dc);
                    let prev = if p == 0 { None } else { Some(occupied[p - 1]) };
                    let first = prev.map_or(seg_lo, |o| o + 1).max(seg_lo);
                    (first < dc).then(|| win.cols[first])
                }
                Align::Center => None,
            };
            cells[i].overflow_to = to;
        }
        start = end;
    }
    // The first body column of each row that text from before the body
    // cannot go into.
    let mut taken = vec![n_cols; n_rows];
    if !spilled.is_empty() {
        let texts = meta.iter().zip(&cells);
        let texts = texts.filter(|(_, cell)| !cell.text.is_empty());
        let texts = texts.map(|((dr, dc, _), _)| (*dr, *dc));
        let merged = frags
            .iter()
            .flat_map(|f| (f.dr0..f.dr1).map(|dr| (dr, f.dc0)));
        for (dr, dc) in texts.chain(merged).filter(|(_, dc)| *dc >= fc) {
            taken[dr] = taken[dr].min(dc);
        }
    }
    let spilled = spilled
        .into_iter()
        .filter_map(|(dr, mut spill)| {
            let style = style_of(spill.cell.style_key);
            if taken[dr] == fc || style.wrap || style.shrink || style.rotation.is_some() {
                return None;
            }
            spill.cell.v_align = style.v_align.clone();
            spill.cell.overflow_to = Some(win.cols[taken[dr] - 1]);
            Some(spill)
        })
        .collect();

    // ---- Merge rectangles. ----
    let merges: Vec<GridMerge> = frags
        .iter()
        .map(|f| {
            let mut anchor = anchors.get(&f.merge).cloned().unwrap_or_default();
            let s = style_of(anchor.key);
            if s.rotation == Some(sheet_core::visual::ROTATION_STACKED) {
                anchor = Anchor {
                    text: sheet_lower::stack_text(&anchor.text),
                    align: anchor.align,
                    key: anchor.key,
                    ..Default::default()
                };
            }
            let (rows, cols) = (&tracks.rows, &tracks.cols);
            GridMerge {
                row: f.area.0,
                col: f.area.1,
                row_span: f.area.2 - f.area.0 + 1,
                col_span: f.area.3 - f.area.1 + 1,
                x: x_offsets[f.dc0],
                y: y_offsets[f.dr0],
                w: x_offsets[f.dc1] - x_offsets[f.dc0],
                h: y_offsets[f.dr1] - y_offsets[f.dr0],
                text: anchor.text,
                align: anchor.align,
                style_key: anchor.key,
                wrap: s.wrap,
                v_align: s.v_align.clone(),
                fill: anchor.fill,
                runs: anchor.runs,
                narrow: anchor.narrow,
                general: anchor.general,
                on_sheet: [
                    cols.start(f.area.1),
                    rows.start(f.area.0),
                    cols.start(f.area.3 + 1),
                    rows.start(f.area.2 + 1),
                ],
            }
        })
        .collect();

    // ---- Gridlines at every visible track boundary, broken by merges. ----
    let gridlines = if include_gridlines {
        let mut h = Vec::with_capacity(n_rows + 1);
        for (i, &at) in y_offsets.iter().enumerate() {
            let gaps = frags
                .iter()
                .filter(|f| f.dr0 < i && i < f.dr1)
                .map(|f| (x_offsets[f.dc0], x_offsets[f.dc1]));
            push_broken_rule(&mut h, at, total_width, gaps);
        }
        let mut v = Vec::with_capacity(n_cols + 1);
        for (i, &at) in x_offsets.iter().enumerate() {
            let gaps = frags
                .iter()
                .filter(|f| f.dc0 < i && i < f.dc1)
                .map(|f| (y_offsets[f.dr0], y_offsets[f.dr1]));
            push_broken_rule(&mut v, at, total_height, gaps);
        }
        RuleSet { h, v }
    } else {
        RuleSet::default()
    };

    // ---- Cell-comment indicators (preserve-first; spec §10.2), at each
    // visible commented cell's top-right corner (viewport-local pt). ----
    let comments: Vec<GridCommentMarker> = comment_cells
        .iter()
        .filter_map(|&(r, c)| {
            let (dr, dc) = (row_pos(r)?, col_pos(c)?);
            Some(GridCommentMarker {
                row: r,
                col: c,
                x: x_offsets[dc + 1],
                y: y_offsets[dr],
            })
        })
        .collect();

    // ---- Frozen-pane split (spec §8.1): the requested split and the
    // offsets of the split lines after the shown frozen tracks. ----
    let freeze = (spec.freeze_rows > 0 || spec.freeze_cols > 0).then(|| GridFreeze {
        rows: spec.freeze_rows,
        cols: spec.freeze_cols,
        frozen_width_pt: x_offsets[fc],
        frozen_height_pt: y_offsets[fr],
    });

    GridScene {
        viewport: GridViewport {
            first_row: win
                .rows
                .get(fr)
                .copied()
                .unwrap_or(spec.top_row.max(spec.freeze_rows)),
            first_col: win
                .cols
                .get(fc)
                .copied()
                .unwrap_or(spec.left_col.max(spec.freeze_cols)),
            rows: n_rows as u32,
            cols: n_cols as u32,
            x_offsets,
            y_offsets,
            row_indices: win.rows,
            col_indices: win.cols,
            frozen_rows: win.frozen_rows,
            frozen_cols: win.frozen_cols,
            partial_row: win.partial_row,
            partial_col: win.partial_col,
        },
        cells,
        styles,
        gridlines,
        // The session folds in the stored selection.
        selection: None,
        freeze,
        comments,
        databars,
        sparklines: Vec::new(),
        links: Vec::new(),
        pictures: Vec::new(),
        spilled,
        icons,
        merges,
    }
}

/// The leading edge of every track and the trailing edge of the last, the
/// first one after the `frozen` cut by `scroll`.
fn offsets(sizes: &[f64], frozen: usize, scroll: f64) -> Vec<f64> {
    let mut out = Vec::with_capacity(sizes.len() + 1);
    out.push(0.0);
    let mut at = 0.0_f64;
    for (i, size) in sizes.iter().enumerate() {
        at += match i == frozen {
            true => (size - scroll.max(0.0)).max(0.0),
            false => *size,
        };
        out.push(at);
    }
    out
}

/// Push the rule at `at` running `0..len`, minus the `gaps` (merged areas it
/// would cross), as one [`Rule`] per remaining segment.
fn push_broken_rule(
    out: &mut Vec<Rule>,
    at: f64,
    len: f64,
    gaps: impl Iterator<Item = (f64, f64)>,
) {
    let mut gaps: Vec<(f64, f64)> = gaps.collect();
    if gaps.is_empty() {
        out.push(Rule {
            at,
            from: 0.0,
            to: len,
        });
        return;
    }
    gaps.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut from = 0.0_f64;
    for (g0, g1) in gaps {
        if g0 > from {
            out.push(Rule { at, from, to: g0 });
        }
        from = from.max(g1);
    }
    if from < len {
        out.push(Rule { at, from, to: len });
    }
}

// ---- The page side of the window (ADR 510, render on leave). ----

/// What the page table of a frame prints besides the cells.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Default)]
pub struct PagePrint {
    /// The heading row (A, B, C, …) and heading column (1, 2, 3, …).
    pub headings: bool,
    /// Gridlines at every track boundary.
    pub gridlines: bool,
}

/// The page table of a sheet frame: [`frame_window`] for `spec`, lowered by
/// [`sheet_lower::lower_tracks_styled`] with the workbook's styles and
/// conditional formats. Without printed headings the window is the one the
/// live grid shows for the same `spec` (the grid takes its heading strips
/// off the box before asking); with them, the heading row and column are
/// taken off `spec`'s box first, so the printed table still fits the frame.
/// The frozen rows become the table's header rows.
pub fn frame_page(
    model: &SheetModel,
    sheet: SheetId,
    spec: &FrameWindowSpec,
    print: PagePrint,
    cf: &SheetCondFmt,
    visual: &impl VisualStyleSource,
) -> sheet_lower::LoweredContent {
    frame_page_cf(model, sheet, spec, print, cf, visual, None)
}

/// [`frame_page`] with conditional formatting evaluated through `src` (W2.4,
/// the session's `sheet_calc::cf` evaluator) instead of the static rules.
pub fn frame_page_cf(
    model: &SheetModel,
    sheet: SheetId,
    spec: &FrameWindowSpec,
    print: PagePrint,
    cf: &SheetCondFmt,
    visual: &impl VisualStyleSource,
    src: Option<&dyn sheet_lower::cfdraw::CellCfSource>,
) -> sheet_lower::LoweredContent {
    let win = frame_page_window(model, sheet, spec, print.headings);
    let opts = sheet_lower::TrackOptions {
        print_headings: print.headings,
        print_gridlines: print.gridlines,
        header_rows: win.frozen_rows,
        frozen_cols: win.frozen_cols,
    };
    sheet_lower::lower_tracks_cf(model, sheet, &win.rows, &win.cols, &opts, visual, cf, src)
}

/// The window a frame's page table shows: `spec`'s box, less the printed
/// heading row and column when `headings` is set. The heading column's
/// width depends on the largest row number shown, so the window is asked
/// again (at most twice more) until that width is stable.
pub fn frame_page_window(
    model: &SheetModel,
    sheet: SheetId,
    spec: &FrameWindowSpec,
    headings: bool,
) -> FrameWindow {
    if !headings {
        return frame_window(model, sheet, spec);
    }
    let mut heading_w = sheet_lower::heading_col_width_pt(spec.top_row + 1);
    let mut win = FrameWindow {
        rows: Vec::new(),
        cols: Vec::new(),
        row_heights_pt: Vec::new(),
        col_widths_pt: Vec::new(),
        frozen_rows: 0,
        frozen_cols: 0,
        width_pt: 0.0,
        height_pt: 0.0,
        partial_row: None,
        partial_col: None,
    };
    for _ in 0..3 {
        let inner = FrameWindowSpec {
            width_pt: (spec.width_pt - heading_w).max(0.0),
            height_pt: (spec.height_pt - DEFAULT_ROW_PT).max(0.0),
            ..*spec
        };
        win = frame_window(model, sheet, &inner);
        let need =
            sheet_lower::heading_col_width_pt(win.rows.iter().map(|r| r + 1).max().unwrap_or(1));
        if need <= heading_w {
            break;
        }
        heading_w = need;
    }
    win
}

#[cfg(test)]
#[allow(non_snake_case)] // test names end in `__feat__<cockpit id>`
mod tests;
