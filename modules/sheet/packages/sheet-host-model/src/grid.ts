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

// GridScene — the TS MIRROR of the Rust grid-scene IR (sheet-grid, spec
// §8.1, S-02). The Rust side serialises camelCase (serde
// rename_all="camelCase"); this file is the host-side CONTRACT for the
// already-windowed viewport the engine hands across the wasm door, PLUS the
// PURE geometry a pointer needs: hit tests, the editor's rectangle, the
// selection's. It is geometry ONLY: zero spreadsheet semantics (CLAUDE.md
// hard rule — parse/eval/format/window all happen in the Rust crates), and
// it draws nothing: the engine draws a grid's cells (sheet ADR 546).
//
// Coordinates: the scene's `xOffsets`/`yOffsets` are VIEWPORT-LOCAL
// content-space points (the first displayed track starts at 0), carrying
// `cols + 1` / `rows + 1` cumulative boundaries (leading edge of every
// track plus a trailing edge). The displayed tracks are listed in
// `rowIndices`/`colIndices` (frozen tracks first, hidden rows skipped), so a
// cell at `(row, col)` sits at display index `rowPos(vp, row)` /
// `colPos(vp, col)` — never `row - firstRow` (that holds only without a
// frozen band or hidden tracks, the fallback for hand-written scenes).
//
// The styles table mirrors `LoweredStyle` (re-exported from ./lowered):
// the grid and the page lowering share ONE style wire shape so a cell
// reads identically on both surfaces (spec §8.3). `styleKey` on a cell
// indexes into `styles`.

import type { RasterOp } from "@paged-media/plugin-api";

import type { ChartPrimitive } from "./chart";
import type {
  Align,
  DataBarRect,
  IconRect,
  LoweredRun,
  LoweredStyle,
  Rule,
  Rules,
} from "./lowered";

/** The viewport window (mirror of Rust `sheet_grid::GridViewport`): the
 *  displayed tracks and the cumulative viewport-local pt boundaries along
 *  each axis. `xOffsets` carries `cols + 1` entries (incl. the trailing
 *  edge); `yOffsets` carries `rows + 1`. `rowIndices`/`colIndices` are the
 *  sheet indices shown, in display order (the `frozenRows`/`frozenCols`
 *  frozen tracks first, then the scrolled body; hidden rows skipped);
 *  `firstRow`/`firstCol` are the first BODY track. The engine always sends
 *  the arrays; without them the tracks are `firstRow..firstRow + rows`. */
export interface GridViewport {
  firstRow: number;
  firstCol: number;
  rows: number;
  cols: number;
  /** Cumulative pt boundaries along x (len === `cols + 1`). */
  xOffsets: number[];
  /** Cumulative pt boundaries along y (len === `rows + 1`). */
  yOffsets: number[];
  /** Sheet row of each displayed row (len === `rows`), increasing. */
  rowIndices?: number[];
  /** Sheet column of each displayed column (len === `cols`), increasing. */
  colIndices?: number[];
  /** Leading entries of `rowIndices` / `colIndices` that are frozen. */
  frozenRows?: number;
  frozenCols?: number;
  /** The track past the print edge that is partly inside the box (not in
   *  the index arrays; no cells are materialized for it). */
  partialRow?: number | null;
  partialCol?: number | null;
}

/** One materialized visible cell: its ABSOLUTE `(row, col)`, the FORMATTED
 *  text (the number-format output IS the text — spec §8.3), the resolved
 *  alignment, and its style key (indexes `GridScene.styles`). Only
 *  POPULATED cells inside the viewport are present; blanks are drawn from
 *  the viewport geometry. `styleKey` is additive (optional here so
 *  hand-written fixtures stay valid; the engine always emits it — `0` in
 *  Phase A). */
export interface GridCell {
  row: number;
  col: number;
  text: string;
  align: Align;
  styleKey?: number;
  /** The text wraps inside the cell (from the style). */
  wrap?: boolean;
  /** `"top"` / `"center"` / `"bottom"`; absent = bottom. */
  vAlign?: string;
  /** For a left/right-aligned, non-wrapping text cell: the farthest sheet
   *  column its text may spill into (empty neighbours, within the window
   *  and the pane). The painter clips the text there. */
  overflowTo?: number;
  /** The number format's repeat-fill character; `text` then holds a TAB
   *  where it stands (see `LoweredCell.fill`). */
  fill?: string;
  /** A rich-text cell's runs (W2.2). */
  runs?: LoweredRun[];
}

