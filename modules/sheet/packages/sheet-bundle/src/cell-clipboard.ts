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

// Copy, cut and paste of cells (K-6 / S-14, sheet ADR 551). Thin glue: the
// engine gives the values as they are shown and types what is pasted, the
// host has the clipboard. What is kept here is where our own cells on the
// clipboard came from: a paste of them carries their formulas, and one of
// cells that were cut empties the place they were cut from.

import type { BundleHost } from "@paged-media/plugin-api";
import { clipboardText } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import {
  MAX_COL,
  MAX_ROW,
  type GridSelection,
} from "../../sheet-host-model/src";
import type { CellChanges, CellsDoors, Refusal } from "./cell-changes";
import { readClipboard } from "./clipboard-read";
import type { CellEditRecord, SheetEngine } from "./engine";
import { maxOf } from "./lists";
import { NOTICES } from "./messages";
import {
  combinePaste,
  selectionRangeA1,
  type PasteOptions,
} from "./session-helpers";

type Moved = { ok: true; rows: number; cols: number } | Refusal;

/** Our own cells on the clipboard: where they came from and what they held. */
interface Taken {
  sheet: number;
  rect: GridSelection;
  displays: string[][];
  inputs: string[][];
  /** They were cut, and nothing has changed since. */
  cut: boolean;
}

export interface CellClipboard {
  copy(): Promise<Moved>;
  cut(): Promise<Moved>;
  paste(options?: PasteOptions): Promise<Moved>;
  /** The cells that were cut stay where they are: something changed, or the
   *  person pressed Escape. Whether any were waiting to be moved. */
  keepCut(): boolean;
}

const refuse = (message: string): Refusal => ({ ok: false, message });

const transposed = (g: string[][]) => {
  const w = maxOf(g.map((r) => r.length));
  return Array.from({ length: w }, (_, c) => g.map((r) => r[c] ?? ""));
};

