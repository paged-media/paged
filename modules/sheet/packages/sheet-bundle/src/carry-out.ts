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

// One step of the undo journal, written into the engine.

import type { BundleHost } from "@paged-media/plugin-api";

import type { FormatStep, JournalEntry } from "./document-memory";
import type { SheetEngine } from "./engine";

/** Un/re-apply the `entries` of one step through one batch write when the
 *  engine has the door, else cell by cell with `write`. Says how far it
 *  came: a step that fails half way has changed the workbook. */
export function carryOut(
  engine: SheetEngine,
  entries: readonly JournalEntry[],
  dir: "undo" | "redo",
  write: (
    engine: SheetEngine,
    sheet: number,
    row: number,
    col: number,
    input: string,
  ) => unknown,
  log: Pick<BundleHost["log"], "debug" | "error">,
): "all" | "part" | "nothing" {
  const undo = dir === "undo";
  let wrote = false;
  const stopped = () => (wrote ? "part" : "nothing");
  // Format steps run in journal order (reversed for undo), before the
  // cell writes on undo (a merge's anchor must be unmerged before its
  // cleared cells get their inputs back) and after them on redo, unless the
  // step says otherwise.
  const isEarly = (fmt: FormatStep) =>
    undo ? !fmt.undoAfterCells : !!fmt.redoBeforeCells;
  const runSteps = (early: boolean): boolean => {
    for (const { fmt } of entries) {
      if (!fmt || isEarly(fmt) !== early) continue;
      // A step is several writes: one that throws may have made some.
      wrote = true;
      try {
        if (undo) fmt.undo(engine);
        else fmt.redo(engine);
      } catch (err) {
        log.error(`${dir}: format step failed`, err);
        return false;
      }
    }
    return true;
  };
  if (!runSteps(true)) return stopped();
  const writes = entries
    .filter((e) => !e.fmt)
    .map(({ sheet, row, col, prev, next }) => ({
      sheet,
      row,
      col,
      input: undo ? prev : next,
    }));
  let done = writes.length === 0;
  if (!done && engine.setCells && writes.length > 1) {
    try {
      engine.setCells(writes);
      done = wrote = true;
    } catch (err) {
      log.debug(`${dir}: batch write refused, cell by cell`, err);
    }
  }
  if (!done) {
    for (const w of writes) {
      try {
        write(engine, w.sheet, w.row, w.col, w.input);
        wrote = true;
      } catch (err) {
        log.error(`${dir}: engine write failed`, err);
        return stopped();
      }
    }
  }
  return runSteps(false) ? "all" : stopped();
}