/** One merged area as shown in a viewport pane (mirror of Rust
 *  `sheet_grid::GridMerge`): the whole area in sheet coordinates
 *  (`row`/`col` = its anchor, `rowSpan`/`colSpan`), the visible part's
 *  viewport-local rect, and the anchor cell's text and style. A merge that
 *  crosses the frozen split arrives as one rect per pane. The cells it
 *  covers are not in `GridScene.cells`. */
export interface GridMerge {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  align: Align;
  styleKey: number;
  wrap?: boolean;
  vAlign?: string;
  /** The anchor's repeat-fill character (see `GridCell.fill`). */
  fill?: string;
}

/** A selection rectangle anchored at `(anchorRow, anchorCol)`, spanning
 *  `rows`×`cols`. `null`/absent when nothing is selected. */
export interface GridSelection {
  anchorRow: number;
  anchorCol: number;
  rows: number;
  cols: number;
}

/** The frozen-pane split rendered in a viewport (spec §8.1). `rows`/`cols`
 *  are the leading SHEET rows/columns held fixed; `frozenWidthPt`/
 *  `frozenHeightPt` are the pt extents of those frozen bands (the split line
 *  sits there). `null`/absent when no pane is frozen. Mirror of the Rust
 *  `sheet_grid::GridFreeze`. */
export interface GridFreeze {
  rows: number;
  cols: number;
  frozenWidthPt: number;
  frozenHeightPt: number;
}

/** One cell-comment indicator on a grid cell (preserve-first display; spec
 *  §10.2). Its absolute `(row, col)` + the cell's top-right corner (`x`, `y`,
 *  viewport-local pt) where the panel draws the comment-triangle marker. The
 *  comment TEXT rides in `engine.listComments()`, not here. Mirror of the Rust
 *  `sheet_grid::GridCommentMarker`. */
export interface GridCommentMarker {
  row: number;
  col: number;
  x: number;
  y: number;
}

/** One conditional-formatting DATA BAR drawn in a grid viewport (spec
 *  §8.2/§10.4 — the page-draw geometry lane, mirrored on the grid). Its
 *  absolute `(row, col)` + the viewport-local rect (`x`, `y`, `w`, `h`, pt): the
 *  bar fills `fillFraction ∈ [0, 1]` of the cell width, inset from the cell
 *  edges. `fill` is the bar colour as `#RRGGBB`. GEOMETRY the engine already
 *  computed — the panel just draws a filled rect (the SAME bar the page lowering
 *  emits, so it reads identically on both surfaces). Mirror of the Rust
 *  `sheet_grid::GridDataBar`. */
export type GridDataBar = DataBarRect;

/** One sparkline in a grid viewport: its cell, the cell's viewport-local
 *  box and the primitives (sheet-chart's IR) placed in it. */
export interface GridSparkline {
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  prims: ChartPrimitive[];
}

/** The complete grid scene for one viewport (spec §8.1): the windowed
 *  geometry, the visible populated cells, the style table, the gridlines
 *  (viewport-local content-space rules, h/v), the optional selection
 *  rectangle, the optional frozen-pane split, the cell-comment markers, and
 *  the conditional-formatting data bars. A pointer and the accessible grid
 *  read it; the engine draws the cells from its own view. */
export interface GridScene {
  viewport: GridViewport;
  cells: GridCell[];
  styles: LoweredStyle[];
  gridlines: Rules;
  selection?: GridSelection | null;
  /** The frozen-pane split (spec §8.1); `null`/absent when nothing is
   *  frozen. The panel draws a heavier split rule at the band edge. */
  freeze?: GridFreeze | null;
  /** Cell-comment indicators for the visible commented cells (spec §10.2,
   *  preserve-first display). Absent/empty when none. */
  comments?: GridCommentMarker[];
  /** Conditional-formatting data bars for the visible numeric cells a
   *  `dataBar` rule covers (spec §8.2/§10.4 — drawn geometry, not a fill).
   *  Absent/empty when none. */
  databars?: GridDataBar[];
  /** W2.4 — conditional-format icons of the visible cells. */
  icons?: IconRect[];
  /** Merged areas intersecting the window (one rect per pane). */
  merges?: GridMerge[];
  /** Sparklines in the visible cells (sheet ADR 519): each cell's box and
   *  the chart primitives drawn in it (origin the box's top-left). */
  sparklines?: GridSparkline[];
  /** W2.3 — one clickable rect per visible linked cell. */
  links?: GridLink[];
  /** W2.3 — the pictures that show in the viewport. */
  pictures?: GridPicture[];
  /** Wave 5 — the target of a fill-handle drag in progress (drawn as an
   *  outline). Absent/null when no drag. Session-side, never from Rust. */
  fillPreview?: GridSelection | null;
}

