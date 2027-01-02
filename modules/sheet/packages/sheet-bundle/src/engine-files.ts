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

// The engine doors of files and dialect (sheet ADR 521): the package kind
// (`.xlsx`, `.xlsm`, templates) and saving as another kind, the OpenDocument
// import, the CSV export and the formula display dialect (R1C1 references,
// localized function names). Every method forwards to a sheet-js wasm call
// (the Rust engine decides everything); the camelCase facade below is spread
// into `wrapEngine`'s. All methods are optional on the facade so a test fake
// or an older artifact without them stays a valid engine.

import type { LossEntry } from "@paged-media/plugin-api";

/** The CSV export options; every field is optional. */
export interface CsvExportOptions {
  /** `","` (default), `";"` or `"\t"`. */
  delimiter?: string;
  /** What the cells show (default) or their underlying values. */
  formatted?: boolean;
  /** Lead with a UTF-8 byte-order mark. */
  bom?: boolean;
  /** A range (`"B2:D9"`, a defined name); empty = the used range. */
  range?: string;
}

/** How formulas are shown and typed. */
export interface FormulaDisplay {
  /** R1C1 references (kept in the workbook). */
  r1c1: boolean;
  /** The function-name language: `"en"` or `"de"`. */
  lang: string;
}

/** The package kinds a workbook saves as. */
export type WorkbookKind = "xlsx" | "xlsm" | "xltx" | "xltm";

/** What a workbook saves as: a package, or one of its sheets as text. */
export type SavedFormat = WorkbookKind | "csv" | "tsv";

/** What a file of a format leaves out of the open workbook. */
export interface FormatLosses {
  /** The VBA project. */
  macros: boolean;
  /** The other sheets that hold something, by name. */
  sheets: string[];
  /** How many formulas become the values they show. */
  formulas: number;
  formatting: boolean;
  /** Charts, pictures, shapes, notes and comments. */
  objects: boolean;
  /** What becomes of the text of the CSV file it was read from:
   *  `csv.encoding`, the characters its encoding does not have as the items
   *  (the file becomes UTF-8), and `csv.unreadable`, counted. */
  text?: LossEntry[];
}

/** The texts of a CSV file that a sort carried along with its lines. */
export type TextMoves = Readonly<Record<string, unknown>>;

export interface SheetEngineFiles {
  /** The kind of the open workbook (a template opens as a workbook). */
  workbookKind?(): WorkbookKind;
  /** Whether the workbook carries a VBA project (kept, never run). */
  hasMacros?(): boolean;
  /** Whether something changed since the workbook was read or saved. */
  isEdited?(): boolean;
  /** The decimal sign of a cell's input. */
  decimalSign?(): string;
  /** The workbook as `kind`; as `.xlsx` a macro workbook leaves its VBA
   *  project out (the open workbook keeps it). */
  saveAs?(kind: WorkbookKind): Uint8Array;
  /** What the format `ext` (`"xlsx"`, `"csv"`, …) leaves out; `sheet` is
   *  the one a format of one sheet holds. */
  lossesAs?(ext: string, sheet: number): FormatLosses;
  /** Replace the workbook with an OpenDocument spreadsheet. */
  loadOds?(bytes: Uint8Array): void;
  /** Replace the workbook with a CSV or TSV file. `separator` empty: the one
   *  its text shows; `localeTag` empty: the language of numbers and dates
   *  that the file shows; `readerTag`: the one of who opens it, for what the
   *  file does not show. */
  loadDelimited?(
    bytes: Uint8Array,
    separator: string,
    localeTag: string,
    sheetName: string,
    readerTag: string,
  ): void;
  /** The sheet as such a file: in the form of the one the workbook was read
   *  from, with the text of every field nobody changed; else as an export
   *  with `separator`. */
  saveDelimited?(
    ext: "csv" | "tsv",
    sheet: number,
    separator: string,
  ): Uint8Array;
  /** The form of the file the workbook was read from, for
   *  `setDelimitedSource` once the workbook is read again. */
  delimitedSource?(): string | undefined;
  setDelimitedSource?(source: string): void;
  /** Carry the file's texts along with lines that moved; `back` undoes it. */
  moveTexts?(moves: TextMoves, back: boolean): void;
  /** The sheet (or `opts.range`) as CSV text. */
  exportCsv?(sheet: number, opts?: CsvExportOptions): string;
  formulaDisplay?(): FormulaDisplay;
  /** Show formulas in R1C1 and in the language of `langTag`. */
  setFormulaDisplay?(r1c1: boolean, langTag: string): void;
  /** Canonical input (`=SUM(A1,1.5)`) → the display dialect. */
  formulaToDisplay?(row: number, col: number, input: string): string;
  /** Display-dialect input → canonical input. */
  formulaFromDisplay?(row: number, col: number, input: string): string;
}

