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

// The engine doors of a workbook's sheets as a whole (sheet ADR 544): moved
// and copied, what of them is printed, and how wide their columns are. Every
// method forwards to a sheet-js wasm call (the Rust engine decides
// everything); the camelCase facade below is spread into `wrapEngine`'s. All
// methods are optional on the facade so a test fake or an older artifact
// without them stays a valid engine.
import type { CellChange } from "./engine";

/** A piece of text in one font. */
export interface FitRun {
  text: string;
  fontName: string;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
}

/** A text a column or a row shows. */
export interface FitText extends FitRun {
  /** What stands beside the text: its indent and an icon. */
  indentPt: number;
  /** The text breaks into lines this wide; absent for one line. */
  wrapPt?: number;
  /** 1 to 90 degrees upwards, 91 to 180 downwards by 1 to 90, 255 for letters
   *  under each other. */
  rotation?: number;
  /** A text in several fonts; the runs spell it. */
  runs?: FitRun[];
}

/** What a column or a row shows: its distinct texts. */
export interface FitTrack {
  /** Zero-based. */
  index: number;
  texts: FitText[];
  /** Whether it shows more than are listed; the longest are. */
  more: boolean;
}

export interface SheetEngineSheets {
  /** Put the sheet at `from` at position `to` of the tabs; the sheets between
   *  get other ids. The same move backwards takes it back, except for a span
   *  of sheets (`Jan:Mar!A1`) whose end passed its other end. */
  moveSheet?(from: number, to: number): { changed: CellChange[] };
  /** Copy a sheet as Excel does; the copy stands right after it. Returns the
   *  copy's id; deleting the copy takes it back. Throws, naming what it is,
   *  when the sheet holds something that cannot be copied. */
  duplicateSheet?(sheet: number): number;
  /** Set what of the sheet is printed: areas on it (`"A1:D20"`) in printing
   *  order; none prints the whole sheet again. Throws, with nothing changed,
   *  when one is no range or is on another sheet. */
  setPrintAreas?(sheet: number, ranges: readonly string[]): void;
  /** What the columns `first..=last` show, hidden rows included: what an
   *  AutoFit measures. A column without text is left out. */
  columnTexts?(sheet: number, first: number, last: number): FitTrack[];
  /** What the rows `first..=last` show. The first text of a row is empty, in
   *  the font of its empty cells, which make it as high as any other; a row
   *  that is left out has the default height. */
  rowTexts?(sheet: number, first: number, last: number): FitTrack[];
  /** The width for `setColWidth` that fits a text `textPt` wide. */
  fitColWidth?(textPt: number): number;
  /** What `ask` answers with the column widths pages were written with
   *  before sheet ADR 544: to recognise what a document recorded of a placed
   *  table. `ask` must not wait for anything. */
  withEarlierWidths?<T>(ask: () => T): T;
}

export interface SheetWasmEngineSheets {
  move_sheet?(from: number, to: number): { changed: CellChange[] };
  duplicate_sheet?(sheet: number): number;
  set_print_areas?(sheet: number, ranges: string[]): void;
  column_texts?(sheet: number, first: number, last: number): FitTrack[];
  row_texts?(sheet: number, first: number, last: number): FitTrack[];
  fit_col_width?(textPt: number): number;
  earlier_widths?(on: boolean): void;
}

type Need = <K extends keyof SheetWasmEngineSheets>(
  k: K,
) => (...a: unknown[]) => unknown;

/** The sheets facade over a booted wasm engine. `need` throws a "rebuild the
 *  wasm" error for a door the loaded artifact predates; `tick` gives the
 *  engine the time before a call that calculates. */
export function wrapSheets(
  need: Need,
  tick: () => void,
): Required<SheetEngineSheets> {
  return {
    moveSheet: (from, to) => {
      tick();
      return need("move_sheet")(from, to) as { changed: CellChange[] };
    },
    duplicateSheet: (sheet) => {
      tick();
      return need("duplicate_sheet")(sheet) as number;
    },
    setPrintAreas: (sheet, ranges) => {
      tick();
      need("set_print_areas")(sheet, [...ranges]);
    },
    columnTexts: (sheet, first, last) =>
      need("column_texts")(sheet, first, last) as FitTrack[],
    rowTexts: (sheet, first, last) =>
      need("row_texts")(sheet, first, last) as FitTrack[],
    fitColWidth: (textPt) => need("fit_col_width")(textPt) as number,
    withEarlierWidths: (ask) => {
      need("earlier_widths")(true);
      try {
        return ask();
      } finally {
        need("earlier_widths")(false);
      }
    },
  };
}