/** W2.3 — a clickable hyperlink rect (viewport-local pt; mirrors Rust
 *  `sheet_grid::GridLink`). */
export interface GridLink {
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  url?: string;
  location?: string;
  tooltip?: string;
}

/** W2.3 — a picture in a grid viewport (mirrors Rust
 *  `sheet_grid::GridPicture`): its media part (the bytes come from the
 *  session) and its box; an image in a cell is fitted into the box. */
export interface GridPicture {
  id: string;
  media: string;
  contentType: string;
  x: number;
  y: number;
  w: number;
  h: number;
  inCell: boolean;
  /** The part of the image a crop leaves (`a:srcRect`; `[x, y, w, h]` in
   *  the image's own pixels, `dml_native::crop`); absent: all of it. */
  src?: [number, number, number, number];
  /** The picture's corrections as the engine's filter stack (engine ADR
   *  1037), the ops the page draws it with. */
  adjustments?: RasterOp[];
}

/** The hyperlink under a viewport-local point, or null. */
export function linkAt(
  scene: Pick<GridScene, "links">,
  x: number,
  y: number,
): GridLink | null {
  return (
    scene.links?.find(
      (l) => x >= l.x && x < l.x + l.w && y >= l.y && y < l.y + l.h,
    ) ?? null
  );
}

/** What a sheet frame asks the engine for (ADR 510; mirrors Rust
 *  `sheet_grid::FrameWindowSpec`): the top-left cell it was left at, the
 *  box the cells must fit, and the frozen split. */
export interface FrameWindowSpec {
  topRow: number;
  leftCol: number;
  widthPt: number;
  heightPt: number;
  freezeRows?: number;
  freezeCols?: number;
}

/** The tracks a sheet frame shows (ADR 510; mirrors Rust
 *  `sheet_grid::FrameWindow`): sheet row and column indices in display
 *  order (frozen tracks first, hidden rows skipped), their pt sizes, and
 *  the first track past the print edge that is partly visible. The live
 *  grid and the page lowering both use this one answer. */
export interface FrameWindow {
  rows: number[];
  cols: number[];
  rowHeightsPt: number[];
  colWidthsPt: number[];
  frozenRows: number;
  frozenCols: number;
  widthPt: number;
  heightPt: number;
  partialRow: number | null;
  partialCol: number | null;
}

/** The column-heading strip's height, pt. */
export const COL_HEADING_HEIGHT_PT = 16;
/** The size of the heading's numbers and letters, pt. */
const HEADING_FONT_PT = 8.5;

/** The row-heading strip's width for a window starting at `topRow`
 *  (0-based): wide enough for the row numbers a few screens further down, so
 *  it does not change width on every scroll step. */
export function rowHeadingWidthPt(topRow: number): number {
  const digits = String(topRow + 200).length;
  return Math.max(26, 8 + digits * HEADING_FONT_PT * 0.62);
}

/** Total viewport width (pt) — the trailing x boundary (0 when empty). */
export function viewportWidthPt(scene: GridScene): number {
  const xs = scene.viewport.xOffsets;
  return xs.length > 0 ? xs[xs.length - 1] : 0;
}

/** Total viewport height (pt) — the trailing y boundary (0 when empty). */
export function viewportHeightPt(scene: GridScene): number {
  const ys = scene.viewport.yOffsets;
  return ys.length > 0 ? ys[ys.length - 1] : 0;
}

/** Sheet row of display row `i` (the index array, else `firstRow + i`). */
export function rowAt(vp: GridViewport, i: number): number {
  return vp.rowIndices ? vp.rowIndices[i] : vp.firstRow + i;
}

