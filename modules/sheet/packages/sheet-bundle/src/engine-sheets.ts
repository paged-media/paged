// The engine doors of a workbook's sheets as a whole (sheet ADR 544): moved
// and copied, what of them is printed, and how wide their columns are. Every
// method forwards to a sheet-js wasm call (the Rust engine decides
// everything); the camelCase facade below is spread into `wrapEngine`'s. All
// methods are optional on the facade so a test fake or an older artifact
// without them stays a valid engine.
import type { CellChange } from "./engine";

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
  /** What `ask` answers with the column widths pages were written with
   *  before sheet ADR 544: to recognise what a document recorded of a placed
   *  table. `ask` must not wait for anything. */
  withEarlierWidths?<T>(ask: () => T): T;
}

export interface SheetWasmEngineSheets {
  move_sheet?(from: number, to: number): { changed: CellChange[] };
  duplicate_sheet?(sheet: number): number;
  set_print_areas?(sheet: number, ranges: string[]): void;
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
