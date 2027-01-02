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
// How a workbook comes onto paper (sheet ADR 548): what a print has, how
// each sheet is printed, every change of that one undo step, and its PDF.
// The pages are the engine's: the preview draws them on a view surface, and
// the host's engine writes the same ones into the file.

import type {
  BundleHost,
  ViewPdfFile,
  ViewPdfWriter,
} from "@paged-media/plugin-api";

import {
  a1OfRange,
  MAX_COL,
  MAX_ROW,
  type GridSelection,
} from "../../sheet-host-model/src";
import type { FormatStep } from "./document-memory";
import type { SheetEngine } from "./engine";
import type {
  PageSetup,
  PageSetupChange,
  PageViewOptions,
  PaperSize,
  PrintPage,
  PrintScope,
} from "./engine-print";
import type { SessionResult } from "./session-state";

/** An area of cells as the workbook names it. */
export const areaA1 = (a: GridSelection): string =>
  a1OfRange(
    a.anchorRow,
    a.anchorCol,
    a.anchorRow + a.rows - 1,
    a.anchorCol + a.cols - 1,
  );

/** What a print has, or why there is none. */
export interface PrintRun {
  pages: readonly PrintPage[];
  refused: string | null;
}

export interface Printing {
  /** How a sheet is printed; null for an engine that prints nothing. */
  pageSetup(sheet: number): PageSetup | null;
  setPageSetup(sheet: number, change: PageSetupChange): SessionResult;
  paperSizes(): readonly PaperSize[];
  printRun(scope: PrintScope): PrintRun;
  /** Page `index` of a run, as large as its paper: a view scene. Throws when
   *  there is none. */
  printedPage(
    scope: PrintScope,
    index: number,
    options?: PageViewOptions,
  ): Uint8Array;
  /** Start a page at the active cell: above it, and left of it. */
  insertPageBreaks(): SessionResult;
  /** Take the breaks of the sheet that were set by hand away. */
  removePageBreaks(): SessionResult;
}

export interface PrintingDeps {
  engine(): SheetEngine | null;
  sheet(): number | null;
  selection(): GridSelection | null;
  /** Make a change, as one undo step. */
  change(
    run: (engine: SheetEngine) => void,
    inverse: Pick<FormatStep, "undo" | "redo">,
  ): SessionResult;
}

/** `breaks` with one more, in order. */
const withBreak = (breaks: readonly number[], at: number): number[] =>
  [...new Set([...breaks, at])].sort((a, b) => a - b);

export function printing(deps: PrintingDeps): Printing {
  const setUp = (sheet: number): PageSetup | null =>
    deps.engine()?.pageSetup?.(sheet) ?? null;

  const set = (sheet: number, change: PageSetupChange): SessionResult => {
    let was: PageSetup | null = null;
    const put = (setup: PageSetupChange) => (e: SheetEngine) => {
      if (!e.setPageSetup) throw new Error("engine wasm predates page_setup");
      return e.setPageSetup(sheet, setup);
    };
    const run = (e: SheetEngine) => {
      was = put(change)(e);
    };
    return deps.change(run, { undo: (e) => void put(was!)(e), redo: run });
  };

  /** Change the breaks of the sheet on show. */
  const breaks = (
    next: (now: PageSetup["breaks"]) => PageSetup["breaks"],
  ): SessionResult => {
    const sheet = deps.sheet();
    const now = sheet === null ? null : setUp(sheet);
    if (sheet === null || !now) return { ok: false, message: "no sheet" };
    return set(sheet, { breaks: next(now.breaks) });
  };

  return {
    pageSetup: setUp,
    setPageSetup: set,
    paperSizes: () => deps.engine()?.paperSizes?.() ?? [],

    printRun(scope) {
      try {
        const pages = deps.engine()?.printPages?.(scope) ?? [];
        return { pages, refused: null };
      } catch (err) {
        return {
          pages: [],
          refused: err instanceof Error ? err.message : String(err),
        };
      }
    },

    printedPage(scope, index, options) {
      const scene = deps.engine()?.pageView?.(scope, index, options);
      if (!scene) throw new Error("no such page");
      return scene;
    },

    insertPageBreaks: () =>
      breaks(({ rows, cols }) => {
        const at = deps.selection();
        // Whole rows break the page above them, whole columns beside them.
        const row = at && at.rows <= MAX_ROW ? at.anchorRow : 0;
        const col = at && at.cols <= MAX_COL ? at.anchorCol : 0;
        return {
          rows: row > 0 ? withBreak(rows, row) : rows,
          cols: col > 0 ? withBreak(cols, col) : cols,
        };
      }),

    removePageBreaks: () => breaks(() => ({ rows: [], cols: [] })),
  };
}

/** Where paper is Letter, and lengths are in inches. */
const LETTER_REGIONS = /^(US|CA|MX|PH|CL|CO|VE|GT|CR|PR|DO|SV|NI|PA|BZ|HN)$/;

/** Does a language tag's region (its most likely one, without one) print on
 *  Letter? The others do on A4. */
export function printsOnLetter(
  lang = (typeof navigator !== "undefined" && navigator.language) || "en",
): boolean {
  return LETTER_REGIONS.test(new Intl.Locale(lang).maximize().region ?? "");
}

/** Give a new workbook the paper of the region; without one a file means
 *  Letter. */
export function takeRegionPaper(engine: SheetEngine, sheet: number): void {
  if (!printsOnLetter())
    engine.setPageSetup?.(sheet, { paper: { name: "A4" } });
}

/** Give a new sheet the paper of another one of its workbook. */
export function takePaperOf(
  engine: SheetEngine,
  from: number,
  to: number,
): void {
  const paper = engine.pageSetup?.(from).paper;
  if (!paper || paper.id === 1) return;
  const { id, width, height } = paper;
  engine.setPageSetup?.(to, {
    paper: id === null ? { width, height } : { id },
  });
}

/** The file a print is written to. */
export function printFileName(workbook: string | null): string {
  return `${(workbook ?? "Book1").replace(/\.[^.]*$/, "")}.pdf`;
}

/** Write the pages of a run into a PDF, in the host's engine. `written` hears
 *  of each page; the writing ends when it answers false. Null: it did. */
export async function writePdf(
  host: BundleHost,
  session: Printing & {
    worksheetPicture(key: string): Uint8Array | null;
    editRevision(): number;
  },
  scope: PrintScope,
  {
    title,
    file,
    written,
  }: { title: string; file?: string; written(pages: number): boolean },
): Promise<ViewPdfFile | null> {
  const { pages, refused } = session.printRun(scope);
  if (refused) throw new Error(refused);
  const revision = session.editRevision();
  // One date and time on every page.
  const now = new Date();
  const look = {
    file,
    date: now.toLocaleDateString(),
    time: now.toLocaleTimeString([], { timeStyle: "short" }),
  };
  let pdf: ViewPdfWriter | null = null;
  try {
    pdf = host.contribute.viewPdf({ title, picture: session.worksheetPicture });
    for (let index = 0; index < pages.length; index++) {
      if (session.editRevision() !== revision)
        throw new Error("the workbook changed meanwhile");
      const count = await pdf.add(session.printedPage(scope, index, look));
      if (!written(count)) return null;
    }
    return await pdf.finish();
  } finally {
    pdf?.dispose();
  }
}
