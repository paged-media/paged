import { fnv1a32Hex } from "@paged-media/helpers";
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

// The binding: what makes a frame a SHEET frame. A small JSON envelope on the
// item under this plugin's metadata key (spec §8.2), which round-trips IDML
// as a label, so it survives a pass through InDesign without the plugin. The
// page modules write it (`sheet_file::page::binding`, sheet ADR 537); this
// reads it back, the two held together by `test/binding-corpus.json`.

/** This plugin's metadata namespace — MUST equal the host's derived key
 *  (`x-paged:<manifest.id>`, id `media.paged.sheet`). The host gate
 *  rejects any other key, so a drift here fails loudly, not silently
 *  (the plugin-web METADATA_KEY precedent). */
export const BINDING_KEY = "x-paged:media.paged.sheet";

/** The current binding envelope version. Migrations are plugin-owned
 *  (PluginMetadataEnvelope.v semantics, host.ts §PluginMetadataEnvelope).
 *  v2 (ADR 510) adds the frame's view, print options, frozen split and
 *  sizing; a v1 envelope is read as v2 with its range locked, so a frame
 *  placed before keeps exactly what it shows. */
export const BINDING_VERSION = 2;

/** Where the frame's window starts and whether scrolling may move it. */
export interface FrameView {
  /** The first scrolled cell the frame shows, A1 (e.g. `"C14"`). */
  topLeft: string;
  /** When true, leaving the frame snaps back to `topLeft` whatever the user
   *  scrolled to while editing. */
  lock: boolean;
}

/** What the page shows besides the cells. Off by default, as Excel prints. */
export interface FramePrint {
  headings: boolean;
  gridlines: boolean;
}

/** How the page table's columns are sized: `"window"` uses the sheet's own
 *  column widths and shows the window that fits the frame (ADR 510);
 *  `"fit"` is the earlier behaviour, a fixed range with text-measured
 *  widths; `"flow"` is a fixed range with the window's look that goes on
 *  over pages the engine adds (ADR 536). */
export type FrameSizing = "window" | "fit" | "flow";

/** What a native placed table needs to be found and refreshed by a LATER
 *  session (Wave 9): the story and table it lives in, a hash of the content
 *  it shows (so a session can tell whether the page is current) and the
 *  column widths it was sized with. Additive inside the v1 envelope: an
 *  older binding simply has none. */
export interface TableRecord {
  /** The table's story and id. ABSENT on a table placed in ONE batch (core
   *  66 in-batch handles): the binding rides the batch that mints them and a
   *  `$h:` reference is never rewritten inside a metadata VALUE, so a later
   *  session reads them off the page instead (the frame's story; the table
   *  under its first cell). The first refresh re-stamps them. Both or
   *  neither. */
  storyId?: string;
  tableId?: string;
  /** {@link contentHash} of the LoweredContent the table shows. */
  hash: string;
  /** The column widths (pt) the table carries. */
  widths: number[];
  /** The mark of the items drawn with the table, which carry it too. */
  drawn?: string;
}

/** The binding payload: which sheet + range the frame projects, and the
 *  workbook content version it was lowered from (so a stale frame can be
 *  detected and re-lowered). Plain JSON — it is the `data` of the
 *  metadata envelope. */
export interface BindingData {
  /** The bound worksheet name (the user-facing tab name). */
  sheet: string;
  /** Which of the document's workbooks it shows (sheet ADR 543): absent for
   *  the first, a number for one that took another's place. */
  workbook?: number;
  /** The bound A1 range (e.g. `"A1:D20"`). Resolved + validated in Rust;
   *  carried here as the opaque string the engine round-trips. */
  range: string;
  /** The workbook content version this lowered output reflects. */
  contentVersion: number;
  /** The native table this frame holds (Wave 9; absent on the tab-text
   *  lane and on bindings written before it). */
  table?: TableRecord;
  /** The frame's window (v2). */
  view: FrameView;
  /** Headings and gridlines on the page (v2). */
  print: FramePrint;
  /** Leading rows / columns held fixed in this frame (v2); absent = the
   *  workbook's own split. */
  freeze?: { rows: number; cols: number };
  /** Column sizing (v2). */
  sizing: FrameSizing;
  /** A placed chart's box on its page, `[top, left, bottom, right]` (pt):
   *  where a later session redraws it and the size it is drawn at. Absent on
   *  a table frame and on charts placed before it was recorded. */
  box?: [number, number, number, number];
  /** A placed chart's ART when it was drawn: the page-space outline of the
   *  element that carries this binding, `[top, left, bottom, right]` (pt).
   *  A later session compares it with where that element stands now to
   *  follow a chart moved (or scaled) on the page. Absent on charts drawn
   *  before it was recorded. */
  art?: [number, number, number, number];
  /** A range paginated across a frame chain (ADR 522 amendment): on the
   *  chain's first frame, what a later session needs to find the chain
   *  again and keep it live. Absent on every other placement. */
  chain?: ChainRecord;
}

