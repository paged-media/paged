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

// The typed engine FACADE + boot. The Rust wasm (sheet-js) does ALL the
// spreadsheet work; this is a thin TS shape over its snake_case
// wasm-bindgen methods (CLAUDE.md hard rule: no Excel-like operation in
// TS — every method here forwards to a wasm call). The facade exists so
// the rest of the bundle codes against a stable camelCase contract and so
// the not-yet-built artifact can be stubbed in tests.
//
// BOOT (S-10). The artifact is the wasm-bindgen `--target web` glue
// (`bin/sheet_js.js` + `bin/sheet_js_bg.wasm`, produced by
// scripts/build-wasm.sh — lands in Phase 2). We DON'T use the host's
// `loadBundleWasm` (it instantiates a RAW module — no wbindgen imports;
// S-10), we load the glue in the bundle realm through
// @paged-media/wasm-boot, once per realm:
//   · browser: `default({ module_or_path })` with the bundler's `?url` asset
//   · Node:    `node:fs` readFile the bytes, `initSync({ module: bytes })`
// Until the artifact exists the dynamic import REJECTS — bootEngine
// surfaces that honestly so the panel can say "engine wasm not built".

import type { RasterOp } from "@paged-media/plugin-api";
import { isNodeRealm, wasmBindgenModule } from "@paged-media/wasm-boot";

import {
  wrapFiles,
  type SheetEngineFiles,
  type SheetWasmEngineFiles,
} from "./engine-files";
import {
  wrapObjects,
  type SheetEngineObjects,
  type SheetWasmEngineObjects,
} from "./engine-objects";
import {
  wrapW2,
  type SheetEngineW2,
  type SheetWasmEngineW2,
} from "./engine-w2";
import {
  wrapSheets,
  type SheetEngineSheets,
  type SheetWasmEngineSheets,
} from "./engine-sheets";
import {
  wrapSnapshot,
  type SheetEngineSnapshot,
  type SheetWasmEngineSnapshot,
} from "./engine-snapshot";
import {
  wrapDocStyles,
  type SheetEngineDocStyles,
  type SheetWasmEngineDocStyles,
} from "./engine-docstyles";

import type {
  ChartGeometry,
  FramePrint,
  FrameSizing,
  FrameWindow,
  FrameWindowSpec,
  GridScene,
  LoweredContent,
  Page,
} from "../../sheet-host-model/src";
import type { PageDoor } from "./page-doors";

// ------------------------------------------------------------ facade

/** Status-bar statistics of a range (`SheetEngine.rangeStats`). */
export interface RangeStats {
  count: number;
  numbers: number;
  sum: number;
  average: number | null;
  min: number | null;
  max: number | null;
  sumDisplay: string;
  averageDisplay: string;
}

/** One worksheet's identity + dimensions. `rows`/`cols` are the used
 *  extent (the engine computes it) so the panel can default the range
 *  input without a separate call. */
export interface SheetInfo {
  id: number;
  name: string;
  rows: number;
  cols: number;
  /** The tab's visibility as the workbook saved it (read-only). */
  state?: "visible" | "hidden" | "veryHidden";
  /** A tab that is one chart (sheet ADR 519); absent = worksheet. */
  kind?: "worksheet" | "chartsheet";
  /** A chartsheet's chart (an index into `listCharts`). */
  chart?: number;
}

/** The sheet a workbook opens on: the first one shown (sheet ADR 538). */
export function firstSheet(sheets: readonly SheetInfo[]): SheetInfo | null {
  const shown = sheets.find((s) => (s.state ?? "visible") === "visible");
  return shown ?? sheets[0] ?? null;
}

/** The shown sheet before (-1) or after (1) `id`; null at the end. */
export function sheetBeside(
  sheets: readonly SheetInfo[],
  id: number | null,
  dir: 1 | -1,
): number | null {
  const shown = sheets.filter((s) => (s.state ?? "visible") === "visible");
  return shown[shown.findIndex((s) => s.id === id) + dir]?.id ?? null;
}

/** One changed cell after an edit — the engine returns the recomputed
 *  DISPLAY string (already number-formatted in Rust, spec §9). */
export interface CellChange {
  sheet: number;
  row: number;
  col: number;
  display: string;
}

/** Options the lowering pass honours (forwarded verbatim to wasm). */
export interface LowerOptions {
  includeGridRules?: boolean;
  headerRows?: number;
}

/** Options the grid-scene windowing honours (forwarded verbatim to wasm —
 *  the engine windows in Rust, spec §8.1). `freezeRows`/`freezeCols` OVERRIDE
 *  the workbook's stored frozen-pane split for this scene; omit them to use
 *  the workbook's own `<sheetViews><pane>` split (the engine reads it). */
export interface GridSceneOptions {
  includeGridlines?: boolean;
  freezeRows?: number;
  freezeCols?: number;
}

/** One worksheet's frozen-pane split (spec §8.1) — read-only derived state
 *  parsed from the workbook's `<sheetViews><pane>` (which still round-trips
 *  byte-identical). Only sheets WITH a frozen pane are reported. */
export interface FreezeInfo {
  sheet: number;
  rows: number;
  cols: number;
}

/** One worksheet's DATA-VALIDATION inventory: `count` is the headline
 *  number; `kinds` the distinct validation types present. The rules
 *  themselves, their enforcement on entry (`enterCell`), list items and
 *  authoring are the ADR 517 doors in `engine-w2.ts`. */
export interface DataValidationInfo {
  sheet: number;
  count: number;
  kinds: string[];
}

/** One cell comment / note (preserve-first; spec §10.2). Read-only display
 *  state from the workbook's opaque `xl/commentsN.xml` (which round-trips
 *  byte-identical). The grid shows an indicator; this carries the text + author
 *  for the panel/hover. */
export interface CommentInfo {
  sheet: number;
  row: number;
  col: number;
  author: string;
  text: string;
  /** W2.3 — the cell also carries a threaded comment (its note is kept as
   *  it is; absent from older engine builds). */
  threaded?: boolean;
}

/** One comment of an Excel threaded comment (sheet ADR 528). */
export interface ThreadCommentInfo {
  /** The comment's GUID, braces and upper case as Excel writes it. */
  id: string;
  /** The root's id for a reply, absent on the root. */
  parentId?: string | null;
  personId: string;
  displayName?: string | null;
  userId?: string | null;
  providerId?: string | null;
  /** Excel's `dT`, as written (`YYYY-MM-DDThh:mm:ss.ff`). */
  timestamp: string;
  text: string;
  done: boolean;
}

/** The thread on one cell: the root first, then the replies. */
export interface CellThreadInfo {
  sheet: number;
  row: number;
  col: number;
  resolved: boolean;
  comments: ThreadCommentInfo[];
}

/** A frame that shows cells: its binding's sheet and range. */
export interface ThreadFrame {
  id: string;
  sheet: string;
  range: string;
}

/** What the workbook and the document last agreed on, by comment. */
export type AgreedThreads = Record<string, { text: string; done: boolean }>;

/** What the settling of the two takes (sheet ADR 528). */
export interface ThreadsNow {
  /** The rows of the document's `comments` collection. */
  rows: readonly unknown[];
  agreed: AgreedThreads;
  frames: readonly ThreadFrame[];
  /** The time (ms since 1970) of a comment that has none. */
  now: number;
  /** Where the ids of the workbook's new comments start from. */
  seed: number;
}

export interface SettledThreads {
  /** The operations the document has to take. */
  ops: unknown[];
  /** The workbook took something. */
  changed: boolean;
  /** What the workbook did not take, and why. */
  refused: string[];
}

/** W2.3 — one hyperlink of a sheet. */
export interface HyperlinkInfo {
  sheet: number;
  /** The cells it covers, A1 (`B2` or `B2:C4`). */
  range: string;
  url?: string | null;
  /** A place in the workbook (`Sheet2!A1`, a defined name). */
  location?: string | null;
  display?: string | null;
  tooltip?: string | null;
}

/** W2.3 — what a hyperlink points to (a URL or a location, or both). */
export interface HyperlinkSpec {
  url?: string;
  location?: string;
  display?: string;
  tooltip?: string;
}

/** W2.3 — one picture of a sheet, placed in sheet points (the top-left of
 *  A1 is the origin). */
export interface PictureInfo {
  id: string;
  sheet: number;
  name: string;
  descr?: string | null;
  /** The media part (`pictureBytes` takes it). */
  media: string;
  contentType: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** An image placed in a cell (fitted into the cell). */
  inCell: boolean;
  row: number;
  col: number;
  /** The picture's top-left inside that cell (pt). */
  dx: number;
  dy: number;
  /** The picture corrections as the frame's filter stack (sheet ADR 529). */
  adjustments?: import("@paged-media/plugin-api").RasterOp[];
  /** A crop's placement of the image in its frame (sheet ADR 529). */
  placement?: [number, number, number, number, number, number];
}

/** One frame's content box for pagination (the host chain link's content
 *  box; Wave 2D / S-05). Only height bounds the split; width rides along.
 *  Forwarded verbatim to wasm. */
export interface FrameBox {
  widthPt: number;
  heightPt: number;
}

/** Options the pagination pass honours (forwarded verbatim to wasm — the
 *  threading math lives in Rust, spec §8.2). */
export interface PaginateOptions {
  /** Leading rows re-emitted at the top of every continuation frame. */
  repeatedHeaderRows?: number;
  /** Append a continued-from marker to frames followed by more body rows. */
  continuedMarker?: boolean;
  /** Range-relative `[firstRow, lastRow]` blocks never split across a break. */
  keepRowsTogether?: [number, number][];
}

