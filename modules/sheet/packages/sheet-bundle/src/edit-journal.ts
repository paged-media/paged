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

// The workbook's undo journal: one entry per cell written, format steps
// beside them, grouped into the steps an undo takes back whole. It holds
// what changed and where the undo stands; the session carries a step out.

import type { FormatStep, JournalEntry } from "./document-memory";
import type { CellEditRecord } from "./engine";

/** How much the workbooks kept inside the steps may hold together. Past it
 *  the oldest steps go. */
export const KEPT_WORKBOOKS_BYTES = 128 * 1024 * 1024;

/** The step an undo or a redo takes next, its entries in the order they are
 *  carried out. */
export interface NextStep {
  entries: readonly JournalEntry[];
  /** Call once it is done: the journal stands past it. */
  done(): void;
}

export interface EditJournal {
  /** How many entries are done: 0 when nothing can be undone. */
  readonly cursor: number;
  readonly canRedo: boolean;
  /** Keep a change that was just made as one step. What was undone before it
   *  can no longer be redone. */
  keep(
    edits: readonly CellEditRecord[],
    fmt: FormatStep | null | undefined,
    /** The workbook content version the change made. */
    rev: number,
  ): void;
  next(dir: "undo" | "redo"): NextStep | null;
  /** The content version the step an undo or a redo takes next made. */
  nextRev(dir: "undo" | "redo"): number | undefined;
  clear(): void;
  /** What is set aside with the document, and back. */
  aside(): { journal: JournalEntry[]; cursor: number };
  restore(aside: { journal: JournalEntry[]; cursor: number }): void;
}

export function editJournal(limit = KEPT_WORKBOOKS_BYTES): EditJournal {
  let entries: JournalEntry[] = [];
  let cursor = 0;
  let nextBatch = 1;

  /** Drop the oldest steps while the workbooks kept in them hold too much. */
  function trim(): void {
    const held = entries.map((e) => e.fmt?.bytes ?? 0);
    let total = held.reduce((a, b) => a + b, 0);
    let from = 0;
    while (total > limit) {
      // The newest step stays, however large.
      const batch = entries[from]?.batch;
      let end = from;
      while (end < entries.length && entries[end]!.batch === batch) end += 1;
      if (end >= cursor) break;
      for (; from < end; from++) total -= held[from]!;
    }
    if (from === 0) return;
    entries = entries.slice(from);
    cursor -= from;
  }

  return {
    get cursor() {
      return cursor;
    },
    get canRedo() {
      return cursor < entries.length;
    },

    keep(edits, fmt, rev) {
      if (edits.length === 0 && !fmt) return;
      entries.length = cursor;
      const batch = nextBatch++;
      if (fmt) {
        const at = edits[0] ?? { sheet: 0, row: 0, col: 0 };
        const { sheet, row, col } = at;
        entries.push({ sheet, row, col, prev: "", next: "", batch, rev, fmt });
      }
      for (const { sheet, row, col, prevInput, nextInput } of edits)
        entries.push({
          sheet,
          row,
          col,
          prev: prevInput,
          next: nextInput,
          batch,
          rev,
        });
      cursor = entries.length;
      if (fmt?.bytes !== undefined) trim();
    },

    next(dir) {
      const undo = dir === "undo";
      if (undo ? cursor === 0 : cursor >= entries.length) return null;
      const first = undo ? cursor - 1 : cursor;
      const batch = entries[first]!.batch;
      let last = first;
      const step = undo ? -1 : 1;
      while (batch !== undefined && entries[last + step]?.batch === batch)
        last += step;
      return {
        entries: undo
          ? entries.slice(last, first + 1).reverse()
          : entries.slice(first, last + 1),
        done() {
          cursor = undo ? last : last + 1;
        },
      };
    },

    nextRev(dir) {
      return entries[dir === "undo" ? cursor - 1 : cursor]?.rev;
    },

    clear() {
      entries = [];
      cursor = 0;
    },

    aside: () => ({ journal: entries, cursor }),

    restore(aside) {
      entries = aside.journal;
      cursor = aside.cursor;
      // A later step never joins one that came back.
      for (const e of entries)
        nextBatch = Math.max(nextBatch, (e.batch ?? 0) + 1);
    },
  };
}