/** One table of a paginated chain, in story order: its id, a hash of the
 *  content it shows and the widths it was sized with. */
export interface ChainTableRecord {
  tableId: string;
  hash: string;
  widths: number[];
}

/** What a paginated chain records on its first frame: the areas paginated
 *  in sequence (a print area of several ranges; absent for one range, which
 *  is the binding's `range`), the rows repeated on every frame, and the
 *  tables the last pass left, in story order. */
export interface ChainRecord {
  areas?: string[];
  repeatHeaderRows: number;
  tables: ChainTableRecord[];
}

/** The envelope on the page item. */
export interface Binding {
  v: typeof BINDING_VERSION;
  data: BindingData;
}

/** The top-left cell of an A1 range (`"B2:D9"` -> `"B2"`, `"C3"` -> `"C3"`),
 *  upper-cased, without sheet prefix or `$`. */
export function rangeTopLeft(range: string): string {
  const bang = range.lastIndexOf("!");
  const body = bang >= 0 ? range.slice(bang + 1) : range;
  return (body.split(":")[0] ?? "A1").replaceAll("$", "").toUpperCase() || "A1";
}

export { cellOfA1 } from "./a1";

/** A short, stable hash of a value's JSON (FNV-1a, 32-bit, hex) — what a
 *  table record compares to tell whether the page shows the content the
 *  workbook lowers to now. Not cryptographic: it guards a refresh, it does
 *  not authenticate anything. */
export function contentHash(value: unknown): string {
  return fnv1a32Hex(JSON.stringify(value) ?? "");
}

/** Defensive parse of a {@link TableRecord}; null unless well-formed. */
function parseTableRecord(input: unknown): TableRecord | null {
  if (typeof input !== "object" || input === null) return null;
  const t = input as Record<string, unknown>;
  const ids = t.storyId !== undefined || t.tableId !== undefined;
  if (ids && (typeof t.storyId !== "string" || typeof t.tableId !== "string"))
    return null;
  if (typeof t.hash !== "string") return null;
  if (
    !Array.isArray(t.widths) ||
    !t.widths.every((w) => typeof w === "number" && Number.isFinite(w))
  ) {
    return null;
  }
  return {
    ...(ids
      ? { storyId: t.storyId as string, tableId: t.tableId as string }
      : {}),
    hash: t.hash,
    widths: [...(t.widths as number[])],
    ...(typeof t.drawn === "string" ? { drawn: t.drawn } : {}),
  };
}

/** Defensive parse: accept only a well-formed binding envelope, else
 *  `null`. Never throws on garbage — a foreign / corrupt / older-shape
 *  metadata blob must degrade to "not a sheet frame", not crash the
 *  panel (the same robustness rule web-model's linter follows). */