/** One cell rewritten by a bulk edit op (sort / replace) — BOTH
 *  re-enterable INPUT texts (the ADR-012 journal's inverse pair), straight
 *  from the engine so the session can journal the whole op as one grouped
 *  undo step. */
/** One input of a batch write (`setCells`). */
export interface CellInputArg {
  sheet: number;
  row: number;
  col: number;
  input: string;
}

/** `setCells`' deliberately slim result: how many stored values changed
 *  (written + recomputed), the circular cells, if any, and each input's
 *  PRIOR re-enterable input (parallel to the inputs — the undo journal's
 *  inverse, so a batch write needs no per-cell `getCellInput` first).
 *  `prevInputs` is absent on an engine that predates it. */
export interface SetCellsResult {
  changedCount: number;
  circular: { sheet: number; row: number; col: number }[];
  prevInputs?: string[];
  /** The cells whose STYLE a typed entry changed (`45%` gives a General
   *  cell `0%`, a leading `'` the quote prefix — Rust's typed-entry rule);
   *  absent when none. The journal restores `before` on undo. */
  restyled?: Restyle[];
}

/** One cell a typed entry restyled: its style id before and after
 *  (restored with `setStyleIds`). */
export interface Restyle {
  sheet: number;
  row: number;
  col: number;
  before: number;
  after: number;
}

export interface CellEditRecord {
  sheet: number;
  row: number;
  col: number;
  prevInput: string;
  nextInput: string;
}

/** The engine's range-sort result: recomputed displays + the per-cell
 *  input rewrites (journal lane). All sort semantics (stable order, typed
 *  ranks, blanks-last, the formula-refusal boundary) are decided in Rust. */
export interface SortResult {
  changed: CellChange[];
  edits: CellEditRecord[];
  /** Wave 9 — the style ids a fill swapped over its target (absent when it
   *  carried no format): what the undo journal restores. */
  styles?: { range: string; before: number[]; after: number[] };
}

/** The rows a sheet's filter VIEW hides (0-based sheet rows, ascending). */
export interface FilterResult {
  hiddenRows: number[];
}

/** Options for find/replace (forwarded verbatim to wasm; matching/collation
 *  semantics are decided in Rust — documented on the registry rows). */
export interface FindOptions {
  matchCase?: boolean;
  entireCell?: boolean;
  inFormulas?: boolean;
}

/** One find hit: the address + a truncated excerpt of the matched text
 *  (display or input per `inFormulas`). */
export interface FindMatch {
  sheet: number;
  row: number;
  col: number;
  excerpt: string;
}

/** One cell replace_all matched but did not rewrite (parse-failed
 *  replacement or engine-owned spill output) — reported, never corrupted. */
export interface SkippedCell {
  sheet: number;
  row: number;
  col: number;
  reason: string;
}

/** The engine's replace-all result: spliced-occurrence count, recomputed
 *  displays, the per-cell input rewrites (journal lane), and the skip
 *  report. */
export interface ReplaceResult {
  occurrences: number;
  changed: CellChange[];
  edits: CellEditRecord[];
  skipped: SkippedCell[];
}

/** One chart in the workbook (M2 charts track, spec §8.4) — the engine's
 *  parsed-chart summary for the panel's chart list. `index` is the handle
 *  `getChartGeometry` takes. */
export interface ChartInfo {
  index: number;
  hostSheet: number;
  /** The kind tag (`"column"`, `"stackedLine"`, `"waterfall"`, …;
   *  `"unsupported"` for a chart Paged does not draw). */
  kind: string;
  title: string | null;
  seriesCount: number;
  /** A 3-D chart drawn as its 2-D kind (W4). */
  flattened3d?: boolean;
  /** The element the kind came from when it is not its own. */
  source?: string | null;
  /** The chart is a chartsheet (its own tab). */
  chartsheet?: boolean;
  /** More than one plot (a combo chart). */
  combo?: boolean;
}

/** A chartsheet: a sheet tab that is one chart. */
export interface ChartsheetInfo {
  sheet: number;
  name: string;
  chart: number | null;
}

/** One registered function for the formula-bar autocomplete (S-04). The
 *  list is the ENGINE's registry-generated name table (constitution §7 —
 *  the completion names are the engine's truth, NEVER a hand-kept TS list).
 *  `maxArgs` null = variadic. Only implemented functions appear. */
export interface FunctionInfo {
  name: string;
  family: string;
  minArgs: number;
  maxArgs: number | null;
}

/** What a placement shows of a workbook the document had before, and whether
 *  the one it has now has it too (sheet ADR 543). */
export interface FormerPlacement {
  sheet: string;
  /** The chart's number, where it shows one. */
  chart?: number;
  there: boolean;
}

/** The stable engine contract the bundle codes against. Every method is
 *  a forward to the wasm surface; the facade only renames + shapes. */