export interface SheetWasmEngineFiles {
  workbook_kind?(): string;
  has_macros?(): boolean;
  metadata?(): { dirty: boolean; decimal: string };
  save_as?(ext: string): Uint8Array;
  losses_as?(ext: string, sheet: number): FormatLosses;
  load_ods?(bytes: Uint8Array): void;
  load_delimited?(
    bytes: Uint8Array,
    separator: string,
    localeTag: string,
    sheetName: string,
    readerTag: string,
  ): void;
  save_delimited?(ext: string, sheet: number, separator: string): Uint8Array;
  delimited_source?(): string | undefined;
  set_delimited_source?(source: string): void;
  move_texts?(moves: TextMoves, back: boolean): void;
  export_csv?(
    sheet: number,
    delimiter: string,
    formatted: boolean,
    bom: boolean,
    range: string,
  ): string;
  formula_display?(): FormulaDisplay;
  set_formula_display?(r1c1: boolean, langTag: string): void;
  formula_to_display?(row: number, col: number, input: string): string;
  formula_from_display?(row: number, col: number, input: string): string;
}

type Need = <K extends keyof SheetWasmEngineFiles>(
  k: K,
) => (...a: unknown[]) => unknown;

/** The files facade over a booted wasm engine. `need` throws a "rebuild the
 *  wasm" error for a door the loaded artifact predates; `tick` marks a
 *  workbook-changing call. */
export function wrapFiles(
  need: Need,
  tick: () => void,
): Required<SheetEngineFiles> {
  const read =
    <R>(k: keyof SheetWasmEngineFiles) =>
    (...a: unknown[]) =>
      need(k)(...a) as R;
  const write =
    (k: keyof SheetWasmEngineFiles) =>
    (...a: unknown[]) => {
      tick();
      need(k)(...a);
    };
  return {
    workbookKind: read<WorkbookKind>("workbook_kind"),
    hasMacros: read<boolean>("has_macros"),
    isEdited: () => read<{ dirty: boolean }>("metadata")().dirty,
    decimalSign: () => read<{ decimal: string }>("metadata")().decimal,
    saveAs: read<Uint8Array>("save_as"),
    lossesAs: read<FormatLosses>("losses_as"),
    loadOds: write("load_ods"),
    loadDelimited: write("load_delimited"),
    saveDelimited: read<Uint8Array>("save_delimited"),
    delimitedSource: read<string | undefined>("delimited_source"),
    setDelimitedSource: read<void>("set_delimited_source"),
    moveTexts: read<void>("move_texts"),
    exportCsv: (sheet, opts) =>
      need("export_csv")(
        sheet,
        opts?.delimiter ?? ",",
        opts?.formatted ?? true,
        opts?.bom ?? false,
        opts?.range ?? "",
      ) as string,
    formulaDisplay: read<FormulaDisplay>("formula_display"),
    setFormulaDisplay: read<void>("set_formula_display"),
    formulaToDisplay: read<string>("formula_to_display"),
    formulaFromDisplay: read<string>("formula_from_display"),
  };
}

/** The language of the interface. */
export const interfaceLanguage = (): string =>
  (typeof navigator !== "undefined" && navigator.language) || "en";

/** Read a CSV or TSV file as the engine's workbook. The file says its encoding
 *  and the language of its numbers; what it leaves open is read in the
 *  interface's. */
export function readDelimited(
  engine: SheetEngineFiles,
  file: string | Uint8Array,
  name: string,
): void {
  const bytes = typeof file === "string" ? csvBytes(file) : file;
  const tab = /\.(tsv|tab)$/i.test(name) ? "\t" : "";
  const sheet = name.replace(/\.[^.]*$/, "");
  engine.loadDelimited!(bytes, tab, "", sheet, interfaceLanguage());
}

/** UTF-8 bytes of CSV text (the BOM, when asked, is part of the text). */
export function csvBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** The CSV the Export menu writes: what the cells show, UTF-8 with a BOM
 *  (so Excel reads the encoding), and the list separator of the host
 *  language — `;` where `,` is the decimal sign, as Excel's own CSV save. */
export function defaultCsvOptions(
  lang: string = interfaceLanguage(),
): CsvExportOptions {
  const decimalComma = /^(de|fr|es|it|nl|pt|da|fi|sv|nb|pl|cs|ru)\b/i.test(
    lang,
  );
  return { delimiter: decimalComma ? ";" : ",", formatted: true, bom: true };
}

/** A sheet as a CSV file, named after the workbook, and the sheet where it
 *  has others. */
export function sheetAsCsv(
  engine: Pick<SheetEngineFiles, "exportCsv"> & {
    listSheets(): readonly { id: number; name: string }[];
  },
  sheet: number,
  workbook: string,
  opts?: CsvExportOptions,
): { bytes: Uint8Array; fileName: string } | null {
  if (!engine.exportCsv) return null;
  const sheets = engine.listSheets();
  const { name } = sheets.find((s) => s.id === sheet) ?? { name: "Sheet1" };
  return {
    bytes: csvBytes(engine.exportCsv(sheet, opts)),
    fileName: `${sheets.length > 1 ? `${workbook} - ${name}` : workbook}.csv`,
  };
}
