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

// A change that moves cells, sheets or objects, as one step of the undo
// journal (sheet ADR 545). Cell by cell nothing could take it back: the
// workbook before it is kept as a version, the one after it once it is
// undone, and a step puts either back. Only a workbook that is a document of
// its own has such steps: one placed in a document has that document's
// history, which keeps its versions (sheet ADR 539).

import type { GridSelection } from "../../sheet-host-model/src";

import type { FormatStep } from "./document-memory";
import type { Restyle, SheetEngine } from "./engine";
import type { TextMoves } from "./engine-files";
import type { SheetVersion } from "./engine-objects";
import { selectionRangeA1 } from "./session-helpers";

/** Where the person was in the workbook. */
export interface Place {
  activeSheet: number | null;
  gridSelection: GridSelection | null;
}

export interface WholeBook {
  name(): string;
  place(): Place;
  /** Put a version's workbook in the engine, the person at `place`. Throws
   *  when it cannot be read. */
  put(version: SheetVersion, place: Place): void;
}

/** What changes the workbook as a whole, while it is being made. */
export interface WholeChange {
  /** The change is made: its step. */
  step(): FormatStep;
  /** It failed halfway: the workbook as it was. */
  back(): void;
}

/** Keep the workbook as it is before a change; null for an engine that
 *  keeps no versions. */
export function wholeChange(
  engine: SheetEngine,
  book: WholeBook,
): WholeChange | null {
  if (!engine.versionSave || !engine.versionRestore) return null;
  const now = () => ({
    version: engine.versionSave!(book.name()),
    place: book.place(),
    // What a workbook file does not hold of the CSV file it was read from.
    file: engine.delimitedSource?.(),
  });
  const put = (to: ReturnType<typeof now>) => {
    book.put(to.version, to.place);
    if (to.file !== undefined) engine.setDelimitedSource!(to.file);
  };
  const held = (v: ReturnType<typeof now> | null) =>
    v ? v.version.xlsx.length + (v.file?.length ?? 0) : 0;
  const before = now();
  return {
    back: () => put(before),
    step() {
      let after: ReturnType<typeof now> | null = null;
      return {
        get bytes() {
          return held(before) + held(after);
        },
        undo() {
          after ??= now();
          put(before);
        },
        redo() {
          if (after) put(after);
        },
      };
    },
  };
}

/** A change that has an inverse of its own (a sheet added, a sheet's name),
 *  which also takes the person back to where they were. */
export function placedStep(
  book: Pick<WholeBook, "place"> & { go(place: Place): void },
  inverse: Pick<FormatStep, "undo" | "redo">,
): { step(): FormatStep } {
  const before = book.place();
  return {
    step() {
      let after: Place | null = null;
      return {
        undo(engine) {
          after = book.place();
          inverse.undo(engine);
          book.go(before);
        },
        redo(engine) {
          inverse.redo(engine);
          if (after) book.go(after);
        },
      };
    },
  };
}

/** The step of what a sort or a fill on `sheet` changed beside the inputs:
 *  the styles it swapped, and the texts of a CSV file that went along. */
export function carriedStep(
  sheet: number,
  res: {
    styles?: { range: string; before: number[]; after: number[] };
    texts?: TextMoves;
  },
): FormatStep | null {
  const { styles, texts } = res;
  if (!styles && !texts) return null;
  const put = (e: SheetEngine, which: "before" | "after") => {
    if (styles) e.setStyleIds?.(sheet, styles.range, styles[which]);
    if (texts) e.moveTexts?.(texts, which === "before");
  };
  return {
    undo: (e) => put(e, "before"),
    redo: (e) => put(e, "after"),
    redoBeforeCells: true,
  };
}

/** The format step of a typed entry's restyle: each cell's style id
 *  before / after (one-cell `setStyleIds` writes). Undone after the cell
 *  writes, so the prior style wins over what re-typing the prior input
 *  implies. */
export function restyleStep(restyled: readonly Restyle[]): FormatStep {
  const put = (e: SheetEngine, which: "before" | "after") => {
    if (!e.setStyleIds) return;
    for (const r of restyled) {
      e.setStyleIds(r.sheet, selectionRangeA1(r.row, r.col, 1, 1), [r[which]]);
    }
  };
  return {
    undo: (e) => put(e, "before"),
    redo: (e) => put(e, "after"),
    undoAfterCells: true,
  };
}