export interface SheetEngine
  extends
    SheetEngineW2,
    SheetEngineFiles,
    SheetEngineSheets,
    SheetEngineDocStyles,
    Partial<SheetEngineObjects>,
    SheetEngineSnapshot {
  /** Parse XLSX bytes into the in-memory model (preservation-first; the
   *  bytes round-trip on save — spec §10). */
  loadXlsx(bytes: Uint8Array): void;
  /** Re-emit the workbook as XLSX bytes (lazy-verbatim preservation). */
  saveXlsx(): Uint8Array;
  /** Engine ADR 1096 — write the page's preset of drawing shape `id` into
   *  the workbook (`a:prstGeom` + `a:avLst`); false when it already says so.
   *  Absent on an older engine. */
  setShapePreset?(
    id: string,
    name: string,
    adjusts: [string, string][],
  ): boolean;
  /** Commit one cell input (value or formula); returns every cell whose
   *  DISPLAY changed (the dirty cut, recomputed in Rust). */
  setCell(
    sheet: number,
    row: number,
    col: number,
    input: string,
  ): { changed: CellChange[]; restyled?: Restyle[] };
  /** Commit MANY cell inputs with ONE recalc (Wave 2 batch door). Every
   *  input is validated first: a bad sheet id or a parse error throws and
   *  leaves the workbook untouched. Optional — an artifact that predates
   *  the door has no `set_cells`; callers fall back to `setCell`. */
  setCells?(inputs: readonly CellInputArg[]): SetCellsResult;
  /** The current formatted display of one cell. */
  getCellDisplay(sheet: number, row: number, col: number): string;
  /** The cell's re-enterable INPUT text (`"=…"` for a formula cell; `""`
   *  for empty/OOB) — the ADR-012 undo journal's faithful inverse (the
   *  display is NOT re-enterable for formula cells). */
  getCellInput(sheet: number, row: number, col: number): string;
  /** Stable sort of a range's rows by a key column (0-based, RELATIVE to
   *  the range). Formula cells move with their row, relative references
   *  re-addressed (Excel's rule); a range holding spilled array output
   *  THROWS the honest boundary error — all semantics in Rust
   *  (sheet.edit.sort.*). */
  sortRange(
    sheet: number,
    range: string,
    keyCol: number,
    ascending: boolean,
    hasHeader: boolean,
  ): SortResult;
  /** Set one column criterion of the sheet's filter VIEW over `range`
   *  (header row first): `kind` is "equals" | "contains" | "top" | "bottom",
   *  `col` 0-based within the range. The page lowering skips the hidden rows;
   *  nothing is written into the xlsx (sheet.edit.filter.view). Optional on
   *  the interface: the door exists from the Wave-7 engine on, and test
   *  fakes need not implement it. */
  setFilter?(
    sheet: number,
    range: string,
    col: number,
    kind: string,
    value: string,
  ): FilterResult;
  /** Remove the sheet's filter view (sheet.edit.filter.view). */
  clearFilter?(sheet: number): FilterResult;
  /** Find every populated cell matching `needle`; `sheet` scopes to one
   *  sheet, `undefined` scans the whole workbook (sheet.edit.find.*). */
  findAll(
    sheet: number | undefined,
    needle: string,
    opts?: FindOptions,
  ): FindMatch[];
  /** Replace every occurrence over the scope, operating on cell INPUT
   *  texts via the normal set-cell lane; parse-failing replacements are
   *  SKIPPED + reported, never half-applied (sheet.edit.replace.*). */
  replaceAll(
    sheet: number | undefined,
    needle: string,
    replacement: string,
    opts?: FindOptions,
  ): ReplaceResult;
  /** Lower a range to the IR the host-model translator consumes (spec
   *  §8.2). All geometry/formatting decided in Rust. */
  getRangeLowered(
    sheet: number,
    range: string,
    opts?: LowerOptions,
  ): LoweredContent;
  /** ADR 023 — the same IR with the workbook's REAL per-cell visual styles
   *  resolved (the M1 style-map track: bold/italic, font size + face, cell
   *  fill, text colour, borders), where [`getRangeLowered`] emits the frozen
   *  key-0-only table the page lowering is contracted to.
   *
   *  A SEPARATE door on purpose: the page lowering's output is a shipped
   *  contract, and turning real styles on underneath it changes what lands
   *  in the document. This exposes a table `sheet-lower` already builds and
   *  `sheet-conformance` already pins, and which had NO route across the
   *  wasm boundary at all. Base styles only — conditional formatting is not
   *  folded in (see `SheetSession::get_range_styled`). */
  getRangeStyled(
    sheet: number,
    range: string,
    opts?: LowerOptions,
  ): LoweredContent;
  /** Read a range (`"A1:D9"` or `"A1"`) as a RECTANGULAR grid of formatted
   *  DISPLAY strings — the K-6 / S-14 clipboard copy interchange. `out[r][c]`
   *  is the number-formatted display of the cell at the range's row `r`, col
   *  `c` (`""` for empty); a formula cell yields its computed display. All
   *  formatting/normalization decided in Rust (the same value the lowering
   *  and the grid show — spec §8.3). Junk endpoints / an OOB sheet THROW the
   *  boundary error. */
  getRangeValues(sheet: number, range: string): string[][];
  /** Engine ADR 1056 — the workbook's theme part as the argument of the
   *  engine's `setTheme` (the one shared reader; the part rides along as
   *  `source`), or null without one. Absent on an older wasm artifact. */
  getTheme?(): WorkbookTheme | null;
  /** Paginate a range across the host frame chain's content boxes (Wave 2D
   *  / S-05). `frames` is the chain's content boxes (only height splits);
   *  returns one `Page` per filled frame — each a self-contained
   *  `LoweredContent` plus its chain index + continuation flags. The
   *  threading math lives in Rust (spec §8.2, the killer feature). */
  paginate(
    sheet: number,
    range: string,
    frames: FrameBox[],
    opts?: PaginateOptions,
  ): Page[];
  /** Window a sheet into a [`GridScene`] for the sheets-mode grid surface
   *  (spec §8.1, S-02). The engine windows from the `(firstRow, firstCol)`
   *  scroll origin bounded by `(wPt, hPt)` and materializes only visible
   *  populated cells in Rust; the panel only paints the result. The wasm
   *  side (`get_grid_scene`) lands in the JOINS phase; the facade maps it
   *  now so the panel codes against a stable contract. */
  getGridScene(
    sheet: number,
    firstRow: number,
    firstCol: number,
    wPt: number,
    hPt: number,
    opts?: GridSceneOptions,
  ): GridScene;
  /** The tracks a sheet frame shows (ADR 510): rows and columns in display
   *  order with their pt sizes, decided in Rust for the live grid and the
   *  page lowering alike. */
  getFrameWindow(sheet: number, spec: FrameWindowSpec): FrameWindow;
  /** Status-bar statistics of a range (sheet ADR 510): value and number
   *  counts, the numbers' sum/average/min/max, sum and average as text in
   *  the first number's format. Optional: an older wasm lacks it. */
  rangeStats?(sheet: number, range: string): RangeStats;
  /** Where Ctrl+arrow lands from a cell, as Excel moves (optional: an
   *  older wasm lacks it). */
  dataEdge?(
    sheet: number,
    row: number,
    col: number,
    dRow: number,
    dCol: number,
  ): [number, number];
  /** Record the sheets-mode selection rectangle in the engine model so the
   *  next [`getGridScene`] carries it (spec §8.1 — selection is engine
   *  state, the panel only requests it). `setGridSelection` forwards to
   *  wasm; the wasm side lands in JOINS. */
  setGridSelection(
    sheet: number,
    anchorRow: number,
    anchorCol: number,
    rows: number,
    cols: number,
  ): void;
  /** Enumerate the workbook's sheets (id, name, used extent). */
  listSheets(): SheetInfo[];
  /** Enumerate the workbook's charts (M2 charts track, spec §8.4). Parsed
   *  from the XLSX chart parts on load; empty for a chartless workbook. */
  listCharts(): ChartInfo[];
  /** The chart-kind tags `addChart` accepts, in panel order. READ from the
   *  engine, never hard-coded in TS: all chart semantics (including which
   *  kinds exist) live in Rust, so the UI cannot offer a kind the engine
   *  refuses. */
  chartKinds(): string[];
  /** AUTHOR a chart over live data. `kind` ∈ [`chartKinds`]; `seriesIn` is
   *  the transpose control — `"columns"` (the default) reads one series per
   *  values COLUMN, `"rows"` one per ROW, re-reading the SAME cells the other
   *  way round (never a rewrite of the user's data). Returns the new chart
   *  index (same handle the geometry/lowering lanes take). Publishing-first:
   *  the chart is written into the xlsx on save. */
  addChart(
    sheet: number,
    values: string,
    categories: string,
    kind: string,
    title: string,
    seriesIn?: string,
  ): number;
  /** Enumerate the worksheets with a FROZEN PANE (spec §8.1). Read-only
   *  derived state parsed from the workbook's `<sheetViews><pane>` on load
   *  (the view round-trips byte-identical); empty when none are frozen. */
  listFreezePanes(): FreezeInfo[];
  /** Enumerate the worksheets carrying DATA VALIDATIONS (spec §1.1/§11/T∞ —
   *  PRESERVE-ONLY). A read-only inventory (count + kinds) for preservation
   *  transparency: the panel SHOWS that the workbook carries validations Paged
   *  preserves but does NOT enforce — never a runtime dropdown. Empty when the
   *  workbook has none. */
  listDataValidations(): DataValidationInfo[];
  /** Enumerate the workbook's cell comments / notes (preserve-first; spec
   *  §10.2). Read-only display state from the opaque `xl/commentsN.xml` parts;
   *  the grid shows an indicator (folded into `getGridScene`), this carries the
   *  text for the panel/hover. Empty when the workbook has none. */
  listComments(): CommentInfo[];
  /** Enumerate the engine's registered IMPLEMENTED functions for the
   *  formula-bar autocomplete (S-04). The names come from the engine's
   *  registry table (constitution §7) — never a TS list. Workbook-
   *  independent (the registry is build-time fixed). */
  listFunctions(): FunctionInfo[];
  /** Resolve chart `index`'s series ranges against the live model and
   *  generate its geometry IR for a `wPt × hPt` content box (spec §8.4 —
   *  live to recalc). The IR feeds BOTH the page paged.draw lowering and the
   *  grid view (one generator, two projections). */
  getChartGeometry(index: number, wPt: number, hPt: number): ChartGeometry;
  /** Ask the page modules (`page-doors.ts`): what a placed table or chart is
   *  made of. */
  page: PageDoor;
  /** What a table bound to `range` shows, cut to the rows one placement
   *  takes. */
  placedRange(
    sheet: number,
    what: { range: string; sizing?: FrameSizing; print?: FramePrint },
  ): LoweredContent;
  /** What a window frame shows from its first scrolled cell on, over `boxes`,
   *  its own and those its story goes on in; the cells that covers, and the
   *  first row of each box. */
  placedWindow(
    sheet: number,
    window: {
      row: number;
      col: number;
      boxes: { widthPt: number; heightPt: number }[];
      trimPt?: number;
      print?: FramePrint;
    },
  ): { content: LoweredContent; range: string | null; starts: number[] };
  /** The part of `range` one placement takes; null when that is all of it. */
  firstRows(
    sheet: number,
    range: string,
  ): { range: string; shown: number; total: number } | null;
  /** W4 — the chartsheets (a tab that is one chart). */
  listChartsheets?(): ChartsheetInfo[];
  /** Release the wasm-held model. */
  dispose(): void;

  // ── Wave 4 doors. Optional so test doubles written before them stay
  // valid; `wrapEngine` always supplies every one. ──────────────────────

  /** Re-evaluate volatile cells (NOW/TODAY/RAND) against the host clock
   *  (the facade reads the clock itself). */
  recalcVolatile?(): { changed: CellChange[] };
  /** The `<calcPr>` iteration knobs in effect. */
  calcSettings?(): CalcSettingsInfo;
  /** Toggle iterative calculation (written back to `<calcPr>` on save). */
  setIterative?(
    on: boolean,
    maxIter: number,
    maxChange: number,
  ): { changed: CellChange[] };
  /** Set the calculation mode (written back to `<calcPr calcMode>`).
   *  Leaving `manual` calculates what is pending. */
  setCalcMode?(mode: CalcMode): { changed: CellChange[] };
  /** Calculate Now (F9): every pending cell and the volatile ones. */
  calculateNow?(): { changed: CellChange[] };
  /** Calculate Sheet (Shift+F9): the pending cells of one sheet. */
  calculateSheet?(sheet: number): { changed: CellChange[] };
  /** Whether edits wait for a calculation (manual mode). */
  isCalcPending?(): boolean;
  /** Precision as displayed (`<calcPr fullPrecision>`): `false` stores an
   *  entered number as its format shows it. */
  setFullPrecision?(full: boolean): void;
  /** Name the document for `CELL("filename")` (empty: an unsaved workbook). */
  setDocumentName?(name: string): { changed: CellChange[] };
  /** Which of the document's workbooks this is (sheet ADR 543): undefined
   *  for its first. The pages and the stored versions carry the number. */
  workbook?(): number | undefined;
  setWorkbook?(number: number | undefined): void;
  /** What the placement with the metadata `value` would show of this
   *  workbook; null where it shows it already, or nothing of a workbook. */
  former?(value: string): FormerPlacement | null;
  /** Add a worksheet at the end (empty name = next free `SheetN`); its id. */
  addSheet?(name: string): number;
  /** Rename a worksheet (Excel's name rules; throws the reason). */
  renameSheet?(sheet: number, name: string): void;
  /** Delete a worksheet; references to it become `#REF!`. */
  deleteSheet?(sheet: number): { changed: CellChange[] };
  /** Insert/delete `n` rows or columns at 0-based `at`. Throws (model
   *  untouched) when preserved content would be left addressing the wrong
   *  cells — the message names what blocks it. */
  structuralEdit?(
    sheet: number,
    kind: StructuralEditKind,
    at: number,
    n: number,
  ): { changed: CellChange[] };
  /** Replace the workbook with delimited text (CSV/TSV) as one sheet.
   *  `delimiter` "" = sniff; `localeTag` reads numbers + dates. */
  loadCsv?(
    text: string,
    delimiter: string,
    localeTag: string,
    sheetName: string,
  ): void;

  // ── Wave 6 doors (optional for older fakes; `wrapEngine` supplies all).

  /** Apply a partial style to a range (A1, a defined name or a table). */
  setStyle?(
    sheet: number,
    range: string,
    patch: CellStylePatch,
  ): { cells: number; styles: number };
  /** The full style of one cell. */
  getStyle?(sheet: number, row: number, col: number): CellStylePatch;
  /** W2.2 — the cell visual model of one cell (colours as `ColorRefInfo`). */
  getCellVisual?(sheet: number, row: number, col: number): CellVisualInfo;
  /** W2.2 — the workbook's Excel named cell styles and the built-ins it can
   *  add. */
  namedStyles?(): NamedStyleInfo[];
  /** W2.3 — the hyperlinks of a sheet. */
  listHyperlinks?(sheet: number): HyperlinkInfo[];
  /** W2.3 — link a range (replaces a link over its first cell; the cells
   *  take Excel's Hyperlink style). */
  setHyperlink?(sheet: number, range: string, link: HyperlinkSpec): void;
  /** W2.3 — remove every link touching a range; returns how many. */
  removeHyperlinks?(sheet: number, range: string): number;
  /** W2.3 — make the sheet's links exactly these (undo). */
  restoreHyperlinks?(sheet: number, links: readonly HyperlinkInfo[]): void;
  /** W2.3 — set (add or replace) / delete the note of a cell. */
  setNote?(
    sheet: number,
    row: number,
    col: number,
    author: string,
    text: string,
  ): void;
  deleteNote?(sheet: number, row: number, col: number): boolean;
  /** Sheet ADR 528 — the threaded comments of a sheet, and their settling
   *  with the document's: it writes the workbook's side. */
  listThreads?(sheet: number): CellThreadInfo[];
  settleThreads?(request: ThreadsNow): SettledThreads;
  /** What the workbook and the document's comments both say. */
  agreedThreads?(rows: readonly unknown[]): AgreedThreads;
  /** The address a comment on this cell names: `Sheet1!B3`. */
  cellAddress?(sheet: number, row: number, col: number): string | undefined;
  /** W2.3 — the pictures of a sheet and a picture's bytes. */
  listPictures?(sheet: number): PictureInfo[];
  pictureBytes?(media: string): Uint8Array;
  /** Engine ADR 1037 — straight RGBA pixels through a filter stack. */
  adjustPictureRgba?(
    rgba: Uint8Array,
    width: number,
    height: number,
    ops: readonly RasterOp[],
  ): Uint8Array;
  /** W2.5 — the conditional-format rules of a sheet, highest priority
   *  first; `index` is the handle the other calls take until the next
   *  change. */
  cfRules?(sheet: number): CfRuleInfo[];
  /** W2.5 — add a rule at the top of the priority order; returns 0. */
  addCfRule?(sheet: number, spec: CfRuleSpec): number;
  updateCfRule?(sheet: number, index: number, spec: CfRuleSpec): void;
  deleteCfRule?(sheet: number, index: number): void;
  /** `order`: the current indices, highest priority first. */
  reorderCfRules?(sheet: number, order: readonly number[]): void;
  setCfStopIfTrue?(sheet: number, index: number, stop: boolean): void;
  /** The whole model (an undo snapshot) and its restore. */
  cfSnapshot?(sheet: number): unknown;
  cfRestore?(sheet: number, snapshot: unknown): void;
  /** Wave 9 — the style ids of every cell of `range`, row-major: an exact
   *  snapshot for `setStyleIds` (the in-session undo of a format change). */
  getStyleIds?(sheet: number, range: string): number[];
  /** Wave 9 — restore a `getStyleIds` snapshot (refused whole on a count
   *  mismatch or an unknown id). */
  setStyleIds?(sheet: number, range: string, ids: readonly number[]): void;
  /** Merge a range (top-left keeps its content; the rest is cleared). */
  merge?(sheet: number, range: string): { changed: CellChange[] };
  /** Remove every merge intersecting a range; how many. */
  unmerge?(sheet: number, range: string): number;
  /** Set (`null` clears) the width of columns `first..=last`, characters. */
  setColWidth?(
    sheet: number,
    first: number,
    last: number,
    width: number | null,
  ): void;
  /** Set (`null` clears) the height of rows `first..=last`, points. */
  setRowHeight?(
    sheet: number,
    first: number,
    last: number,
    height: number | null,
  ): void;
  /** Freeze the first `rows` rows and `cols` columns (`0, 0` clears). */
  setFreeze?(sheet: number, rows: number, cols: number): void;
  /** Sizes, merges and the frozen split of a sheet. */
  getLayout?(sheet: number): SheetLayoutInfo;
  /** Define (or redefine) a name → a range as seen from `sheet`. */
  defineName?(
    sheet: number,
    name: string,
    refersTo: string,
    scope: number | null,
  ): void;
  /** Delete a defined name. */
  deleteName?(sheet: number, name: string, scope: number | null): void;
  /** The workbook's defined names. */
  listNames?(): NameInfo[];
  /** Resolve A1 / a name / a table name to `{sheet, range}`. */
  resolveRange?(sheet: number, text: string): ResolvedRange;

  // ── Wave 5 doors (editing fundamentals). ────────────────────────────

  /** The re-enterable INPUT text of every cell in `range` (row-major;
   *  formulas with `=`) — a copy's snapshot, one call for the block. */
  getRangeInputs?(sheet: number, range: string): string[][];
  /** Re-address copied inputs for a paste `dRow` rows down / `dCol`
   *  columns right (the copy rule — `$` honoured, off-grid `#REF!`). Pure. */
  shiftFormulas?(
    sheet: number,
    inputs: string[][],
    dRow: number,
    dCol: number,
  ): string[][];
  /** Fill `dst` from `src` (`series` = the fill handle; false = fill
   *  down/right). The per-cell rewrites journal as one undo step. */
  fillRange?(
    sheet: number,
    src: string,
    dst: string,
    series: boolean,
  ): SortResult;
  /** ADR 323 — the computed values of a range, typed and unformatted
   *  (number | string | boolean | null, errors as `{ error }`). */
  getRangeRaw?(sheet: number, range: string): RawValue[][];
  /** ADR 323 — every structured table (read-only). */
  listTables?(): TableInfo[];
  /** ADR 323 — every chart with its series ranges and options. */
  chartSpecs?(): ChartSpec[];
  /** ADR 323 — patch one chart (validated whole; spliced into its part
   *  on save, sheet ADR 519). */
  updateChart?(index: number, patch: ChartPatch): void;
  /** Sheet ADR 525 — the workbook's document chart style. */
  chartStyle?(): ChartStyle;
  /** Sheet ADR 525 — replace it (`{roles: {}}` clears it); spliced into
   *  the workbook part, so it rides the next save. */
  setChartStyle?(style: ChartStyle): void;
  /** Sheet ADR 525 — chart `index`'s overrides become the workbook
   *  default; the chart then follows it. */
  useChartStyleAsDefault?(index: number): void;
  /** Plan G4 — delete one chart (its slot stays: the other charts keep
   *  their indices). A chart read from the file leaves the package on the
   *  next save; its slot is then a tombstone (`chartTombstones`). */
  deleteChart?(index: number): void;
  /** Plan G4 — the chart slots the saved bytes no longer carry (charts read
   *  from the file, deleted since); stored with the bytes and handed to
   *  `restoreChartSlots` after the next load of them. */
  chartTombstones?(): number[];
  /** Plan G4 — re-open those slots right after a load, before any chart op
   *  replays, so every other chart keeps its index. */
  restoreChartSlots?(slots: number[]): void;
  /** Plan G4 — a sheet's print area, one range per area in definition
   *  order (a print area of several ranges is stored as one formula). */
  printAreas?(sheet: number): ResolvedRange[];
  /** Plan G4 — paginate several ranges of one sheet in sequence across a
   *  chain: each range's pages in turn (`area` names the range), the next
   *  range starting in the room the one before it left. */
  paginateAreas?(
    sheet: number,
    ranges: string[],
    frames: FrameBox[],
    opts?: PaginateOptions,
  ): Page[];
}

