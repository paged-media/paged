// The engine doors of a workbook's sheets as a whole (sheet ADR 544): moved
// and copied. Every method forwards to a sheet-js wasm call (the Rust engine
// decides everything); the camelCase facade below is spread into
// `wrapEngine`'s. All methods are optional on the facade so a test fake or an
// older artifact without them stays a valid engine.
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
}

export interface SheetWasmEngineSheets {
  move_sheet?(from: number, to: number): { changed: CellChange[] };
  duplicate_sheet?(sheet: number): number;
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
  };
}
