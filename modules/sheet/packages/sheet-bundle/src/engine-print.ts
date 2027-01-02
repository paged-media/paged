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

// The engine doors of printing (sheet ADR 548): how a sheet is printed, the
// pages that makes, and each page as a scene a view surface draws and the
// engine's PDF takes. Every method forwards to a sheet-js wasm call, and is
// optional on the facade like the ones of `engine-view.ts`.

/** A paper, upright, in points. */
export interface PaperSize {
  id: number;
  name: string;
  width: number;
  height: number;
}

/** The sections of a header or a footer, in Excel's codes (`&P` the page,
 *  `&N` how many, `&D`, `&T`, `&F`, `&A` the sheet, `&"Arial,Bold"`, `&14`,
 *  `&K0070C0`, `&&`). */
export interface HeadFootSections {
  left: string;
  center: string;
  right: string;
}

export interface HeadFoot {
  header: HeadFootSections;
  footer: HeadFootSections;
}

/** How a sheet is printed. Lengths are in points. */
export interface PageSetup {
  /** `id` is Excel's number, `null` for a size of its own; `name` is `null`
   *  for one without a name. */
  paper: {
    id: number | null;
    name: string | null;
    width: number;
    height: number;
  };
  orientation: "portrait" | "landscape";
  /** The header and the footer are inside the top and the bottom margin. */
  margins: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    header: number;
    footer: number;
  };
  /** In percent, 10 to 400; not used while `fit` is set. */
  scale: number;
  /** The most pages across and down; 0 is any number. */
  fit: { wide: number; tall: number } | null;
  /** What every page repeats: `"1:2"` and `"A:B"`. */
  titles: { rows: string | null; cols: string | null };
  /** What is printed, in A1 (`"A:C"` for whole columns); none is the whole
   *  sheet. */
  areas: string[];
  gridlines: boolean;
  headings: boolean;
  /** In the middle between the margins, across and down. */
  centered: { h: boolean; v: boolean };
  order: "downThenOver" | "overThenDown";
  /** The first page's number; `null` is the one that follows. */
  firstPage: number | null;
  errors: "displayed" | "blank" | "dash" | "NA";
  header: HeadFootSections;
  footer: HeadFootSections;
  /** Those of the even pages, and of the sheet's first page, when they have
   *  their own. */
  evenPages: HeadFoot | null;
  firstPageText: HeadFoot | null;
  /** The header and footer grow and shrink with the scale. */
  scaleWithSheet: boolean;
  /** They begin and end at the left and right margins. */
  alignWithMargins: boolean;
  /** The rows and columns that start a page, zero-based. */
  breaks: { rows: number[]; cols: number[] };
}

/** What is to change of a page setup. A paper is chosen by its `id` or `name`
 *  alone, or by a width and a height. */
export type PageSetupChange = Partial<Omit<PageSetup, "paper">> & {
  paper?: Partial<PageSetup["paper"]>;
};

/** What is printed: areas of a sheet (A1, `"A:C"` or a name), a sheet as it
 *  is set up, or without one every sheet that is not hidden. */
export interface PrintScope {
  sheet?: number;
  ranges?: readonly string[];
}

/** The first and the last of some rows or columns, zero-based. */
export type PrintSpan = [first: number, last: number];

/** A page of a print; its place in the list is the one in the run. */
export interface PrintPage {
  sheet: number;
  /** The number its header or footer shows. */
  number: number;
  /** It is a chart sheet: its chart alone, and no rows or columns to read
   *  from `rows` and `cols`. */
  chart?: boolean;
  rows: PrintSpan;
  cols: PrintSpan;
  /** The rows and columns it repeats before them. */
  titleRows?: PrintSpan;
  titleCols?: PrintSpan;
  /** The paper as it is turned, in points. */
  width: number;
  height: number;
  /** The size of the cells, in percent. */
  scale: number;
}

export interface PageViewOptions {
  /** Device pixels a point, as in a `ViewWindow`; absent for a file. */
  scale?: number;
  /** The workbook's file name and its folder, for `&F` and `&Z`. */
  file?: string;
  path?: string;
  /** Today and now as `&D` and `&T` show them; absent, as the reader's
   *  system writes them. */
  date?: string;
  time?: string;
}

export interface SheetEnginePrint {
  /** How a sheet is printed, with Excel's defaults for what its file does
   *  not say. */
  pageSetup?(sheet: number): PageSetup;
  /** Change what `change` has of it. Answers how it was: setting that again
   *  takes the change back. Throws, and changes nothing, when something
   *  cannot be; a chart sheet has nothing of cells to set. */
  setPageSetup?(sheet: number, change: PageSetupChange): PageSetup;
  /** The papers to choose from. */
  paperSizes?(): PaperSize[];
  /** The pages a print has; none when there is nothing on its sheets. No
   *  page is drawn for it. */
  printPages?(scope?: PrintScope): PrintPage[];
  /** Page `index` of that print as large as its paper: the bytes `draw` of a
   *  view surface takes, and `add` of a view PDF. */
  pageView?(
    scope: PrintScope,
    index: number,
    options?: PageViewOptions,
  ): Uint8Array;
}

export interface SheetWasmEnginePrint {
  page_setup?(sheet: number): PageSetup;
  set_page_setup?(sheet: number, change: PageSetupChange): PageSetup;
  paper_sizes?(): PaperSize[];
  print_pages?(scope?: PrintScope): PrintPage[];
  page_view?(
    scope: PrintScope,
    index: number,
    options: PageViewOptions,
  ): Uint8Array;
}

type Need = <K extends keyof SheetWasmEnginePrint>(
  k: K,
) => (...a: unknown[]) => unknown;

/** Without the entries that are `undefined`: a setting that is not there
 *  stays as it is, and only `null` takes it away. */
function given<T extends object>(change: T): T {
  const entries = Object.entries(change);
  return Object.fromEntries(entries.filter(([, v]) => v !== undefined)) as T;
}

/** Printing's facade over a booted wasm engine. */
export function wrapPrint(need: Need): Required<SheetEnginePrint> {
  return {
    pageSetup: (sheet) => need("page_setup")(sheet) as PageSetup,
    setPageSetup: (sheet, change) =>
      need("set_page_setup")(sheet, given(change)) as PageSetup,
    paperSizes: () => need("paper_sizes")() as PaperSize[],
    printPages: (scope) => need("print_pages")(scope) as PrintPage[],
    pageView: (scope, index, options) => {
      const now = new Date();
      const today = {
        date: now.toLocaleDateString(),
        time: now.toLocaleTimeString([], { timeStyle: "short" }),
      };
      const all = { ...today, ...given(options ?? {}) };
      return need("page_view")(scope, index, all) as Uint8Array;
    },
  };
}