/** One computed cell value (no number format applied). */
export type RawValue = number | string | boolean | null | { error: string };

/** One structured table (ListObject) as the engine models it. */
export interface TableInfo {
  name: string;
  sheet: number;
  /** Full extent (header + body + totals), plain A1 without the sheet. */
  range: string;
  columns: string[];
  headerRow: boolean;
  totalsRow: boolean;
  styleName?: string | null;
}

/** One chart series; ranges as `Sheet!A1:B2`. */
export interface SeriesSpec {
  name?: string | null;
  values: string;
  categories?: string | null;
  color?: string | null;
  /** The document swatch the fill names. */
  colorSwatch?: string | null;
  /** The series' plot kind (differs from the chart's in a combo). */
  kind?: string;
  secondary?: boolean;
  xValues?: string | null;
  sizes?: string | null;
}

/** One chart with the options the object model reads. */
export interface ChartSpec {
  index: number;
  hostSheet: number;
  kind: string;
  title?: string | null;
  legend: boolean;
  series: SeriesSpec[];
  categoryAxisTitle?: string | null;
  valueAxisTitle?: string | null;
  valueAxisMin?: number | null;
  valueAxisMax?: number | null;
  valueAxisLogBase?: number | null;
  valueAxisFormat?: string | null;
  legendPosition?: string | null;
  dataLabels?: boolean;
  style?: number | null;
  flattened3d?: boolean;
  titleParagraphStyle?: string | null;
  /** Sheet ADR 525 — the chart's own document-style overrides by role;
   *  a role absent here follows the workbook default. */
  roles?: Record<string, ChartRoleStyle>;
  /** The chart's own series palette (a document colour group). */
  seriesPalette?: ChartPalette | null;
}

