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

// What a workbook session does for the panels, the commands and the
// surfaces (`createWorkbookSession` in session.ts makes one).

import type {
  DataProviderInfo,
  DataTableInfo,
  DocumentOpenedEvent,
  RasterOp,
} from "@paged-media/plugin-api";
import type {
  FunctionEntry,
  GridScene,
  GridSelection,
} from "../../sheet-host-model/src";
import type { CellComments } from "./cell-comments";
import type { EditMode, OpenEdit } from "./cell-edit";
import type { AnchorGeometry } from "./comments-model";
import type { DataToolsApi } from "./data-tools";
import type { DocumentStyleLists, MissingReference } from "./doc-styles";
import type {
  CalcSettingsInfo,
  CellStylePatch,
  CfRuleInfo,
  CfRuleSpec,
  ChartInfo,
  DocSwatch,
  EdgeStyle,
  FindMatch,
  FindOptions,
  HyperlinkInfo,
  HyperlinkSpec,
  NameInfo,
  PictureInfo,
  RangeStats,
  SheetInfo,
  SheetLayoutInfo,
  StructuralEditKind,
} from "./engine";
import type { DocStyleTarget } from "./engine-docstyles";
import type {
  CsvExportOptions,
  FormulaDisplay,
  WorkbookKind,
} from "./engine-files";
import type { Relinked } from "./former";
import type { GridKeyAction, KeyLike } from "./grid-nav";
import type { ObjectBridge } from "./object-bridge";
import type { PaletteEntry } from "./page-doors";
import type { ChainPlacementSummary } from "./placement-summary";
import type { PublicationPreview } from "./publication-preview";
import type {
  BorderKind,
  DocStyleLook,
  DocStylesInfo,
  FormatTarget,
  PlaceOptions,
  SessionChange,
  SessionResult,
  SessionState,
} from "./session-state";
import type { SheetTabs } from "./sheet-tabs";
import type { PasteOptions, SessionNotice } from "./session-helpers";
import type { AutoFit } from "./autofit";
import type { Worksheets } from "./worksheet";
import type { SnapshotReview } from "./snapshot-review";

