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

// What a person does to the selected cells at once: clear, fill, move, and
// one entry into all of them. The engine decides what each cell gets; this
// says which cells, and keeps the whole as one undo step.

import type { BundleHost } from "@paged-media/plugin-api";

import type { GridSelection } from "../../sheet-host-model/src";
import type { FormatStep } from "./document-memory";
import type { CellEditRecord, SheetEngine } from "./engine";
import type { SessionResult } from "./session-state";
import { selectionRangeA1 } from "./session-helpers";
import { carriedStep } from "./workbook-steps";

export type Refusal = { ok: false; message: string };

/** What the session tells and does for the operations on its cells. */
export interface CellsDoors {
  log: BundleHost["log"];
  engine(): SheetEngine | null;
  /** The sheet on show. */
  sheet(): number | null;
  selection(): GridSelection | null;
  /** The areas selected beside `selection`. */
  extraAreas(): readonly GridSelection[];
  /** What is being typed goes into its cell first. Why not, when its cell
   *  refuses it: then nothing else may change. */
  settle(): Refusal | null;
  /** Keep a change that was made as one undo step; without `edits` and
   *  `step` the workbook is marked as changed only. */
  keep(edits: readonly CellEditRecord[], step?: FormatStep | null): void;
  changed(): void;
  /** Draw `cells` anew. */
  repaint(cells: readonly CellEditRecord[]): void;
  select(area: GridSelection): void;
}

const refuse = (message: string): Refusal => ({ ok: false, message });
const a1Of = (s: GridSelection) =>
  selectionRangeA1(s.anchorRow, s.anchorCol, s.rows, s.cols);

export type CellChanges = ReturnType<typeof cellChanges>;