/** Sheet ADR 525 — one chart style role's document references (a colour
 *  role uses `swatch` only; a text role all three). */
export interface ChartRoleStyle {
  swatch?: DocSwatch | null;
  paragraphStyle?: string | null;
  characterStyle?: string | null;
}

/** A document colour group as series colours (series `i` takes swatch
 *  `i mod n`). */
export interface ChartPalette {
  group: string;
  swatches: DocSwatch[];
}

/** Sheet ADR 525 — the workbook's document chart style: what every chart
 *  follows where it does not override a role. */
export interface ChartStyle {
  roles: Record<string, ChartRoleStyle>;
  palette?: ChartPalette | null;
}

/** The colour roles, then the text roles, in panel order (the engine's
 *  `sheet_chart::style` tags). */
export const CHART_COLOR_ROLES = [
  "chartArea",
  "plotArea",
  "axisLine",
  "gridlines",
] as const;
export const CHART_TEXT_ROLES = [
  "text",
  "title",
  "axisTitle",
  "tickLabels",
  "legend",
  "dataLabels",
] as const;

/** A chart patch: absent = unchanged, `null` clears a nullable field. A
 *  series argument's empty strings mean none. */
export interface ChartPatch {
  kind?: string;
  title?: string | null;
  legend?: boolean;
  series?: {
    values: string;
    categories: string;
    name: string;
    color: string;
    /** A document swatch: the full reference, or a bare id. */
    colorSwatch?: string | DocSwatch;
    /** A combo: this series' kind tag (empty = the chart's). */
    kind?: string;
    secondary?: boolean;
    xValues?: string;
    sizes?: string;
  }[];
  categoryAxisTitle?: string | null;
  valueAxisTitle?: string | null;
  valueAxisMin?: number | null;
  valueAxisMax?: number | null;
  valueAxisLogBase?: number | null;
  valueAxisFormat?: string | null;
  legendPosition?: string;
  dataLabels?: boolean;
  style?: number | null;
  titleParagraphStyle?: string | null;
  /** Sheet ADR 525 — per-role overrides, merged; `null` gives a role's
   *  override up (the workbook default applies). */
  roles?: Record<string, ChartRoleStyle | null>;
  /** Give every override up first (roles, series swatches, palette). */
  resetRoles?: boolean;
  /** The chart's own series palette; `null` = the workbook default's. */
  seriesPalette?: ChartPalette | null;
}

/** A range argument resolved by the engine: its sheet, normalized A1, and
 *  0-based inclusive bounds. */
export interface ResolvedRange {
  sheet: number;
  range: string;
  top: number;
  left: number;
  bottom: number;
  right: number;
}

// ── Wave 6: formatting & layout ──────────────────────────────────────────

/** One border edge of a style patch: an xlsx line style (`thin`, `medium`,
 *  `thick`, `dashed`, `dotted`, `double`, `hair`, …; `none` removes it) and
 *  an optional `#RRGGBB` colour (absent = automatic). */
export interface EdgeStyle {
  style: string;
  color?: string | null;
  /** A document swatch the line colour references (W2.2). */
  swatch?: DocSwatch | null;
}

/** A reference to a document swatch (sheet ADR 518): the swatch id, its
 *  colour model and the sRGB an xlsx reader shows (what a save writes). */
export interface DocSwatch {
  id: string;
  model: "rgb" | "cmyk" | "spot" | "lab";
  fallbackRgb: string;
}

/** A gradient fill: `linear` at `degree`, or `path` from the inner
 *  rectangle (fractions of the cell); stops `{position 0..1, color}`. */
export interface GradientStyle {
  kind?: "linear" | "path";
  degree?: number;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  stops: { position: number; color: string }[];
}

/** A colour of the cell visual model (`getCellVisual`): what the workbook
 *  stores plus an optional document swatch. */
export interface ColorRefInfo {
  concrete:
    | { kind: "rgb"; r: number; g: number; b: number }
    | { kind: "theme"; index: number; tint: number }
    | { kind: "indexed"; index: number }
    | { kind: "auto" };
  doc?: { id: string; model: string; fallbackRgb: [number, number, number] };
}

/** The cell visual model (`getCellVisual`, the serde shape of
 *  `sheet_core::CellVisual`). */
export interface CellVisualInfo {
  font: {
    font: {
      name?: string | null;
      size?: number | null;
      bold: boolean;
      italic: boolean;
      underline: string;
      strike: boolean;
      vertAlign: string;
      color?: ColorRefInfo | null;
      scheme?: string | null;
    };
    docCharStyle?: string;
    docParaStyle?: string;
  };
  fill: { kind: string; [k: string]: unknown };
  border: Record<string, unknown>;
  alignment: {
    horizontal: string;
    vertical: string;
    wrap: boolean;
    indent: number;
    rotation: number;
    shrink: boolean;
  };
  namedStyle?: string;
  docCellStyle?: string;
}

/** A conditional-format rule's kind (the engine's JSON shape, tagged by
 *  `type`: `cellIs`, `expression`, `top10`, `aboveAverage`, `duplicates`,
 *  `text`, `timePeriod`, `blanks`, `errors`, `colorScale`, `dataBar`,
 *  `iconSet`, `unknown`). Every semantic is Rust's (sheet ADR 523). */
export type CfKind = { type: string; [field: string]: unknown };

/** A differential format a rule paints (the engine's JSON shape: optional
 *  `font`, `fill`, `border`, `numFmt`). */
export type CfFormat = Record<string, unknown>;

/** A rule as the engine lists it. */
export interface CfRuleInfo {
  index: number;
  ranges: string[];
  rule: {
    kind: CfKind;
    priority: number;
    stopIfTrue: boolean;
    dxf?: CfFormat | null;
    dxfId?: number | null;
    extId?: string | null;
  };
}

/** A rule to add or replace. */
export interface CfRuleSpec {
  ranges: string[];
  kind: CfKind;
  stopIfTrue?: boolean;
  dxf?: CfFormat | null;
}

/** One Excel named cell style (`namedStyles`). */
export interface NamedStyleInfo {
  name: string;
  builtinId?: number | null;
  /** The workbook carries it (else applying it adds Excel's built-in). */
  present: boolean;
}

/** A partial cell style (`setStyle`): absent fields are left as each cell
 *  has them; an EMPTY `fontColor` / `fill` clears it; `hAlign` `general`
 *  and `vAlign` `bottom` are the defaults. `getStyle` answers the same shape
 *  with every field present. All semantics (validation, dedup, the xlsx
 *  records) are Rust's. */
export interface CellStylePatch {
  numFmt?: string;
  fontName?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontColor?: string;
  fill?: string;
  borderTop?: EdgeStyle;
  borderRight?: EdgeStyle;
  borderBottom?: EdgeStyle;
  borderLeft?: EdgeStyle;
  hAlign?: string;
  vAlign?: string;
  wrap?: boolean;
  /** Excel's quote prefix (the text was typed after a leading `'`). */
  quotePrefix?: boolean;
  /** Format Cells ▸ Protection (sheet ADR 517). */
  locked?: boolean;
  formulaHidden?: boolean;
  // ── W2.2 (sheet ADR 518) ──
  /** A fill pattern (`solid`, `gray125`, `darkTrellis`, … `none`); `fill`
   *  is its foreground, `fillBg` its background. */
  pattern?: string;
  fillBg?: string;
  gradient?: GradientStyle | null;
  borderDiagonal?: EdgeStyle;
  diagonalUp?: boolean;
  diagonalDown?: boolean;
  indent?: number;
  /** 0–180, 255 = stacked. */
  rotation?: number;
  shrink?: boolean;
  strike?: boolean;
  /** `baseline` / `superscript` / `subscript`. */
  vertAlign?: string;
  /** `none` / `single` / `double` / `singleAccounting` / `doubleAccounting`. */
  underlineStyle?: string;
  fillSwatch?: DocSwatch | null;
  fillBgSwatch?: DocSwatch | null;
  fontSwatch?: DocSwatch | null;
  docCharStyle?: string;
  docParaStyle?: string;
  docCellStyle?: string;
  /** An Excel named cell style by name (`Heading 1`, `Good`, …). */
  namedStyle?: string;
}

/** A sheet's layout: explicit column widths (characters) and row heights
 *  (points) as `[index, size]` pairs, merges in A1, the frozen split. */
export interface SheetLayoutInfo {
  colWidths: [number, number][];
  rowHeights: [number, number][];
  merges: string[];
  freezeRows: number;
  freezeCols: number;
}

/** One defined name (`scope` absent = workbook scope). */
export interface NameInfo {
  name: string;
  scope?: number | null;
  refersTo: string;
}

/** The structural edits `structuralEdit` accepts. */
export type StructuralEditKind =
  "insertRows" | "deleteRows" | "insertCols" | "deleteCols";

/** The `<calcPr>` iteration knobs. */
export interface CalcSettingsInfo {
  iterative: boolean;
  maxIter: number;
  maxChange: number;
  /** `<calcPr calcMode>`. */
  calcMode: CalcMode;
  /** `<calcPr fullPrecision>` (`false` = precision as displayed). */
  fullPrecision: boolean;
  /** `<calcPr fullCalcOnLoad>`. */
  fullCalcOnLoad: boolean;
  /** Edits waiting for a calculation (manual mode). */
  calcPending: boolean;
}

/** When formulas recalculate (`<calcPr calcMode>`). */
export type CalcMode = "auto" | "autoNoTable" | "manual";

/** The host clock the facade feeds `NOW`/`TODAY` from. Injected so tests
 *  can pin it; the default reads `Date`. */