export interface WorkbookSession
  extends DataToolsApi, SheetTabs, Worksheets, AutoFit {
  /** Read the current state snapshot. */
  state(): SessionState;
  /** Subscribe to state changes (the panel's render trigger). The
   *  listener receives what changed ({@link SessionChange}); `other`
   *  means anything may have. */
  onDidChange(listener: (change: SessionChange) => void): { dispose(): void };
  /** Import XLSX bytes under a display name: boots the engine on first
   *  use, loads the workbook, defaults the active sheet + range, and (when
   *  `host.blob` is wired) PERSISTS the bytes so they survive a reload
   *  (S-08). */
  /** Load `bytes` as the workbook; `false` when they are not one (the
   *  open workbook, if any, stays). */
  import(bytes: Uint8Array, name: string): Promise<boolean>;
  /** Restore the last persisted workbook from `host.blob` (S-08), if any.
   *  A cheap no-op (one blob read) when nothing was persisted or no blob
   *  store is wired — the engine boots ONLY when there are bytes to load.
   *  Returns whether a workbook was restored. */
  restore(): Promise<boolean>;
  /** A document is on screen (`document.onDidOpen`): the workbook belongs
   *  to the document, so the one in memory is dropped and the new
   *  document's own is restored from its container part. The per-browser
   *  blob is lifted only into a document that has a sheet frame (a
   *  pre-container document); any other document starts with none.
   *  Returns whether a workbook was restored. */
  documentOpened(
    opened?: Pick<DocumentOpenedEvent, "returning">,
  ): Promise<boolean>;
  /** Make sure the open document's workbook is loaded (entering a sheet
   *  frame on a host that never announced the document): waits for a
   *  restore in flight, else restores. Whether a workbook is loaded. */
  ensureRestored(): Promise<boolean>;
  /** Reconcile the workbook's threaded comments with the document's comment
   *  threads now (sheet ADR 528; it also runs after a load and on every
   *  document change). Resolves when the reconcile has finished. */
  syncComments(): Promise<void>;
  /** Sheet ADR 528 — where a comment thread's cell address points in the
   *  sheet frame `item`, for `host.contribute.commentAnchor`: the rect in
   *  points from the frame's top-left and the address as a label. Null when
   *  the address is not of this workbook, the frame does not show that
   *  sheet, or the cell is not in the window the frame shows (hidden,
   *  scrolled out, or past the content box). */
  commentAnchor(address: string, item: string): AnchorGeometry | null;
  /** The active cell's address (`Sheet1!B3`) when the sheet frame `item`
   *  shows the active sheet, for the host's "New comment"
   *  (`contribute.commentAnchor`'s `selected`); null otherwise. */
  selectedAddress(item: string): string | null;
  /** Start a comment thread on the active cell through the comments door
   *  ("New comment"); the workbook takes it at once. A cell that has a
   *  thread takes the text as a reply. */
  startCellComment(
    text: string,
  ): Promise<{ ok: true; threadId: string } | { ok: false; reason: string }>;
  /** The active cell's comments, where the workbook is a document of its
   *  own; null where the document has them. */
  readonly cellComments: CellComments | null;
  /** Set which sheet is active (and default its range to the used
   *  extent). */
  setActiveSheet(id: number): void;
  /** Set the A1 range the next lower will project. */
  setRange(range: string): void;
  /** Lower the active sheet's selected range to a new page frame
   *  (the two-phase flow in lower.ts). Returns the created frame id. */
  lowerSelection(opts?: PlaceOptions): Promise<string | null>;
  /** ADR 522 amendment — several ranges of the active sheet (a print area
   *  of several areas) placed one table per range, in order, each under the
   *  one before, as ONE document write and one undo step (area by area on a
   *  host without in-batch handles). The frame ids in range order, or null
   *  when any could not be placed. */
  placeAreas(
    ranges: readonly string[],
    opts?: PlaceOptions,
  ): Promise<string[] | null>;
  /** C-1 / S-02 — render the active sheet's grid INSIDE a frame as a live
   *  vector layer (`host.contribute.sceneLayer()`): gridlines + cell fills
   *  + cell values, clipped to the frame's content box by core. `frameId`
   *  targets a specific frame (e.g. the one a sheet edit-context entered
   *  on); omitted ⇒ the last-lowered frame. Returns false when there is no
   *  target frame, no scene channel (`supports("rendering.sceneLayer@1")`),
   *  or no engine. The layer is EPHEMERAL (re-submitted; not doc content). */
  showGridInFrame(frameId?: string): Promise<boolean>;
  /** K-1 — select the cell under a FRAME-CONTENT-space point (the editor
   *  inverted the frame transform before delivering it) and re-render the
   *  in-frame grid with the selection chrome. Pure `hitCell` against the
   *  last rendered grid — no engine round-trip for the hit. Returns false
   *  when no grid is shown or the point falls outside the windowed cells. */
  selectCellInFrame(contentX: number, contentY: number): boolean;
  /** K-1 — is an in-frame cell edit in progress? (Drives the edit context's
   *  `isDirty` so the shell routes Enter/Esc to the cell, not the context.) */
  isCellEditing(): boolean;
  /** K-1 — a printable key in-frame: begin a fresh replace-mode edit on the
   *  selected cell, or append to the open one. Re-renders with the buffer.
   *  Returns false when there's no selected cell / not a single char. */
  typeCellChar(ch: string): boolean;
  /** K-1 — Backspace in-frame: open from the cell's current value if not
   *  editing, then drop the last char. Returns false when no cell selected. */
  backspaceCellEdit(): boolean;
  /** K-1 — commit the in-frame cell edit (Enter): write the buffer via the
   *  engine + re-render. Returns whether an edit was committed. */
  commitCellEdit(): boolean;
  /** K-1 — abandon the in-frame cell edit (Esc): drop the buffer + re-render
   *  the committed value. */
  cancelCellEdit(): void;
  /** The open in-frame cell edit: its cell, its text and how it began
   *  (`"enter"`: typing replaced the value, arrows commit and move;
   *  `"edit"`: F2 or a click into the text, arrows move the caret). */
  /** Ctrl+X: copy the selection and empty it when its paste lands. */
  cutSelection(): void;
  /** Status-bar statistics of the selection (Sum, Average, Count), or null
   *  without a selection or an engine that cannot say. */
  selectionStats(): RangeStats | null;
  cellEditState(): (OpenEdit & { mode: EditMode }) | null;
  /** Open an edit on the active cell: with `text` it replaces the value
   *  (typing), with `null` it starts from the cell's input (F2). The Grid
   *  panel's draft skips the protection read (`"atWrite"`): the write
   *  decides. */
  beginCellEdit(text: string | null, mode: EditMode, ask?: "atWrite"): boolean;
  /** Replace the open edit's text (a text field owns the caret); opens an
   *  `"enter"` edit on the active cell when none is open. */
  setCellEditText(text: string): boolean;
  /** Clear the in-frame grid layer (the frame returns to its native
   *  lowered content). A window frame's view moves to where the grid was
   *  scrolled (unless locked) and the page shows it (ADR 510). */
  hideGridInFrame(): void;
  /** The view of a placed frame (default: the last entered one): its
   *  top-left cell and lock, or null for a frame that is not a window. */
  frameView(frameId?: string): { topLeft: string; lock: boolean } | null;
  /** Lock or unlock a window frame's view (default: the last entered
   *  frame). Locking pins the window to where the frame's view stands now,
   *  or — while the frame is entered — where the grid is scrolled; the
   *  binding records it with the next page write. False when no window
   *  frame is known. */
  setFrameViewLock(lock: boolean, frameId?: string): boolean;
  /** Show sheet `sheetId` in the entered frame (RagTime: the frame is a
   *  window onto a component): the grid moves to its A1, and a window
   *  frame's page shows that sheet when the frame is left. */
  setFrameSheet(sheetId: number): boolean;
  /** The bytes of a font face the document holds (`host.assets`), so the
   *  frame surface draws cell text in the faces the page uses. Null when
   *  the host serves none (no asset door, a family the document lacks). */
  documentFontFace(
    family: string,
    style?: string,
  ): Promise<{ bytes: Uint8Array; family: string; style?: string } | null>;
  /** A document swatch as a cell colour reference (sheet ADR 518): its
   *  colour model and the sRGB the document shows it as, the fallback an
   *  xlsx reader sees. Null when the document has no such swatch. */
  documentSwatchRef(id: string): Promise<DocSwatch | null>;
  /** Sheet ADR 517 — named filter views on the active sheet: save the
   *  current filter under `name`, apply one, delete one, list them. Saved
   *  beside the workbook with the next save. */
  saveFilterView(name: string): SessionResult;
  applyFilterView(name: string): SessionResult;
  deleteFilterView(name: string): SessionResult;
  filterViewNames(): string[];
  /** How document swatches `ids` show on screen now (`#rrggbb`, colour
   *  managed), for the grid to draw referenced colours as the canvas does.
   *  Unknown ids are left out. */
  documentSwatchColors(ids: readonly string[]): Promise<Map<string, string>>;
  /** Bumps whenever the document's swatches may have changed (a swatch
   *  edit, an undo): the grid re-reads `documentSwatchColors`. */
  documentStyleRevision(): number;
  /** The document's paragraph styles and swatches (with their display
   *  colour) for the sheet bar's style menu and swatch pickers (P7). */
  documentStyleChoices(): Promise<{
    paragraphStyles: { id: string; name: string }[];
    swatches: { id: string; name: string; rgbHex: string }[];
  }>;
  /** Apply a document swatch to the selected cells' fill or text (null
   *  clears it) — one undo step. */
  applyDocumentSwatch(
    target: "fill" | "text",
    swatchId: string | null,
  ): Promise<SessionResult>;
  /** The face and size text takes on the page when a cell names none: the
   *  document's basic paragraph style (P7 — the grid draws un-styled cells
   *  in it, as the placed table prints them). Null when unreadable. */
  documentTextDefault(): Promise<{
    family: string;
    style: string | null;
    sizePt: number | null;
  } | null>;
  /** Sheet ADR 524 — how a mapped document style looks (resolved through
   *  `basedOn`): face, size and the colour the document shows. Unreadable
   *  ids are left out. Re-read when `documentStyleRevision` moves. */
  documentStyleLooks(
    ids: readonly { collection: "paragraph" | "character"; id: string }[],
  ): Promise<Map<string, DocStyleLook>>;
  /** Sheet ADR 524 — the workbook's "Use document styles" switch, its
   *  mapping table and the named styles the cells use. Null without a
   *  workbook (or an engine without the doors). */
  docStyles(): DocStylesInfo | null;
  /** The document's paragraph / character / cell styles and swatches, and
   *  what the workbook names that the document lacks. Null when unread. */
  documentStyleLists(): Promise<{
    lists: DocumentStyleLists;
    missing: MissingReference[];
  } | null>;
  /** Turn "Use document styles" on (pre-filling unmapped Excel styles whose
   *  name matches a document paragraph style, and Normal → the basic
   *  paragraph style) or off. One undo step. */
  setDocStylesEnabled(on: boolean): Promise<SessionResult>;
  /** Map one Excel named style (an empty target clears it). One undo
   *  step. */
  setDocStyleMapping(style: string, target: DocStyleTarget): SessionResult;
  /** For every Excel named style the cells use without an entry: create a
   *  document paragraph style with its face, size, weight and colour, and
   *  map it. Turns the switch on. */
  createDocStylesFromWorkbook(): Promise<SessionResult & { created?: number }>;
  /** Point every workbook reference to document style / swatch `from` at
   *  `to` (the cells and the mapping table). */
  remapDocReference(from: string, to: string): Promise<SessionResult>;
  /** Extensions ADR 334 — route the in-frame grid to a FRAME SURFACE
   *  instead of the scene layer: every grid state (window, selection, the
   *  open cell edit, the fill preview) goes to `sink`, windowed to
   *  `cellArea` (the frame's content box minus the surface's heading
   *  strips). Returns the detach. While attached no scene layer is
   *  submitted, and any already shown is cleared. */
  attachFrameSurface(
    sink: (scene: GridScene) => void,
    cellArea: { wPt: number; hPt: number },
  ): () => void;
  /** Enumerate the workbook's parsed charts (M2 charts track, spec §8.4).
   *  Empty when there is no engine / no charts. */
  listCharts(): ChartInfo[];
  /** ADR 023 — the WORKBOOK PALETTE: every colour this workbook makes
   *  paged.sheet mint as a DOCUMENT swatch (chart series + conditional-
   *  format data bars), at the deterministic ids the lowering uses.
   *
   *  This is what the host Swatches panel binds to while the `sheet`
   *  edit context is active. It is derived, never stored: the colours
   *  are decided in Rust (`sheet-chart`'s palette, `sheet-lower`'s
   *  data-bar rules) and the page modules' `palette` door only projects
   *  them onto core's swatch vocabulary. Empty when no workbook is
   *  loaded, or when the workbook has no charts and no data bars. */
  workbookPalette(): PaletteEntry[];
  /** Lower a parsed chart to a paged.draw vector frame (spec §8.4 — the
   *  two-phase flow in lower-chart.ts). `chartIndex` indexes [`listCharts`].
   *  Returns false when there is no engine or the lower fails. */
  lowerChart(chartIndex: number): Promise<boolean>;
  /** The chart-kind tags the ENGINE accepts, in panel order (empty when no
   *  workbook is loaded). The panel renders this list rather than a hard-coded
   *  one, so the kind vocabulary has exactly one home: Rust. */
  chartKinds(): string[];
  /** AUTHOR a chart over the ACTIVE sheet's live data (editor-ui-coverage
   *  M — the model was import-only). `seriesIn` is the transpose control
   *  (`"columns"` default / `"rows"`). The chart is written into the xlsx
   *  on save (sheet ADR 519). */
  authorChart(
    values: string,
    categories: string,
    kind: string,
    title: string,
    seriesIn?: string,
  ): { ok: true; index: number } | { ok: false; message: string };
  /** Window the active sheet into a [`GridScene`] for the grid panel (spec
   *  §8.1). Delegates the windowing to `engine.getGridScene` (Rust) and
   *  overlays the session's current [`gridSelection`] onto the scene.
   *  Returns null when there is no engine / active sheet. */
  gridScene(
    firstRow: number,
    firstCol: number,
    wPt: number,
    hPt: number,
  ): GridScene | null;
  /** Record the grid selection rectangle (spec §8.1): forwards to the
   *  engine (`setGridSelection`) AND holds it in session state so the next
   *  `gridScene` paints it. Emits a change so the panel re-renders. */
  setGridSelection(
    anchorRow: number,
    anchorCol: number,
    rows: number,
    cols: number,
  ): void;
  /** Commit one cell edit (spec §8.1 panel edit contract): `engine.setCell`
   *  then refresh (emit). All spreadsheet semantics are the engine's; this
   *  only drives the write + signal. Returns false when there is no engine
   *  / active sheet or the write throws (never throws). */
  editCell(sheet: number, row: number, col: number, input: string): boolean;
  /** S-04 formula bar — the re-enterable INPUT text of `(row, col)` on the
   *  active sheet (`engine.getCellInput`: `"=…"` for a formula, the literal
   *  for a value, `""` for empty/OOB). The formula bar prefills with this so
   *  editing a formula cell shows its formula, not the computed display.
   *  Returns "" when there is no engine / active sheet (never throws). */
  cellInputAt(row: number, col: number): string;
  /** K-6 / S-14 — COPY the current grid selection to the system clipboard
   *  (`host.clipboard.write`). Reads the selected range's FORMATTED display
   *  strings from the engine (`getRangeValues` — all formatting in Rust) and
   *  writes BOTH a `tabular` grid AND a TSV `text` fallback. Returns the
   *  outcome: `ok:true` with the copied row/col counts, or `ok:false` with an
   *  honest reason (no selection / no engine / the clipboard door denied).
   *  Never throws. */
  copySelection(): Promise<
    { ok: true; rows: number; cols: number } | { ok: false; message: string }
  >;
  /** K-6 / S-14 — PASTE the system clipboard into the grid at the selection
   *  ANCHOR (`host.clipboard.read`). Prefers the rich `tabular` grid; falls
   *  back to parsing the `text` half as TSV. Each cell re-types through the
   *  journaled `editCell` lane as ONE grouped ADR-012 undo step (one Cmd-Z
   *  undoes the whole paste). Returns the outcome: `ok:true` with the pasted
   *  row/col counts, or `ok:false` with an honest reason (no selection / no
   *  engine / nothing on the clipboard). Never throws. */
  pasteAtSelection(
    options?: PasteOptions,
  ): Promise<
    { ok: true; rows: number; cols: number } | { ok: false; message: string }
  >;
  /** Paste special (Excel's Ctrl+Alt+V): whether its options card is open,
   *  and opening / closing it. The card's OK calls `pasteAtSelection` with
   *  the chosen options. */
  pasteSpecialOpen(): boolean;
  openPasteSpecial(): void;
  closePasteSpecial(): void;
  /** The last answer of copy or paste, for the grid panel to show. Copy and
   *  paste are reached from the panel buttons, the grid keys, the in-frame
   *  keys and the commands; a refusal from any of them is posted here, so
   *  the user sees it instead of only the log. Null until one is posted. */
  notice(): SessionNotice | null;
  /** Subscribe to {@link notice}. */
  onNotice(listener: (notice: SessionNotice) => void): { dispose(): void };
  /** S-04 formula bar — the engine's registry-generated function name table
   *  for the autocomplete (constitution §7: the completion names are the
   *  ENGINE's, never a TS list). Cached after the first call (the registry
   *  is build-time fixed). Empty when there is no engine (never throws). */
  functionList(): readonly FunctionEntry[];
  /** The workbook's sheets (`engine.listSheets`), memoised until the next
   *  change signal — the panels read it on every render. Empty when there
   *  is no engine (never throws). */
  sheets(): readonly SheetInfo[];
  /** ADR-012 Tier 1 — undo one step of the in-session journal. An OPEN
   *  cell-edit buffer unwinds first (= cancel, no Operation); then each
   *  call re-enters the previous INPUT of the latest committed cell edit.
   *  Returns false when exhausted (the shell does NOT fall through to the
   *  document stack mid-session). */
  undoCellEdit(): boolean;
  /** ADR-012 Tier 1 — re-apply the next journal entry (false when none). */
  redoCellEdit(): boolean;
  canUndoCellEdit(): boolean;
  canRedoCellEdit(): boolean;
  /** Drop the journal — the modal session boundary (call on exit; Tier 2's
   *  re-lowered batch owns the document grain from there). */
  clearCellEditJournal(): void;
  /** Sort the SELECTED RANGE's rows on the active sheet by `keyCol`
   *  (0-based, relative to the range) — thin glue over `engine.sortRange`
   *  (all sort semantics in Rust, sheet.edit.sort.*). The engine's per-cell
   *  input rewrites journal as ONE grouped ADR-012 step (one Cmd-Z undoes
   *  the whole sort). Returns the honest outcome: `ok: false` carries the
   *  engine's boundary message (e.g. "sort over a spilled region not
   *  supported") for the panel to show. Never throws. */
  sortRange(
    keyCol: number,
    ascending: boolean,
    hasHeader: boolean,
  ): { ok: true } | { ok: false; message: string };
  /** Find every cell matching `needle` — thin glue over `engine.findAll`
   *  (matching/collation decided in Rust, sheet.edit.find.*). `scope`
   *  "sheet" searches the active sheet; "workbook" all sheets. Returns []
   *  when there is no engine or the call fails (never throws). */
  findAll(
    needle: string,
    opts: FindOptions,
    scope: "sheet" | "workbook",
  ): FindMatch[];
  /** Replace every occurrence over the scope — thin glue over
   *  `engine.replaceAll` (input-text splice + re-entry decided in Rust,
   *  sheet.edit.replace.*). The per-cell rewrites journal as ONE grouped
   *  step. Returns the counts (skipped = parse-failed/spill cells the
   *  engine reported, untouched) or the honest error. Never throws. */
  replaceAll(
    needle: string,
    replacement: string,
    opts: FindOptions,
    scope: "sheet" | "workbook",
  ):
    | { occurrences: number; replacedCells: number; skipped: number }
    | { error: string };
  /** Jump to a cell (a find hit): activate its sheet if needed and select
   *  it in the grid (the panel + any in-frame grid re-render). */
  goToCell(sheet: number, row: number, col: number): void;
  /** S-04 — mint a NEW cell style named `name` from the selected cell's
   *  current appearance, over the last-lowered native table. Composes from
   *  existing platform doors (the RFI verdict): read the cell's properties
   *  (B-19 `elementProperties`), `createCellStyle` (selfId-minted — the
   *  null-createdId precedent), `setStyleProperty` to populate it, then
   *  ATTEMPT `setElementProperty{appliedCellStyle}` to apply it back.
   *
   *  The engine applies `appliedCellStyle` on a `tableCell` element (S-04,
   *  probe-verified; the old "wire-shape-only" note in wire.d.ts is stale).
   *  A host can still refuse the apply, so the outcome is reported as
   *  `applied` true/false rather than assumed.
   *
   *  Returns the outcome: the minted style id, the count of captured
   *  properties, and whether the apply-back took. `ok:false` carries the
   *  reason (no lowered table / no selection / mint rejected). Never throws. */
  newCellStyleFromSelection(name: string): Promise<
    | {
        ok: true;
        styleId: string;
        capturedCount: number;
        applied: boolean;
        applyMessage: string | null;
      }
    | { ok: false; message: string }
  >;
  /** ADR 023 — WHAT THE HOST'S CHARACTER/PARAGRAPH PANELS ARE ABOUT
   *  while the `sheet` context is active: the (sheet, A1 range) whose
   *  cell text formatting those panels should show.
   *
   *  Two cases, and the second is the one that makes the panels useful
   *  rather than empty:
   *
   *    · a CELL SELECTION exists → exactly those cells;
   *    · none yet → THE WHOLE RANGE THE ENTERED FRAME PROJECTS. This is
   *      not a fallback, it is the analogue of selecting a text frame
   *      with the selection tool: the panel is about the frame's whole
   *      content, and reports MIXED wherever that content disagrees.
   *
   *  Null when there is no workbook / active sheet / nothing lowered. */
  textSelectionRange(): { sheet: number; range: string } | null;
  /** Re-emit the loaded workbook as XLSX bytes for the exporter
   *  contribution (S-06). Preservation-first (`engine.saveXlsx` — the
   *  lazy-verbatim re-emit, §10.2). Returns the bytes + a suggested file
   *  name, or null when there is no workbook (nothing to export). */
  saveWorkbook(): { bytes: Uint8Array; fileName: string } | null;
  /** Sheet ADR 521 — the workbook as another package kind (`.xlsx` from a
   *  macro workbook leaves the VBA project out; the open workbook keeps
   *  it). Null when there is no workbook or the engine refuses. */
  saveWorkbookAs(
    kind: WorkbookKind,
  ): { bytes: Uint8Array; fileName: string } | null;
  /** Sheet ADR 521 — the active sheet (or `opts.range`) as CSV, UTF-8
   *  encoded, with a suggested `.csv` name. Null when there is no workbook
   *  / sheet or the engine refuses (the reason is logged). */
  exportCsv(
    opts?: CsvExportOptions,
  ): { bytes: Uint8Array; fileName: string } | null;
  /** Sheet ADR 521 — how formulas are shown and typed (R1C1, language);
   *  null when there is no workbook or the engine predates the door. */
  formulaDisplay(): FormulaDisplay | null;
  /** Change the formula display: `r1c1` is kept in the workbook (an edit),
   *  `lang` is a language tag for this session (`"de"`; no table →
   *  English). Whether the engine took it. */
  setFormulaDisplay(opts: { r1c1?: boolean; lang?: string }): boolean;
  /** S-15 — enumerate the governed datasets the platform offers in the
   *  `"dataset"` category (`host.dataProviders.discover`), schema + revision
   *  only, NO rows. The datasets panel lists these so the author can source
   *  a sheet from one. Returns [] when the `dataProviders` surface is absent
   *  or no shared registry is wired (`supports("dataProviders@1")` false) —
   *  the §2.1 graceful-absence posture (paged.data not installed ⇒ no
   *  sources). Never throws. */
  discoverDatasets(): readonly DataProviderInfo[];
  /** S-15 — source the active workbook from a governed dataset: pull the
   *  provider's resolved snapshot (`host.dataProviders.get`), boot a FRESH
   *  EMPTY workbook, and seed sheet 0 (row 0 = the schema field names; rows
   *  1.. = the column-major records). Sets `state.dataSource` to the linked
   *  `(providerId, revision)` and subscribes to `onDidChange` so a later
   *  revision marks the sheet stale (logged "re-source to refresh"; NO
   *  auto-refetch — §1.1 / the RFC). A no-op (logged) when the provider is
   *  gone, the surface is absent, or the engine cannot boot. */
  sourceFromDataset(
    providerId: string,
    opts?: { live?: boolean },
  ): Promise<void>;
  /** PM-0015 step 7 — the tables of the document's data (`host.data`,
   *  `data@1`): empty when no bundle serves them. Never throws. */
  dataTables(): Promise<readonly DataTableInfo[]>;
  /** Open a table of the document's data as the workbook (sheet 0: row 0
   *  the field names, rows 1.. the records) and edit it in place: a
   *  committed body cell of a writable table is written back
   *  (`host.data.write`), and a change made elsewhere re-pulls it. False
   *  (logged) when there is no data service or the table is gone. */
  sourceFromDataTable(table: string): Promise<boolean>;
  /** ADR 323 — the object model's door into the session
   *  (`src/object-model.ts`). Not a panel API. */
  objectBridge(): ObjectBridge;
  /** Write any committed-but-unsaved edits to the container part + blob
   *  NOW (cancelling the pending debounce) and resolve when every queued
   *  write has landed. Edits persist on their own after
   *  [`PERSIST_DEBOUNCE_MS`], on leaving the frame and on `dispose`; this is the explicit door
   *  for a host save. (The plugin contract has no pre-save hook yet —
   *  RFI: a host `onWillSave` would call this.) Never rejects. */
  flushPersist(): Promise<void>;
  /** Keep what the placed tables show in the document (`placements/`), so a
   *  later session can refresh a stale table in place instead of replacing
   *  it. The host's save hook and `dispose` do this; never rejects. */
  flushPlacementRecords(): Promise<void>;
  /** Tear down: flush unsaved edits (the bytes are taken synchronously,
   *  the write completes in the background), free the engine, drop
   *  listeners. */
  dispose(): void;
  /** Counts the workbook's committed edits and loads (the owner of a
   *  detached workbook asks whether it changed). */
  editRevision(): number;
  /** The workbook as XLSX now (the preservation-first save); null without
   *  one. */
  saveXlsx(): Uint8Array | null;
  /** Direct Layout 31.03 — a snapshot's newer revision compared with the
   *  local edits (`snapshot-review.ts`); null without one. */
  reviewSnapshotUpdate(): Promise<SnapshotReview | null>;
  /** Take the newer revision into the snapshot (local edits replaced). */
  applySnapshotUpdate(): Promise<SessionResult>;
  /** Direct Layout 31.01 — the live paginated placements, summarised. */
  placedChains(): ChainPlacementSummary[];

  // ── Wave 4 ──────────────────────────────────────────────────────────

  /** Paginate the active range across the threaded frames of the selected
   *  text frame (or, with none selected, the frame last placed into), live:
   *  a resize of a chain frame re-paginates (debounced) and REPLACES the
   *  tables; workbook edits refresh them too. `repeatHeaderRows` (Wave 6)
   *  repeats that many leading rows at the top of every frame. `frameId`
   *  names a frame of the chain instead (plan G4, the typed `place`). */
  paginateSelection(opts?: {
    repeatHeaderRows?: number;
    frameId?: string;
    /** Plan G4 — several ranges of the active sheet paginated in sequence
     *  (a print area of several areas) instead of the selected range. */
    areas?: readonly string[];
  }): Promise<SessionResult>;
  /** Bring every placed table, chart and paginated chain up to date with
   *  the workbook now (edits schedule this on their own, debounced). */
  refreshPlacements(): Promise<void>;
  /** Let what the pages show of a workbook the document had before (`items`,
   *  or all of it) show this one (sheet ADR 543). One undo step. */
  relinkPlacements(items?: readonly string[]): Promise<Relinked>;
  /** The workbook is the file `name` now: `CELL("filename")` and the exports
   *  say so. No edit. */
  nameWorkbook(name: string): void;
  /** Let the workbook go; none is open after it. */
  closeWorkbook(): void;
  /** Replace the workbook with a new blank one (one sheet, "Book1"). */
  newWorkbook(): Promise<void>;
  /** Import delimited text (CSV/TSV) as a one-sheet workbook. The host
   *  language types numbers and dates; `name`'s extension picks the
   *  delimiter (.tsv → tab), otherwise it is sniffed. */
  importCsv(text: string, name: string): Promise<boolean>;
  /** Sheet ADR 521 — import an OpenDocument spreadsheet (`.ods`, `.ots`) as
   *  a workbook (converted in Rust; saved as `.xlsx`). */
  importOds(bytes: Uint8Array, name: string): Promise<boolean>;
  /** Insert/delete rows or columns at the grid selection (its rows / cols
   *  are the count). Clears the cell-edit journal (its addresses moved). */
  structuralEdit(kind: StructuralEditKind): SessionResult;
  /** The workbook's iteration settings (`<calcPr>`), or null. */
  calcSettings(): CalcSettingsInfo | null;
  /** Toggle iterative calculation (persisted into `<calcPr>`). */
  setIterative(on: boolean): SessionResult;
  /** The workbook content version (bumps on every committed edit) — the
   *  number placed frames' bindings carry. */
  contentVersion(): number;

  // ── Wave 6: formatting & layout ─────────────────────────────────────

  /** What the format verbs act on: the grid selection when there is one,
   *  else the panel's range (which may be a defined name or a table name),
   *  resolved by the engine to its sheet + bounds. */
  formatTarget(): FormatTarget | null;
  /** Apply a partial style to the format target. */
  setStyle(patch: CellStylePatch): SessionResult;
  /** W2.3 — the active sheet's hyperlinks; empty without a workbook. */
  hyperlinks(): HyperlinkInfo[];
  /** W2.3 — link a range of the active sheet (one undo step; the cells take
   *  Excel's Hyperlink style). */
  setHyperlink(range: string, link: HyperlinkSpec): SessionResult;
  /** W2.3 — remove the links touching a range of the active sheet. */
  removeHyperlinks(range: string): SessionResult;
  /** W2.3 — set (add or replace) / delete the note of a cell of the active
   *  sheet (one undo step each). A cell with a threaded comment refuses. */
  setNote(
    row: number,
    col: number,
    text: string,
    author?: string,
  ): SessionResult;
  deleteNote(row: number, col: number): SessionResult;
  /** W2.3 — the active sheet's pictures (drawing pictures and images in
   *  cells) and a picture's bytes. */
  pictures(): PictureInfo[];
  pictureBytes(media: string): Uint8Array | null;
  /** Engine ADR 1037 — straight RGBA pixels through a picture's filter
   *  stack, as the page draws it; null without an engine that can. */
  adjustPicture?(
    rgba: Uint8Array,
    width: number,
    height: number,
    ops: readonly RasterOp[],
  ): Uint8Array | null;
  /** W2.5 — the active sheet's conditional-format rules (highest priority
   *  first); empty without a workbook. */
  cfRules(): CfRuleInfo[];
  /** W2.5 — add / replace / delete / reorder conditional-format rules on
   *  the active sheet; each is one undo step (the Conditional Formatting
   *  dialog drives these). */
  addCfRule(spec: CfRuleSpec): SessionResult;
  updateCfRule(index: number, spec: CfRuleSpec): SessionResult;
  deleteCfRule(index: number): SessionResult;
  reorderCfRules(order: readonly number[]): SessionResult;
  setCfStopIfTrue(index: number, stop: boolean): SessionResult;
  /** Borders on the format target: `all` edges of every cell, the
   *  `outline` of the block, one side of the block, or `none` (every edge
   *  of every cell cleared). */
  setBorders(kind: BorderKind, edge: EdgeStyle): SessionResult;
  /** The full style of the format target's top-left cell. */
  styleAtTarget(): CellStylePatch | null;
  /** Merge the format target (top-left keeps its content). */
  mergeTarget(): SessionResult;
  /** Remove the merges the format target touches. */
  unmergeTarget(): SessionResult;
  /** Width (characters; `null` = default) of the target's columns. */
  setColumnWidth(width: number | null): SessionResult;
  /** Height (points; `null` = default) of the target's rows. */
  setRowHeight(height: number | null): SessionResult;
  /** Freeze the rows above / columns left of the grid selection's anchor
   *  (no selection: the first row); clears an existing freeze. */
  toggleFreeze(): SessionResult;
  /** Sizes, merges and frozen split of the active sheet. */
  layout(): SheetLayoutInfo | null;
  /** The workbook's defined names. */
  names(): NameInfo[];
  /** Define (or redefine) `name` → `refersTo` (default: the format
   *  target); `sheetScoped` makes it local to the active sheet. */
  defineName(
    name: string,
    refersTo?: string,
    sheetScoped?: boolean,
  ): SessionResult;
  /** Delete a defined name (`scope` as `names()` reports it). */
  deleteName(name: string, scope?: number | null): SessionResult;
  /** Place a defined name or a table into a frame (like Lower to frame);
   *  the placement keeps the NAME, so a redefinition moves it. */
  placeName(name: string): Promise<string | null>;

  // ── Wave 5 — editing fundamentals ───────────────────────────────────

  /** The active cell (where typing lands) — the selection's anchor, or
   *  where Tab/Enter walked inside it. Null with no selection. */
  activeCell(): { row: number; col: number } | null;
  /** Select one cell (a click). */
  selectCell(row: number, col: number): void;
  /** Extend the selection from its anchor to `(row, col)` (shift-click,
   *  drag). */
  extendSelection(row: number, col: number): void;
  /** A key on the grid (in-frame or the panel): navigation, editing,
   *  clipboard, fill, clear, find, undo. Whether the grid took it. With
   *  `keep`, an open edit is not entered by a move (the panel asks). */
  handleGridKey(e: KeyLike, keep?: "keepEdit"): boolean;
  /** Do what a key in the grid does (a menu's command). */
  act(action: GridKeyAction): boolean;
  /** K-1 pointer in FRAME-CONTENT coordinates: a press selects (shift
   *  extends) or grabs the fill handle; a move drags; a release ends the
   *  gesture (a fill-handle release fills). Whether the grid took it. */
  pointerDownInFrame(
    contentX: number,
    contentY: number,
    mods?: { shift?: boolean; copy?: boolean; add?: boolean },
  ): boolean;
  /** Every area of the selection: those Ctrl/Cmd-click added, then the
   *  current one. */
  selectionAreas(): GridSelection[];
  /** Where the entered window frame's page window will land when the frame
   *  is left (the same rule leaving applies, `viewToContain`), as sheet
   *  cell ranges — one per frame of a chain. Empty for a frame that is not
   *  a window. The full-screen grid outlines them. */
  pageWindowsOnLeave(): {
    top: number;
    left: number;
    bottom: number;
    right: number;
  }[];
  /** Sheet ADR 532 — the publication preview of the selection: how the
   *  selected cells land in the entered frame when it is left (the page
   *  windows of a window frame, a fitted range's tracks against its box):
   *  which rows and columns print, which overflow the frame. Null when no
   *  placed frame is entered or nothing is selected. */
  publicationPreview(): PublicationPreview | null;
  /** What a press at `(x, y)` would grab: the selection's border (move),
   *  the fill handle, or a cell — for the pointer's cursor. */
  grabAt(contentX: number, contentY: number): "move" | "fill" | "cell" | null;
  pointerMoveInFrame(contentX: number, contentY: number): boolean;
  pointerUpInFrame(contentX: number, contentY: number): boolean;
  /** Scroll the in-frame grid window by rows / columns (never above A1). */
  scrollInFrame(dRows: number, dCols: number): boolean;
  /** A wheel over the entered frame, in content points (x right, y down):
   *  scroll the in-frame grid by whole rows / columns, carrying the
   *  remainder to the next wheel. False (the host pans instead) when no
   *  grid is showing or the window is already at the edge it scrolls
   *  toward. */
  wheelInFrame(dxPt: number, dyPt: number): boolean;
  /** Whether the in-frame grid is showing (a sheet frame is entered). */
  isInFrameActive(): boolean;
  /** The fill handle: fill `target` (which extends the selection in one
   *  direction) as a series. One undo step; `target` becomes the selection. */
  fillSelectionTo(target: GridSelection, series?: boolean): SessionResult;
  /** Cmd+D / Cmd+R: fill down / right from the selection's first row /
   *  column (or the cell above / left of a single row / column). */
  fillDown(): SessionResult;
  fillRight(): SessionResult;
  /** Delete: clear every populated cell of the selection (one undo step). */
  clearSelection(): SessionResult;
  /** Select + reveal the next (or previous) match after the active cell on
   *  the active sheet; remembered for {@link findAgain}. Null when nothing
   *  matches. */
  findNext(
    needle: string,
    opts?: FindOptions,
    backwards?: boolean,
  ): FindMatch | null;
  /** Repeat the last {@link findNext}. */
  findAgain(backwards?: boolean): FindMatch | null;
  /** Ask the grid panel to show its find field (bumps `findRequest`). */
  requestFind(): void;
}