export function cellClipboard(
  host: BundleHost,
  doors: CellsDoors,
  cells: Pick<CellChanges, "write">,
  /** Put a picture on the cells; null where pictures have no place. */
  addPicture: (bytes: Uint8Array) => boolean | null,
): CellClipboard {
  let taken: Taken | null = null;

  async function copy(cut = false): Promise<Moved> {
    const open = doors.settle();
    if (open) return open;
    const engine = doors.engine();
    const sheet = doors.sheet();
    if (!engine || sheet === null) return refuse("open a workbook first");
    const sel = doors.selection();
    if (!sel) return refuse("select a range to copy");
    // Excel: a copy takes one range, not several separate areas.
    if (doors.extraAreas().length > 0)
      return refuse("this can't be done with several separate areas selected");
    const range = selectionRangeA1(
      sel.anchorRow,
      sel.anchorCol,
      sel.rows,
      sel.cols,
    );
    let displays: string[][];
    try {
      displays = engine.getRangeValues(sheet, range);
    } catch (err) {
      host.log.warn("copySelection: range read failed", err);
      return refuse(err instanceof Error ? err.message : String(err));
    }
    if (displays.length === 0) return refuse("the selection is empty");
    taken = null;
    try {
      const inputs = engine.getRangeInputs?.(sheet, range);
      if (inputs) taken = { sheet, rect: { ...sel }, displays, inputs, cut };
    } catch (err) {
      host.log.debug("copySelection: no inputs (values only)", err);
    }
    try {
      await host.clipboard.write({
        text: clipboardText(displays),
        tabular: { rows: displays },
      });
    } catch (err) {
      // The SDK door already swallows a platform refusal; a throw here would
      // be a gate/contract error.
      taken = null;
      host.log.warn("copySelection: clipboard write failed", err);
      return refuse(err instanceof Error ? err.message : String(err));
    }
    return { ok: true, rows: displays.length, cols: displays[0]?.length ?? 0 };
  }

  /** What `block` puts at `(top, left)` of `sheet`: our own formulas
   *  re-addressed for the paste. Throws what the engine throws. */
  function landed(
    engine: SheetEngine,
    sheet: number,
    block: string[][],
    from: GridSelection | null,
    turned: boolean,
    top: number,
    left: number,
  ): string[][] {
    if (!from) return block;
    if (!turned)
      return engine.shiftFormulas!(
        sheet,
        block,
        top - from.anchorRow,
        left - from.anchorCol,
      );
    // Transposed: each source cell moves by its own offset, so each formula
    // is re-addressed alone. Block cell (r, c) came from source cell (c, r).
    return block.map((row, r) =>
      row.map((input, c) => {
        if (!input.startsWith("=")) return input;
        const dRow = top + r - (from.anchorRow + c);
        const dCol = left + c - (from.anchorCol + r);
        return (
          engine.shiftFormulas!(sheet, [[input]], dRow, dCol)[0]?.[0] ?? input
        );
      }),
    );
  }

  async function paste(options: PasteOptions = {}): Promise<Moved> {
    const open = doors.settle();
    if (open) return open;
    const engine = doors.engine();
    const sheet = doors.sheet();
    if (!engine || sheet === null) return refuse("open a workbook first");
    const sel = doors.selection();
    if (!sel) return refuse("select a cell to paste at");
    const found = await readClipboard(host);
    if (doors.engine() !== engine) return refuse("open a workbook first");
    if (found.kind === "none") return refuse(found.message);
    // A picture goes on the cells of a worksheet, selected as a new one is.
    if (found.kind === "picture") {
      const added = addPicture(found.bytes);
      if (added === null) return refuse(t(NOTICES.pictureNotPasted));
      return added ? { ok: true, rows: 0, cols: 0 } : refuse("");
    }
    // Our own cells still on the clipboard (the same texts): their INPUTS are
    // pasted. Anything else is text the engine types per cell.
    const own: Taken | null =
      taken &&
      engine.shiftFormulas &&
      JSON.stringify(taken.displays) === JSON.stringify(found.rows)
        ? taken
        : null;
    const what = options.what ?? "all";
    const op = options.operation ?? "none";
    const turned = !!options.transpose;
    // Cells that were cut are moved, whole: Excel offers no Paste Special.
    const special = what !== "all" || op !== "none" || turned;
    const moving = own?.cut ? own : null;
    if (moving && (special || options.skipBlanks))
      return refuse(t(NOTICES.cutIsMoved));
    const decimal = engine.decimalSign?.();
    const useInputs = own !== null && what !== "values";
    const raw = useInputs ? own.inputs : found.rows;
    const block = turned ? transposed(raw) : raw;
    const bRows = block.length;
    const bCols = maxOf(block.map((r) => r.length));
    // A selection that is a whole multiple of the block tiles it (copy one
    // cell, select a column, paste).
    const tile =
      sel.rows % bRows === 0 &&
      sel.cols % bCols === 0 &&
      (sel.rows > bRows || sel.cols > bCols);
    const area: GridSelection = tile
      ? { ...sel }
      : { ...sel, rows: bRows, cols: bCols };
    if (
      area.anchorRow + area.rows - 1 > MAX_ROW ||
      area.anchorCol + area.cols - 1 > MAX_COL
    )
      return refuse(t(NOTICES.pastTheSheet));
    const targets: CellEditRecord[] = [];
    for (let tr = 0; tr < area.rows; tr += bRows) {
      for (let tc = 0; tc < area.cols; tc += bCols) {
        const top = area.anchorRow + tr;
        const left = area.anchorCol + tc;
        let rows: string[][];
        try {
          const from = useInputs ? own.rect : null;
          rows = landed(engine, sheet, block, from, turned, top, left);
        } catch (err) {
          host.log.warn("pasteAtSelection: formula adjust failed", err);
          return refuse("the paste could not adjust its formulas");
        }
        rows.forEach((row, r) =>
          row.forEach((next, c) => {
            if (options.skipBlanks && next === "") return;
            let input: string | null = next;
            if (op !== "none") {
              const dst = engine.getCellInput(sheet, top + r, left + c);
              input = combinePaste(dst, next, op, decimal);
              if (input === null) return;
            }
            targets.push({
              sheet,
              row: top + r,
              col: left + c,
              prevInput: "",
              nextInput: input,
            });
          }),
        );
      }
    }
    // Cells that were cut leave their place, in the same undo step.
    if (moving) targets.push(...leaving(moving, sheet, area));
    const edits = cells.write(engine, targets, "pasteAtSelection");
    if (edits.length === 0) return refuse("the paste wrote no cells");
    if (moving) taken = null;
    // The pasted cells become the selection.
    if (area.rows > 1 || area.cols > 1) doors.select(area);
    return { ok: true, rows: area.rows, cols: area.cols };
  }

  return {
    copy: () => copy(),
    cut: () => copy(true),
    paste,
    keepCut() {
      if (!taken?.cut) return false;
      taken.cut = false;
      return true;
    },
  };
}

/** The cells a cut empties: where they were, less what the paste covers. */
function leaving(
  from: Taken,
  sheet: number,
  area: GridSelection,
): CellEditRecord[] {
  const { rect } = from;
  const covered = (r: number, c: number) =>
    from.sheet === sheet &&
    r >= area.anchorRow &&
    r < area.anchorRow + area.rows &&
    c >= area.anchorCol &&
    c < area.anchorCol + area.cols;
  const out: CellEditRecord[] = [];
  for (let r = rect.anchorRow; r < rect.anchorRow + rect.rows; r++)
    for (let c = rect.anchorCol; c < rect.anchorCol + rect.cols; c++)
      if (!covered(r, c))
        out.push({
          sheet: from.sheet,
          row: r,
          col: c,
          prevInput: "",
          nextInput: "",
        });
  return out;
}