export interface HostClock {
  /** Milliseconds since the Unix epoch (UTC). */
  nowMs(): number;
  /** `Date#getTimezoneOffset()` — minutes, UTC minus local. */
  tzOffsetMin(): number;
}

export const SYSTEM_CLOCK: HostClock = {
  nowMs: () => Date.now(),
  tzOffsetMin: () => new Date().getTimezoneOffset(),
};

// ---------------------------------------------------- wasm surface shape

/** The snake_case wasm-bindgen surface (sheet-js). A structural subset —
 *  only the members the bundle drives. The artifact lands in Phase 2;
 *  this shape is the contract the facade maps over. */
/** A theme as `setTheme` takes it (`ThemeSpec`, engine ADR 1056). */
export interface WorkbookTheme {
  name: string;
  colorSchemeName?: string;
  colors: { slot: string; value: string; system?: string }[];
  fontSchemeName?: string;
  major: Record<string, unknown>;
  minor: Record<string, unknown>;
  source?: string;
}

export interface SheetWasmEngine
  extends
    SheetWasmEngineW2,
    SheetWasmEngineFiles,
    SheetWasmEngineSheets,
    SheetWasmEngineDocStyles,
    SheetWasmEngineObjects,
    SheetWasmEngineSnapshot {
  load_xlsx(bytes: Uint8Array): void;
  save_xlsx(): Uint8Array;
  set_shape_preset?(
    id: string,
    name: string,
    adjusts: [string, string][],
  ): boolean;
  set_cell(
    sheet: number,
    row: number,
    col: number,
    input: string,
  ): { changed: CellChange[]; restyled?: Restyle[] };
  set_cells?(inputs: readonly CellInputArg[]): SetCellsResult;
  get_cell_display(sheet: number, row: number, col: number): string;
  get_cell_input(sheet: number, row: number, col: number): string;
  sort_range(
    sheet: number,
    range: string,
    key_col: number,
    ascending: boolean,
    has_header: boolean,
  ): SortResult;
  find_all(
    sheet: number | undefined,
    needle: string,
    opts?: FindOptions,
  ): FindMatch[];
  replace_all(
    sheet: number | undefined,
    needle: string,
    replacement: string,
    opts?: FindOptions,
  ): ReplaceResult;
  get_range_lowered(
    sheet: number,
    range: string,
    opts?: LowerOptions,
  ): LoweredContent;
  get_range_styled(
    sheet: number,
    range: string,
    opts?: LowerOptions,
  ): LoweredContent;
  get_range_values(sheet: number, range: string): string[][];
  get_theme?(): WorkbookTheme | null;
  paginate(
    sheet: number,
    range: string,
    frames: FrameBox[],
    opts?: PaginateOptions,
  ): Page[];
  get_grid_scene(
    sheet: number,
    first_row: number,
    first_col: number,
    w_pt: number,
    h_pt: number,
    opts?: GridSceneOptions,
  ): GridScene;
  get_frame_window(sheet: number, spec: FrameWindowSpec): FrameWindow;
  range_stats?(sheet: number, range: string): RangeStats;
  data_edge?(
    sheet: number,
    row: number,
    col: number,
    d_row: number,
    d_col: number,
  ): Uint32Array | number[];
  set_grid_selection(
    sheet: number,
    anchor_row: number,
    anchor_col: number,
    rows: number,
    cols: number,
  ): void;
  list_sheets(): SheetInfo[];
  list_charts(): ChartInfo[];
  chart_kinds(): string[];
  add_chart(
    sheet: number,
    values: string,
    categories: string,
    kind: string,
    title: string,
    series_in: string,
  ): number;
  list_freeze_panes(): FreezeInfo[];
  list_data_validations(): DataValidationInfo[];
  list_comments(): CommentInfo[];
  list_functions(): FunctionInfo[];
  get_chart_geometry(index: number, w_pt: number, h_pt: number): ChartGeometry;
  list_chartsheets?(): ChartsheetInfo[];
  page(request: string): string;
  placed_range(
    sheet: number,
    what: Parameters<SheetEngine["placedRange"]>[1],
  ): LoweredContent;
  placed_window(
    sheet: number,
    window: Parameters<SheetEngine["placedWindow"]>[1],
  ): ReturnType<SheetEngine["placedWindow"]>;
  first_rows(
    sheet: number,
    range: string,
  ): ReturnType<SheetEngine["firstRows"]>;
  free(): void;
  // Wave 4 (optional: older artifacts / fakes lack them).
  set_clock?(unix_ms: number, tz_offset_min: number): number;
  recalc_volatile?(): { changed: CellChange[] };
  calc_settings?(): CalcSettingsInfo;
  set_iterative?(
    on: boolean,
    max_iter: number,
    max_change: number,
  ): { changed: CellChange[] };
  set_calc_mode?(mode: string): { changed: CellChange[] };
  calculate_now?(): { changed: CellChange[] };
  calculate_sheet?(sheet: number): { changed: CellChange[] };
  is_calc_pending?(): boolean;
  set_full_precision?(full: boolean): void;
  set_document_name?(name: string): { changed: CellChange[] };
  workbook?(): number | undefined;
  set_workbook?(number?: number): void;
  former?(value: string): string | undefined;
  add_sheet?(name: string): number;
  rename_sheet?(sheet: number, name: string): void;
  delete_sheet?(sheet: number): { changed: CellChange[] };
  structural_edit?(
    sheet: number,
    kind: string,
    at: number,
    n: number,
  ): { changed: CellChange[] };
  get_range_inputs?(sheet: number, range: string): string[][];
  shift_formulas?(
    sheet: number,
    inputs: string[][],
    drow: number,
    dcol: number,
  ): string[][];
  fill_range?(
    sheet: number,
    src: string,
    dst: string,
    series: boolean,
  ): SortResult;
  load_csv?(
    text: string,
    delimiter: string,
    locale_tag: string,
    sheet_name: string,
  ): void;
  // Wave 6.
  set_style?(
    sheet: number,
    range: string,
    patch: CellStylePatch,
  ): { cells: number; styles: number };
  get_style?(sheet: number, row: number, col: number): CellStylePatch;
  get_cell_visual?(sheet: number, row: number, col: number): CellVisualInfo;
  named_styles?(): NamedStyleInfo[];
  list_hyperlinks?(sheet: number): HyperlinkInfo[];
  set_hyperlink?(sheet: number, range: string, link: HyperlinkSpec): void;
  remove_hyperlinks?(sheet: number, range: string): number;
  restore_hyperlinks?(sheet: number, links: HyperlinkInfo[]): void;
  set_note?(
    sheet: number,
    row: number,
    col: number,
    author: string,
    text: string,
  ): void;
  delete_note?(sheet: number, row: number, col: number): boolean;
  list_threads?(sheet: number): CellThreadInfo[];
  settle_threads?(request: string): string;
  agreed_threads?(rows: string): string;
  cell_address?(sheet: number, row: number, col: number): string | undefined;
  list_pictures?(sheet: number): PictureInfo[];
  picture_bytes?(media: string): Uint8Array;
  adjust_picture_rgba?(
    rgba: Uint8Array,
    width: number,
    height: number,
    ops: string,
  ): Uint8Array;
  cf_rules?(sheet: number): CfRuleInfo[];
  add_cf_rule?(sheet: number, spec: CfRuleSpec): number;
  update_cf_rule?(sheet: number, index: number, spec: CfRuleSpec): void;
  delete_cf_rule?(sheet: number, index: number): void;
  reorder_cf_rules?(sheet: number, order: Uint32Array): void;
  set_cf_stop_if_true?(sheet: number, index: number, stop: boolean): void;
  cf_snapshot?(sheet: number): unknown;
  cf_restore?(sheet: number, snapshot: unknown): void;
  get_style_ids?(sheet: number, range: string): Uint32Array;
  set_style_ids?(sheet: number, range: string, ids: Uint32Array): void;
  merge?(sheet: number, range: string): { changed: CellChange[] };
  unmerge?(sheet: number, range: string): number;
  set_col_width?(
    sheet: number,
    first: number,
    last: number,
    width?: number,
  ): void;
  set_row_height?(
    sheet: number,
    first: number,
    last: number,
    height?: number,
  ): void;
  set_freeze?(sheet: number, rows: number, cols: number): void;
  get_layout?(sheet: number): SheetLayoutInfo;
  define_name?(
    sheet: number,
    name: string,
    refers_to: string,
    scope?: number,
  ): void;
  delete_name?(sheet: number, name: string, scope?: number): void;
  list_names?(): NameInfo[];
  resolve_range?(sheet: number, text: string): ResolvedRange;
  get_range_raw?(sheet: number, range: string): (RawValue | undefined)[][];
  list_tables?(): TableInfo[];
  chart_specs?(): ChartSpec[];
  update_chart?(index: number, patch: ChartPatch): void;
  chart_style?(): ChartStyle;
  set_chart_style?(style: ChartStyle): void;
  use_chart_style_as_default?(index: number): void;
  delete_chart?(index: number): void;
  chart_tombstones?(): Uint32Array | number[];
  restore_chart_slots?(slots: Uint32Array): void;
  print_areas?(sheet: number): ResolvedRange[];
  paginate_areas?(
    sheet: number,
    ranges: string[],
    frames: FrameBox[],
    opts?: PaginateOptions,
  ): Page[];
}

/** The module shape the wasm-bindgen `--target web` glue exports. */
export interface SheetWasmModule {
  /** Browser init: fetch + instantiate from a URL (or accept bytes). */
  default(input?: unknown): Promise<unknown>;
  /** Node init: synchronous instantiate from raw bytes / a Module. */
  initSync(module: { module: BufferSource | WebAssembly.Module }): unknown;
  /** The engine constructor (the wasm class wraps the SheetModel). */
  SheetEngine: new () => SheetWasmEngine;
}