export function cellChanges(doors: CellsDoors) {
  const { log } = doors;

  /** Write `targets` (their `nextInput`): ONE write + ONE recalc through
   *  the batch door, whose reply carries every cell's PRIOR input — the
   *  journal's inverse, so nothing is read first. The door refuses the
   *  whole batch on any bad input; then the cells go one by one (prior read
   *  per cell), so a single bad cell is skipped, not the operation.
   *  Returns the written cells with their priors; `journaled: false` when
   *  an engine's reply predates `prevInputs` (written, priors unknown —
   *  journal nothing rather than an undo that restores the wrong text). */
  function writeTargets(
    engine: SheetEngine,
    targets: readonly CellEditRecord[],
    what: string,
  ): { written: CellEditRecord[]; journaled: boolean } {
    if (engine.setCells && targets.length > 0) {
      try {
        const res = engine.setCells(
          targets.map((t) => ({
            sheet: t.sheet,
            row: t.row,
            col: t.col,
            input: t.nextInput,
          })),
        );
        const prev = res.prevInputs;
        if (prev && prev.length === targets.length) {
          return {
            written: targets.map((t, i) => ({ ...t, prevInput: prev[i] })),
            journaled: true,
          };
        }
        log.warn(`${what}: setCells reply has no prevInputs — not journaled`);
        return { written: [...targets], journaled: false };
      } catch (err) {
        log.debug(`${what}: batch write refused — per cell`, err);
      }
    }
    const written: CellEditRecord[] = [];
    for (const t of targets) {
      let prevInput: string;
      try {
        prevInput = engine.getCellInput(t.sheet, t.row, t.col);
        engine.setCell(t.sheet, t.row, t.col, t.nextInput);
      } catch (err) {
        log.warn(`${what}: setCell(${t.sheet},${t.row},${t.col}) failed`, err);
        continue;
      }
      written.push({ ...t, prevInput });
    }
    return { written, journaled: true };
  }

  /** Write `targets` as one undo step and draw them. Returns what was
   *  written. `worth`: the cells worth a place in that step (all). */
  function write(
    engine: SheetEngine,
    targets: readonly CellEditRecord[],
    what: string,
    worth: (cell: CellEditRecord) => boolean = () => true,
  ): CellEditRecord[] {
    const { written, journaled } = writeTargets(engine, targets, what);
    if (journaled) doors.keep(written.filter(worth));
    else doors.changed();
    doors.repaint(written);
    return written;
  }

  /** Fill `target` from `source` through the engine (`series` = the fill
   *  handle; false = fill down / right). One undo step; `select` becomes the
   *  selection. */
  function fill(
    source: GridSelection,
    target: GridSelection,
    series: boolean,
    select: GridSelection,
  ): SessionResult {
    const open = doors.settle();
    if (open) return open;
    const engine = doors.engine();
    const sheet = doors.sheet();
    if (!engine || sheet === null) return refuse("no workbook / sheet");
    if (!engine.fillRange)
      return refuse("engine wasm predates fill_range — rebuild it");
    let res;
    try {
      res = engine.fillRange(sheet, a1Of(source), a1Of(target), series);
    } catch (err) {
      return refuse(err instanceof Error ? err.message : String(err));
    }
    // The formats the fill carried (the engine reports the style ids it
    // swapped) are part of the same step: one Cmd-Z undoes the whole fill.
    doors.keep(res.edits, carriedStep(sheet, res));
    doors.repaint(res.edits);
    doors.select(select);
    return { ok: true };
  }

  return {
    write,
    writeTargets,
    fill,

    /** Cmd+D / Cmd+R: fill the selection from its first row / column (a
     *  one-row / one-column selection takes the cell above / to the left).
     *  A plain repeat — never a series. */
    fillAlong(dir: "down" | "right"): SessionResult {
      const sel = doors.selection();
      if (!sel) return refuse("select the cells to fill");
      const down = dir === "down";
      const span = down ? sel.rows : sel.cols;
      let source: GridSelection;
      let target: GridSelection;
      if (span > 1) {
        source = down ? { ...sel, rows: 1 } : { ...sel, cols: 1 };
        target = sel;
      } else {
        if ((down ? sel.anchorRow : sel.anchorCol) === 0)
          return refuse(
            `nothing ${down ? "above" : "to the left"} to fill from`,
          );
        source = down
          ? { ...sel, anchorRow: sel.anchorRow - 1, rows: 1 }
          : { ...sel, anchorCol: sel.anchorCol - 1, cols: 1 };
        target = down ? { ...source, rows: 2 } : { ...source, cols: 2 };
      }
      return fill(source, target, false, sel);
    },

    /** Delete / Backspace on a selection: clear every populated cell in it
     *  as ONE undo step. */
    clear(): SessionResult {
      const open = doors.settle();
      if (open) return open;
      const engine = doors.engine();
      const sheet = doors.sheet();
      const sel = doors.selection();
      if (!engine || sheet === null) return refuse("no workbook / sheet");
      if (!sel) return refuse("select the cells to clear");
      // Every cell of the selection (every area of it) written "" in ONE
      // batch; the reply's priors say which held something (only those
      // journal).
      const targets: CellEditRecord[] = [];
      for (const area of [...doors.extraAreas(), sel])
        for (let r = 0; r < area.rows; r++)
          for (let c = 0; c < area.cols; c++)
            targets.push({
              sheet,
              row: area.anchorRow + r,
              col: area.anchorCol + c,
              prevInput: "",
              nextInput: "",
            });
      write(engine, targets, "clearSelection", (c) => c.prevInput !== "");
      return { ok: true };
    },

    /** Move (or, with `copy`, copy) the cells of `source` to `target` — one
     *  undo step. A move keeps its formulas as they are; a copy re-addresses
     *  them like a paste. The source cells the target does not cover are
     *  emptied on a move. (Cell formats stay where they are.) */
    move(
      source: GridSelection,
      target: GridSelection,
      copy: boolean,
    ): SessionResult {
      const open = doors.settle();
      if (open) return open;
      const engine = doors.engine();
      const sheet = doors.sheet();
      if (!engine || sheet === null || !engine.getRangeInputs)
        return refuse("open a workbook first");
      let inputs = engine.getRangeInputs(sheet, a1Of(source));
      const dRow = target.anchorRow - source.anchorRow;
      const dCol = target.anchorCol - source.anchorCol;
      if (copy && engine.shiftFormulas) {
        try {
          inputs = engine.shiftFormulas(sheet, inputs, dRow, dCol);
        } catch {
          return refuse("the copy could not adjust its formulas");
        }
      }
      const targets: CellEditRecord[] = [];
      const at = (row: number, col: number, nextInput: string) =>
        targets.push({ sheet, row, col, prevInput: "", nextInput });
      inputs.forEach((row, r) =>
        row.forEach((next, c) =>
          at(target.anchorRow + r, target.anchorCol + c, next),
        ),
      );
      if (!copy) {
        const inTarget = (r: number, c: number) =>
          r >= target.anchorRow &&
          r < target.anchorRow + target.rows &&
          c >= target.anchorCol &&
          c < target.anchorCol + target.cols;
        for (let r = source.anchorRow; r < source.anchorRow + source.rows; r++)
          for (
            let c = source.anchorCol;
            c < source.anchorCol + source.cols;
            c++
          )
            if (!inTarget(r, c)) at(r, c, "");
      }
      write(engine, targets, "moveCells");
      doors.select(target);
      return { ok: true };
    },

    /** Ctrl+Enter: `text` goes into every selected cell. */
    enterAll(text: string): SessionResult {
      const engine = doors.engine();
      const sheet = doors.sheet();
      const sel = doors.selection();
      if (!sel || !engine || sheet === null)
        return refuse("no workbook / sheet");
      const targets: CellEditRecord[] = [];
      const rows = Math.min(sel.rows, 10_000);
      const cols = Math.min(sel.cols, 256);
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
          targets.push({
            sheet,
            row: sel.anchorRow + r,
            col: sel.anchorCol + c,
            prevInput: "",
            nextInput: text,
          });
      write(engine, targets, "commitFill");
      return { ok: true };
    },
  };
}