/** Sheet column of display column `i`. */
export function colAt(vp: GridViewport, i: number): number {
  return vp.colIndices ? vp.colIndices[i] : vp.firstCol + i;
}

function posIn(
  indices: number[] | undefined,
  first: number,
  count: number,
  t: number,
): number {
  if (!indices) {
    const i = t - first;
    return i >= 0 && i < count ? i : -1;
  }
  let lo = 0;
  let hi = indices.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (indices[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo < indices.length && indices[lo] === t ? lo : -1;
}

/** Display index of sheet `row`, or -1 when it is not shown. */
export function rowPos(vp: GridViewport, row: number): number {
  return posIn(vp.rowIndices, vp.firstRow, vp.rows, row);
}

/** Display index of sheet `col`, or -1 when it is not shown. */
export function colPos(vp: GridViewport, col: number): number {
  return posIn(vp.colIndices, vp.firstCol, vp.cols, col);
}

/** The display band `[lo, hi)` of the shown tracks whose sheet index lies
 *  in `[start, start + count)` (the arrays are increasing, so the band is
 *  contiguous); `lo >= hi` when none is shown. */
function bandOf(
  indices: number[] | undefined,
  first: number,
  total: number,
  start: number,
  count: number,
): [number, number] {
  if (!indices) {
    return [Math.max(0, start - first), Math.min(total, start + count - first)];
  }
  let lo = 0;
  while (lo < indices.length && indices[lo] < start) lo += 1;
  let hi = lo;
  while (hi < indices.length && indices[hi] < start + count) hi += 1;
  return [lo, hi];
}

/** Display row band `[lo, hi)` of the sheet rows `[start, start + count)`. */
export function rowBand(
  vp: GridViewport,
  start: number,
  count: number,
): [number, number] {
  return bandOf(vp.rowIndices, vp.firstRow, vp.rows, start, count);
}

/** Display column band `[lo, hi)` of the sheet columns `[start, start + count)`. */
export function colBand(
  vp: GridViewport,
  start: number,
  count: number,
): [number, number] {
  return bandOf(vp.colIndices, vp.firstCol, vp.cols, start, count);
}

/** A cell's text with its repeat fill written once (a view that does not
 *  measure text: the accessible grid). `text` carries a TAB
 *  where the fill stands (`GridCell.fill`). */
export function fillOnce(text: string, fill: string | undefined): string {
  return fill === undefined ? text : text.replace("\t", fill);
}

/** The viewport-local rect `[x, y, w, h]` of the shown cell `(row, col)`,
 *  or `null` when its row or column is not shown. */
export function cellRect(
  vp: GridViewport,
  row: number,
  col: number,
): [number, number, number, number] | null {
  const ci = colPos(vp, col);
  const ri = rowPos(vp, row);
  if (ci < 0 || ri < 0) return null;
  const x = vp.xOffsets[ci];
  const y = vp.yOffsets[ri];
  return [x, y, vp.xOffsets[ci + 1] - x, vp.yOffsets[ri + 1] - y];
}

/** The viewport-local pt rectangle of the selection (clamped to the
 *  visible window), or `null` when there is no selection or it lies
 *  entirely outside the window. `[x, y, width, height]`. */
export function selectionRect(
  scene: GridScene,
): [number, number, number, number] | null {
  const sel = scene.selection;
  if (!sel) return null;
  const vp = scene.viewport;
  // The shown tracks inside the selection (a contiguous display band).
  const [lo, hi] = colBand(vp, sel.anchorCol, sel.cols);
  const [top, bot] = rowBand(vp, sel.anchorRow, sel.rows);
  if (lo >= hi || top >= bot) return null;
  const x = vp.xOffsets[lo];
  const y = vp.yOffsets[top];
  const w = vp.xOffsets[hi] - x;
  const h = vp.yOffsets[bot] - y;
  return [x, y, w, h];
}

/** The side of the fill-handle square (pt) — the small knob at the
 *  selection's bottom-right corner (Wave 5). */
export const FILL_HANDLE_PT = 5;

/** The fill handle's viewport-local rect `[x, y, w, h]`: a square centred
 *  on the selection's bottom-right corner, or `null` when there is no
 *  selection or that corner is outside the window. */
export function fillHandleRect(
  scene: GridScene,
): [number, number, number, number] | null {
  const sel = scene.selection;
  if (!sel) return null;
  const vp = scene.viewport;
  // The corner is shown when the selection's last row and column are.
  const ci = colPos(vp, sel.anchorCol + sel.cols - 1) + 1;
  const ri = rowPos(vp, sel.anchorRow + sel.rows - 1) + 1;
  if (ci < 1 || ri < 1) return null;
  const h = FILL_HANDLE_PT;
  return [vp.xOffsets[ci] - h / 2, vp.yOffsets[ri] - h / 2, h, h];
}

/** Whether `(x, y)` (viewport-local pt) grabs the fill handle — the square
 *  plus a 2 pt tolerance. */
export function hitFillHandle(scene: GridScene, x: number, y: number): boolean {
  const r = fillHandleRect(scene);
  if (!r) return false;
  const tol = 2;
  return (
    x >= r[0] - tol &&
    x <= r[0] + r[2] + tol &&
    y >= r[1] - tol &&
    y <= r[1] + r[3] + tol
  );
}

/** Whether `(x, y)` is on the selection's border (Excel's move grip):
 *  within `tol` pt of an edge of the selection rect, not deep inside it,
 *  and not on the fill handle. */
export function hitSelectionBorder(
  scene: GridScene,
  x: number,
  y: number,
  tol = 3,
): boolean {
  const r = selectionRect(scene);
  if (!r || hitFillHandle(scene, x, y)) return false;
  const [rx, ry, rw, rh] = r;
  const inX = x >= rx - tol && x <= rx + rw + tol;
  const inY = y >= ry - tol && y <= ry + rh + tol;
  if (!inX || !inY) return false;
  const nearV = Math.abs(x - rx) <= tol || Math.abs(x - (rx + rw)) <= tol;
  const nearH = Math.abs(y - ry) <= tol || Math.abs(y - (ry + rh)) <= tol;
  return nearV || nearH;
}

/**
 * Hit-test a viewport-local pt point `(x, y)` to the ABSOLUTE `(row, col)`
 * it falls in, using the scene's cumulative offsets. Returns `null` when
 * the point lies outside the windowed tracks (left/above the first edge or
 * past the trailing edge). PURE geometry — the inverse of how a cell is
 * placed; the panel's click-to-select reads it.
 */
export function hitCell(
  scene: GridScene,
  x: number,
  y: number,
): { row: number; col: number } | null {
  const vp = scene.viewport;
  const ci = trackIndex(vp.xOffsets, x);
  const ri = trackIndex(vp.yOffsets, y);
  if (ci === null || ri === null) return null;
  // A point inside a merged area selects its anchor, as in Excel.
  for (const m of scene.merges ?? []) {
    if (x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h) {
      return { row: m.row, col: m.col };
    }
  }
  return { row: rowAt(vp, ri), col: colAt(vp, ci) };
}

/** Which track band a coordinate falls in, given the cumulative
 *  boundaries (`len = tracks + 1`). `null` when outside `[0, last)`. */
function trackIndex(offsets: number[], v: number): number | null {
  const n = offsets.length - 1; // track count
  if (n <= 0) return null;
  if (v < offsets[0] || v >= offsets[n]) return null;
  // Linear scan is fine: a viewport holds O(visible) tracks, not O(sheet).
  for (let i = 0; i < n; i += 1) {
    if (v >= offsets[i] && v < offsets[i + 1]) return i;
  }
  return null;
}

/**
 * The viewport-local pt rectangle to overlay a CELL EDITOR input at for the
 * absolute `(row, col)`, or `null` when the cell is outside the window.
 * `[x, y, width, height]` — the panel positions its `<input>` here on
 * double-click / typing. PURE geometry from the cumulative offsets.
 */
export function cellEditorRect(
  scene: GridScene,
  row: number,
  col: number,
): [number, number, number, number] | null {
  // A merged anchor edits over the whole visible merged rect.
  const m = (scene.merges ?? []).find((g) => g.row === row && g.col === col);
  if (m) return [m.x, m.y, m.w, m.h];
  return cellRect(scene.viewport, row, col);
}

export type { Align, LoweredStyle, Rule, Rules };