// ----------------------------------------------------------- the facade

/** Wrap a booted wasm engine in the camelCase facade. Split out so the
 *  mapping is unit-testable over a fake wasm object (no real wasm). */
export function wrapEngine(
  wasm: SheetWasmEngine,
  clock: HostClock = SYSTEM_CLOCK,
): SheetEngine {
  // Wave 4 — NOW/TODAY follow the host clock. Every write that recalcs
  // (load, cell entry, sort, replace, structural edits) first hands the
  // engine the current time; the serial conversion (date system, local
  // time) is Rust's. Absent on an older artifact → a no-op.
  // Throttled to one call per second of host time: NOW's resolution is a
  // second, and a 1000-cell paste must not cost 1000 extra wasm calls.
  let lastTick = Number.NEGATIVE_INFINITY;
  const tick = () => {
    const now = clock.nowMs();
    if (now - lastTick < 1000) return;
    lastTick = now;
    wasm.set_clock?.(now, clock.tzOffsetMin());
  };
  const need = <K extends keyof SheetWasmEngine>(k: K) => {
    const f = wasm[k];
    if (typeof f !== "function") {
      throw new Error(`engine wasm predates ${String(k)} — rebuild it`);
    }
    return (f as (...a: unknown[]) => unknown).bind(wasm);
  };
  const facade: SheetEngine = {
    loadXlsx: (bytes) => {
      tick();
      wasm.load_xlsx(bytes);
    },
    saveXlsx: () => wasm.save_xlsx(),
    ...(wasm.set_shape_preset
      ? {
          setShapePreset: (
            id: string,
            name: string,
            adjusts: [string, string][],
          ) => {
            tick();
            return wasm.set_shape_preset!(id, name, adjusts);
          },
        }
      : {}),
    setCell: (sheet, row, col, input) => {
      tick();
      return wasm.set_cell(sheet, row, col, input);
    },
    setCells: wasm.set_cells
      ? (inputs) => {
          tick();
          return wasm.set_cells!(inputs);
        }
      : undefined,
    getCellDisplay: (sheet, row, col) => wasm.get_cell_display(sheet, row, col),
    getCellInput: (sheet, row, col) => wasm.get_cell_input(sheet, row, col),
    sortRange: (sheet, range, keyCol, ascending, hasHeader) => {
      tick();
      return wasm.sort_range(sheet, range, keyCol, ascending, hasHeader);
    },
    findAll: (sheet, needle, opts) => wasm.find_all(sheet, needle, opts),
    replaceAll: (sheet, needle, replacement, opts) => {
      tick();
      return wasm.replace_all(sheet, needle, replacement, opts);
    },
    getRangeLowered: (sheet, range, opts) =>
      wasm.get_range_lowered(sheet, range, opts),
    getRangeStyled: (sheet, range, opts) =>
      wasm.get_range_styled(sheet, range, opts),
    getRangeValues: (sheet, range) => wasm.get_range_values(sheet, range),
    ...(wasm.get_theme ? { getTheme: () => wasm.get_theme!() } : {}),
    paginate: (sheet, range, frames, opts) =>
      wasm.paginate(sheet, range, frames, opts),
    getGridScene: (sheet, firstRow, firstCol, wPt, hPt, opts) =>
      wasm.get_grid_scene(sheet, firstRow, firstCol, wPt, hPt, opts),
    getFrameWindow: (sheet, spec) => wasm.get_frame_window(sheet, spec),
    ...(wasm.data_edge
      ? {
          dataEdge: (
            sheet: number,
            row: number,
            col: number,
            dRow: number,
            dCol: number,
          ) => {
            const r = wasm.data_edge!(sheet, row, col, dRow, dCol);
            return [r[0]!, r[1]!] as [number, number];
          },
        }
      : {}),
    ...(wasm.range_stats
      ? {
          rangeStats: (sheet: number, range: string) =>
            wasm.range_stats!(sheet, range),
        }
      : {}),
    setGridSelection: (sheet, anchorRow, anchorCol, rows, cols) =>
      wasm.set_grid_selection(sheet, anchorRow, anchorCol, rows, cols),
    listSheets: () => wasm.list_sheets(),
    listCharts: () => wasm.list_charts(),
    chartKinds: () => wasm.chart_kinds(),
    // An omitted `seriesIn` is the engine's own default ("" => columns), so
    // the older 5-argument call keeps its exact meaning.
    addChart: (sheet, values, categories, kind, title, seriesIn) =>
      wasm.add_chart(sheet, values, categories, kind, title, seriesIn ?? ""),
    listFreezePanes: () => wasm.list_freeze_panes(),
    listDataValidations: () => wasm.list_data_validations(),
    listComments: () => wasm.list_comments(),
    listFunctions: () => wasm.list_functions(),
    getChartGeometry: (index, wPt, hPt) =>
      wasm.get_chart_geometry(index, wPt, hPt),
    listChartsheets: () => wasm.list_chartsheets?.() ?? [],
    page: (door, ask) =>
      JSON.parse(wasm.page(JSON.stringify({ ...ask, door }))),
    placedRange: (sheet, { range, sizing, print }) =>
      wasm.placed_range(sheet, { range, sizing, print }),
    placedWindow: (sheet, window) => wasm.placed_window(sheet, window),
    firstRows: (sheet, range) => wasm.first_rows(sheet, range),
    dispose: () => wasm.free(),
    recalcVolatile: () => {
      tick();
      return need("recalc_volatile")() as { changed: CellChange[] };
    },
    calcSettings: () => need("calc_settings")() as CalcSettingsInfo,
    setIterative: (on, maxIter, maxChange) =>
      need("set_iterative")(on, maxIter, maxChange) as {
        changed: CellChange[];
      },
    setCalcMode: (mode) =>
      need("set_calc_mode")(mode) as { changed: CellChange[] },
    calculateNow: () => {
      tick();
      return need("calculate_now")() as { changed: CellChange[] };
    },
    calculateSheet: (sheet) => {
      tick();
      return need("calculate_sheet")(sheet) as { changed: CellChange[] };
    },
    isCalcPending: () => need("is_calc_pending")() as boolean,
    setFullPrecision: (full) => {
      need("set_full_precision")(full);
    },
    setDocumentName: (name) =>
      need("set_document_name")(name) as { changed: CellChange[] },
    workbook: () => wasm.workbook?.(),
    setWorkbook: (number) => {
      need("set_workbook")(number);
    },
    former: (value) => {
      const former = wasm.former?.(value);
      return former === undefined
        ? null
        : (JSON.parse(former) as FormerPlacement);
    },
    addSheet: (name) => need("add_sheet")(name) as number,
    renameSheet: (sheet, name) => {
      need("rename_sheet")(sheet, name);
    },
    deleteSheet: (sheet) => {
      tick();
      return need("delete_sheet")(sheet) as { changed: CellChange[] };
    },
    structuralEdit: (sheet, kind, at, n) => {
      tick();
      return need("structural_edit")(sheet, kind, at, n) as {
        changed: CellChange[];
      };
    },
    loadCsv: (text, delimiter, localeTag, sheetName) => {
      tick();
      need("load_csv")(text, delimiter, localeTag, sheetName);
    },
    // Wave 6 — formatting & layout. `null` crosses as `undefined` (the
    // wasm `Option<…>` reads an absent value).
    setStyle: (sheet, range, patch) =>
      need("set_style")(sheet, range, patch) as {
        cells: number;
        styles: number;
      },
    getStyle: (sheet, row, col) =>
      need("get_style")(sheet, row, col) as CellStylePatch,
    getCellVisual: (sheet, row, col) =>
      need("get_cell_visual")(sheet, row, col) as CellVisualInfo,
    namedStyles: () => need("named_styles")() as NamedStyleInfo[],
    listHyperlinks: (sheet) =>
      need("list_hyperlinks")(sheet) as HyperlinkInfo[],
    setHyperlink: (sheet, range, link) => {
      need("set_hyperlink")(sheet, range, link);
    },
    removeHyperlinks: (sheet, range) =>
      need("remove_hyperlinks")(sheet, range) as number,
    restoreHyperlinks: (sheet, links) => {
      need("restore_hyperlinks")(sheet, [...links]);
    },
    setNote: (sheet, row, col, author, text) => {
      need("set_note")(sheet, row, col, author, text);
    },
    deleteNote: (sheet, row, col) =>
      need("delete_note")(sheet, row, col) as boolean,
    listThreads: (sheet) => need("list_threads")(sheet) as CellThreadInfo[],
    settleThreads: (request) =>
      JSON.parse(
        need("settle_threads")(JSON.stringify(request)) as string,
      ) as SettledThreads,
    agreedThreads: (rows) =>
      JSON.parse(
        need("agreed_threads")(JSON.stringify(rows)) as string,
      ) as AgreedThreads,
    cellAddress: (sheet, row, col) =>
      need("cell_address")(sheet, row, col) as string | undefined,
    listPictures: (sheet) => need("list_pictures")(sheet) as PictureInfo[],
    pictureBytes: (media) => need("picture_bytes")(media) as Uint8Array,
    adjustPictureRgba: (rgba, width, height, ops) =>
      need("adjust_picture_rgba")(
        rgba,
        width,
        height,
        JSON.stringify(ops),
      ) as Uint8Array,
    cfRules: (sheet) => need("cf_rules")(sheet) as CfRuleInfo[],
    addCfRule: (sheet, spec) => need("add_cf_rule")(sheet, spec) as number,
    updateCfRule: (sheet, index, spec) => {
      need("update_cf_rule")(sheet, index, spec);
    },
    deleteCfRule: (sheet, index) => {
      need("delete_cf_rule")(sheet, index);
    },
    reorderCfRules: (sheet, order) => {
      need("reorder_cf_rules")(sheet, Uint32Array.from(order));
    },
    setCfStopIfTrue: (sheet, index, stop) => {
      need("set_cf_stop_if_true")(sheet, index, stop);
    },
    cfSnapshot: (sheet) => need("cf_snapshot")(sheet),
    cfRestore: (sheet, snapshot) => {
      need("cf_restore")(sheet, snapshot);
    },
    getStyleIds: (sheet, range) =>
      Array.from(need("get_style_ids")(sheet, range) as Uint32Array),
    setStyleIds: (sheet, range, ids) =>
      need("set_style_ids")(sheet, range, Uint32Array.from(ids)),
    merge: (sheet, range) => {
      tick();
      return need("merge")(sheet, range) as { changed: CellChange[] };
    },
    unmerge: (sheet, range) => need("unmerge")(sheet, range) as number,
    setColWidth: (sheet, first, last, width) => {
      need("set_col_width")(sheet, first, last, width ?? undefined);
    },
    setRowHeight: (sheet, first, last, height) => {
      need("set_row_height")(sheet, first, last, height ?? undefined);
    },
    setFreeze: (sheet, rows, cols) => {
      need("set_freeze")(sheet, rows, cols);
    },
    getLayout: (sheet) => need("get_layout")(sheet) as SheetLayoutInfo,
    defineName: (sheet, name, refersTo, scope) => {
      tick();
      need("define_name")(sheet, name, refersTo, scope ?? undefined);
    },
    deleteName: (sheet, name, scope) => {
      tick();
      need("delete_name")(sheet, name, scope ?? undefined);
    },
    listNames: () => need("list_names")() as NameInfo[],
    resolveRange: (sheet, text) =>
      need("resolve_range")(sheet, text) as ResolvedRange,
    getRangeInputs: (sheet, range) =>
      need("get_range_inputs")(sheet, range) as string[][],
    shiftFormulas: (sheet, inputs, dRow, dCol) =>
      need("shift_formulas")(sheet, inputs, dRow, dCol) as string[][],
    fillRange: (sheet, src, dst, series) => {
      tick();
      return need("fill_range")(sheet, src, dst, series) as SortResult;
    },
    getRangeRaw: (sheet, range) =>
      (need("get_range_raw")(sheet, range) as (RawValue | undefined)[][]).map(
        (row) => row.map((v) => (v === undefined ? null : v)),
      ),
    listTables: () => need("list_tables")() as TableInfo[],
    chartSpecs: () => need("chart_specs")() as ChartSpec[],
    updateChart: (index, patch) => {
      need("update_chart")(index, patch);
    },
    chartStyle: () => need("chart_style")() as ChartStyle,
    setChartStyle: (style) => {
      need("set_chart_style")(style);
    },
    useChartStyleAsDefault: (index) => {
      need("use_chart_style_as_default")(index);
    },
    deleteChart: (index) => {
      need("delete_chart")(index);
    },
    chartTombstones: () => [
      ...(need("chart_tombstones")() as Uint32Array | number[]),
    ],
    restoreChartSlots: (slots) => {
      need("restore_chart_slots")(Uint32Array.from(slots));
    },
    printAreas: (sheet) => need("print_areas")(sheet) as ResolvedRange[],
    paginateAreas: (sheet, ranges, frames, opts) =>
      need("paginate_areas")(sheet, ranges, frames, opts) as Page[],
    // Sheet ADR 517 — outline, protection, tables, sort/filter, validation,
    // what-if (src/engine-w2.ts).
    ...wrapW2(need as Parameters<typeof wrapW2>[0], tick),
    // Sheet ADR 521 — files and dialect (src/engine-files.ts).
    ...wrapFiles(need as Parameters<typeof wrapFiles>[0], tick),
    // Sheet ADR 544 — sheets moved and copied (src/engine-sheets.ts).
    ...wrapSheets(need as Parameters<typeof wrapSheets>[0], tick),
    // Sheet ADR 524 — the document-style mapping (src/engine-docstyles.ts).
    ...wrapDocStyles(need as Parameters<typeof wrapDocStyles>[0]),
    // Sheet ADR 539 — the object model (src/engine-objects.ts).
    ...wrapObjects(need as Parameters<typeof wrapObjects>[0], tick),
    // Sheet ADR 535 — dataset snapshots (src/engine-snapshot.ts).
    ...wrapSnapshot(need as Parameters<typeof wrapSnapshot>[0]),
  };
  return guardTraps(facade);
}