export function parseBinding(input: unknown): Binding | null {
  if (typeof input !== "object" || input === null) return null;
  const env = input as { v?: unknown; data?: unknown };
  if (env.v !== 1 && env.v !== BINDING_VERSION) return null;
  if (typeof env.data !== "object" || env.data === null) return null;
  const d = env.data as {
    sheet?: unknown;
    range?: unknown;
    contentVersion?: unknown;
    table?: unknown;
  };
  if (typeof d.sheet !== "string") return null;
  if (typeof d.range !== "string") return null;
  if (
    typeof d.contentVersion !== "number" ||
    !Number.isFinite(d.contentVersion)
  )
    return null;
  // A malformed part is dropped, never the binding. A v1 envelope is a fixed
  // range with measured widths, locked: its frame keeps exactly what it
  // shows until the user unlocks it.
  const v2: Record<string, unknown> =
    env.v === 1 ? {} : (env.data as Record<string, unknown>);
  const table = d.table === undefined ? null : parseTableRecord(d.table);
  const view = parseView(v2.view);
  const print = parsePrint(v2.print);
  const freeze = parseFreeze(v2.freeze);
  const box = parseBox(v2.box);
  const art = parseBox(v2.art);
  const chain = parseChain(v2.chain);
  const workbook = v2.workbook;
  return {
    v: BINDING_VERSION,
    data: {
      sheet: d.sheet,
      range: d.range,
      ...(typeof workbook === "number" &&
      Number.isInteger(workbook) &&
      workbook > 1
        ? { workbook }
        : {}),
      contentVersion: d.contentVersion,
      ...(table ? { table } : {}),
      view: {
        topLeft: view.topLeft ?? rangeTopLeft(d.range),
        lock: view.lock ?? env.v === 1,
      },
      print: {
        headings: print.headings ?? false,
        gridlines: print.gridlines ?? false,
      },
      ...(freeze ? { freeze } : {}),
      sizing:
        v2.sizing === "window" || v2.sizing === "flow" ? v2.sizing : "fit",
      ...(box ? { box } : {}),
      ...(art ? { art } : {}),
      ...(chain ? { chain } : {}),
    },
  };
}

const A1_CELL = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/;

function parseView(input: unknown): Partial<FrameView> {
  if (typeof input !== "object" || input === null) return {};
  const v = input as Record<string, unknown>;
  const out: Partial<FrameView> = {};
  if (typeof v.topLeft === "string" && A1_CELL.test(v.topLeft))
    out.topLeft = v.topLeft;
  if (typeof v.lock === "boolean") out.lock = v.lock;
  return out;
}

function parsePrint(input: unknown): Partial<FramePrint> {
  if (typeof input !== "object" || input === null) return {};
  const p = input as Record<string, unknown>;
  const out: Partial<FramePrint> = {};
  if (typeof p.headings === "boolean") out.headings = p.headings;
  if (typeof p.gridlines === "boolean") out.gridlines = p.gridlines;
  return out;
}

function parseBox(
  input: unknown,
): [number, number, number, number] | undefined {
  return Array.isArray(input) &&
    input.length === 4 &&
    input.every((n) => typeof n === "number" && Number.isFinite(n))
    ? (input as [number, number, number, number])
    : undefined;
}

function parseChain(input: unknown): ChainRecord | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const c = input as Record<string, unknown>;
  const rows = c.repeatHeaderRows;
  if (typeof rows !== "number" || !Number.isInteger(rows) || rows < 0)
    return undefined;
  if (!Array.isArray(c.tables)) return undefined;
  const tables: ChainTableRecord[] = [];
  for (const t of c.tables as unknown[]) {
    if (typeof t !== "object" || t === null) return undefined;
    const r = t as Record<string, unknown>;
    if (typeof r.tableId !== "string" || typeof r.hash !== "string")
      return undefined;
    if (
      !Array.isArray(r.widths) ||
      !r.widths.every((w) => typeof w === "number" && Number.isFinite(w))
    )
      return undefined;
    tables.push({
      tableId: r.tableId,
      hash: r.hash,
      widths: [...(r.widths as number[])],
    });
  }
  const areas =
    Array.isArray(c.areas) && c.areas.every((a) => typeof a === "string")
      ? [...(c.areas as string[])]
      : undefined;
  return { ...(areas ? { areas } : {}), repeatHeaderRows: rows, tables };
}

function parseFreeze(
  input: unknown,
): { rows: number; cols: number } | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const f = input as Record<string, unknown>;
  const ok = (n: unknown) =>
    typeof n === "number" && Number.isInteger(n) && n >= 0;
  return ok(f.rows) && ok(f.cols)
    ? { rows: f.rows as number, cols: f.cols as number }
    : undefined;
}
