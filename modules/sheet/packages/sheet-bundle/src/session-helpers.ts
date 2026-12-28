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
// The session's pure helpers (moved out of session.ts, which re-exports
// them): the provider-cell transport, A1 naming of a selection, paste
// special's combination, the TSV clipboard fallback, the change regions of
// a set of cells, style-entry reads and the next-frame scheduler.

import { a1OfCell, a1OfRange, columnLetters } from "../../sheet-host-model/src";

import type { CellRegion } from "./session";

/** S-15 — coerce one provider cell value to the string the engine's
 *  `setCell` ingests (it parses the input back to a typed value in Rust —
 *  §3: no spreadsheet semantics in TS, this is pure transport).
 *
 *  CONTRACT NOTE (forward-compatible): the data-provider RFC's
 *  `ProviderRecordSet.columns[c][r]` cell MAY arrive as a PLAIN JS value
 *  (`string | number | boolean | null`) OR as the data engine's TAGGED form
 *  `{ t: "text"|"number"|"bool"|"date"|"datetime"|"null"|…, v }`. The
 *  contract (`plugin-api`) does not yet standardize which — a follow-up
 *  should pin one encoding. We handle BOTH defensively: an object carrying
 *  a `t`/`v` tag uses its `v`; anything else is used directly. `null` /
 *  `undefined` (and a null tag's value) lower to "" (a blank cell). */
export function cellToString(value: unknown): string {
  // Tagged form `{ t, v }` from the data engine — unwrap to the value.
  if (
    typeof value === "object" &&
    value !== null &&
    "t" in value &&
    "v" in value
  ) {
    return cellToString((value as { v: unknown }).v);
  }
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value);
}

/** Default the range to the whole used extent of a sheet (A1 to the
 *  bottom-right used cell). Pure A1 formatting — NOT spreadsheet
 *  semantics (the engine decided the extent; this only names it). */
export function usedRangeA1(rows: number, cols: number): string {
  if (rows <= 0 || cols <= 0) return "A1";
  return `A1:${a1OfCell(rows - 1, cols - 1)}`;
}

/** 0-based column index → A1 column letters (0→A, 25→Z, 26→AA): the
 *  sheet packages' one `columnLetters`, under the name the panels use. */
export const columnLabel = columnLetters;

/** K-6 — the A1 range string for a grid selection rectangle (anchor +
 *  span). Pure A1 formatting (NOT spreadsheet semantics — the engine reads
 *  + validates the range). A 1×1 selection yields a single-cell range. */
export function selectionRangeA1(
  anchorRow: number,
  anchorCol: number,
  rows: number,
  cols: number,
): string {
  if (rows <= 1 && cols <= 1) return a1OfCell(anchorRow, anchorCol);
  return a1OfRange(
    anchorRow,
    anchorCol,
    anchorRow + rows - 1,
    anchorCol + cols - 1,
  );
}

/** Paste special's options (Excel's dialog). `"all"` and `"formulas"` both
 *  paste inputs (formulas re-addressed) — the clipboard carries no formats
 *  yet; `"values"` pastes what the cells show. `operation` combines a
 *  numeric source with the target (an empty target counts as 0, a target
 *  formula is wrapped); text sources leave the target alone. */
export interface PasteOptions {
  what?: "all" | "formulas" | "values";
  transpose?: boolean;
  skipBlanks?: boolean;
  operation?: "none" | "add" | "subtract" | "multiply" | "divide";
}

/** Combine a paste `src` input with the target's `dst` input (paste special
 *  operations). Null: leave the target as it is. */
export function combinePaste(
  dst: string,
  src: string,
  op: NonNullable<PasteOptions["operation"]>,
): string | null {
  if (op === "none") return src;
  const num = (t: string) => {
    const v = t.trim();
    if (v === "") return 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const s = num(src);
  if (s === null || src.startsWith("=")) return null;
  if (dst.startsWith("=")) {
    const sign = { add: "+", subtract: "-", multiply: "*", divide: "/" }[op];
    return `=(${dst.slice(1)})${sign}${s}`;
  }
  const d = num(dst);
  if (d === null) return null;
  const r =
    op === "add"
      ? d + s
      : op === "subtract"
        ? d - s
        : op === "multiply"
          ? d * s
          : s === 0
            ? null
            : d / s;
  if (r === null) return "#DIV/0!";
  return String(r);
}

/** K-6 — parse a TSV `text` clipboard half into a rectangular grid (the
 *  fallback when the platform offered no rich `tabular`). Tabs split cells,
 *  newlines split rows; CRLF tolerated; a single trailing newline dropped
 *  (so a copied range doesn't gain a blank row). Pure transport — never
 *  spreadsheet semantics. */
export function tsvToRows(text: string): string[][] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const body = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  if (body === "") return [];
  return body.split("\n").map((line) => line.split("\t"));
}

/** The regions (one bounding box per sheet) covering `cells`. */
export function regionsOf(
  cells: readonly { sheet: number; row: number; col: number }[],
): CellRegion[] {
  const bySheet = new Map<number, CellRegion>();
  for (const { sheet, row, col } of cells) {
    const r = bySheet.get(sheet);
    if (!r) {
      bySheet.set(sheet, {
        sheet,
        firstRow: row,
        firstCol: col,
        lastRow: row,
        lastCol: col,
      });
      continue;
    }
    r.firstRow = Math.min(r.firstRow, row);
    r.firstCol = Math.min(r.firstCol, col);
    r.lastRow = Math.max(r.lastRow, row);
    r.lastCol = Math.max(r.lastCol, col);
  }
  return [...bySheet.values()];
}

/** A style property entry's text (an unset entry reads as "" or null). */
export function styleEntryText(v: unknown): string | null {
  const raw =
    v && typeof v === "object" && "value" in v
      ? (v as { value: unknown }).value
      : null;
  return raw === null || raw === undefined || raw === "" ? null : String(raw);
}

/** A style property entry's number, or null. */
export function styleEntryNum(v: unknown): number | null {
  const t = styleEntryText(v);
  const n = t === null ? NaN : Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Run `cb` at the next animation frame — or, with no
 *  `requestAnimationFrame` (a worker, the headless host), after the
 *  current microtask turn. A hidden tab never fires rAF, so a timeout
 *  races it: the work still lands, just not frame-aligned. */
export function nextFrame(cb: () => void): void {
  const raf = (
    globalThis as { requestAnimationFrame?: (f: () => void) => unknown }
  ).requestAnimationFrame;
  if (typeof raf !== "function") {
    queueMicrotask(cb);
    return;
  }
  let ran = false;
  const once = () => {
    if (ran) return;
    ran = true;
    cb();
  };
  raf(once);
  setTimeout(once, 100);
}

/** The IDML styles un-styled story text falls back to: the basic
 *  paragraph style, else the root "no paragraph style". */
export const BASIC_PARAGRAPH_STYLES = [
  "ParagraphStyle/$ID/NormalParagraphStyle",
  "ParagraphStyle/$ID/[No paragraph style]",
];

/** The methods that replace the workbook. */
export const REPLACES = [
  "import",
  "importCsv",
  "importOds",
  "newWorkbook",
  "sourceFromDataset",
  "sourceFromDataTable",
] as const;

/** A one-line answer for the user (`WorkbookSession.notice`). */
export interface SessionNotice {
  text: string;
  tone: "ok" | "error";
  /** Bumps on every post, so the same text posted twice still re-shows. */
  seq: number;
}