/** A wasm TRAP (a Rust panic, or a read of memory that is not this
 *  engine's) leaves the instance unusable: the shadow stack and any
 *  borrow it held are never unwound, so the next call reads garbage or
 *  traps again somewhere unrelated. The guard turns the first trap into a
 *  diagnostic naming the call, and refuses every later call with the same
 *  diagnostic instead of re-entering the broken instance (`dispose` of a
 *  trapped engine is a no-op). Boundary errors (`Err` → a thrown string or
 *  Error) pass through untouched — the engine stays healthy after those. */
export function guardTraps(engine: SheetEngine): SheetEngine {
  let trapped: Error | null = null;
  const isTrap = (err: unknown) =>
    typeof WebAssembly !== "undefined" &&
    err instanceof WebAssembly.RuntimeError;
  const out: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(engine)) {
    if (typeof member !== "function") {
      out[name] = member;
      continue;
    }
    out[name] = (...args: unknown[]) => {
      if (trapped) {
        if (name === "dispose") return undefined;
        throw trapped;
      }
      try {
        return (member as (...a: unknown[]) => unknown)(...args);
      } catch (err) {
        if (!isTrap(err)) throw err;
        trapped = new Error(
          `sheet engine trapped in ${name} (${(err as Error).message}); ` +
            "the engine is unusable until the workbook is reopened in a fresh editor",
          { cause: err },
        );
        throw trapped;
      }
    };
  }
  return out as unknown as SheetEngine;
}

// ------------------------------------------------------------- the boot

/** Error message when the artifact is absent (the honest seam — S-10:
 *  the wasm lands in Phase 2 via scripts/build-wasm.sh). */
export const ENGINE_NOT_BUILT =
  "engine wasm not built — run scripts/build-wasm.sh";

/** The one module load per realm (single flight, @paged-media/wasm-boot).
 *  The glue keeps ONE module-level instance, and its async `default()`
 *  checks "already initialised" BEFORE its await: two boots in flight at
 *  once (a reopened document restores on activation AND on
 *  `documentLoaded`) both instantiated, the second replaced the instance,
 *  and an engine built on the first then read the second's memory with its
 *  own pointer — "memory access out of bounds" in `list_freeze_panes`.
 *  Every boot shares this promise; a failed load is forgotten so a later
 *  boot can retry. A realm with a `window` (happy-dom) boots the browser
 *  way. */
const loadModule = wasmBindgenModule<SheetWasmModule>({
  // The artifact (bin/sheet_js.js, the wasm-bindgen --target web glue) is
  // produced by scripts/build-wasm.sh and intentionally absent from the
  // source tree. Typed via SheetWasmModule.
  // @ts-ignore — absent until built.
  glue: () => import("../bin/sheet_js.js"),
  // The bundler's explicit `?url` import (the editor's wasm-loading
  // convention). A bare relative URL resolves against the SERVED module
  // path, and the dev server answers its HTML fallback — the
  // "expected magic word 00 61 73 6d, found 3c 21 64 6f" boot failure the
  // K-1 live-validation e2e surfaced.
  // @ts-ignore — `?url` is a bundler affordance, untyped.
  wasmUrl: () => import("../bin/sheet_js_bg.wasm?url"),
  wasmFile: () => new URL("../bin/sheet_js_bg.wasm", import.meta.url),
  isNode: () =>
    isNodeRealm() &&
    typeof (globalThis as { window?: unknown }).window === "undefined",
  notBuilt: ENGINE_NOT_BUILT,
});

/** Load + boot the engine wasm, returning the facade. Browser path
 *  passes the `_bg.wasm` URL to `default()`; Node path reads the bytes
 *  and `initSync`s (mirroring plugin-sdk's wasm-loader.ts). Rejects with
 *  ENGINE_NOT_BUILT-flavoured detail when the artifact is missing so the
 *  panel can surface the honest "not built" state. */
export async function bootEngine(clock?: HostClock): Promise<SheetEngine> {
  const mod = await loadModule();
  return wrapEngine(new mod.SheetEngine(), clock);
}

/** Boot a FRESH, EMPTY workbook (S-15 — source-a-sheet-from-a-dataset).
 *  `new SheetEngine()` boots an empty workbook with one sheet "Sheet1"
 *  (sheet id 0); the caller seeds cells with `setCell`. Identical boot
 *  path to `bootEngine` — the only difference is no `loadXlsx`, so the
 *  workbook starts blank rather than parsed from bytes. Same honest
 *  ENGINE_NOT_BUILT rejection when the artifact is absent. */
export async function bootEmptyEngine(clock?: HostClock): Promise<SheetEngine> {
  const mod = await loadModule();
  const engine = wrapEngine(new mod.SheetEngine(), clock);
  // Wave 4 — the boot sets the clock too (a blank workbook has no volatile
  // cell yet, so this is one cheap call; it makes the first TODAY() typed
  // into it right without waiting for another write).
  engine.recalcVolatile?.();
  return engine;
}
