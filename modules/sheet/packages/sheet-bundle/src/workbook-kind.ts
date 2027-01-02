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

// The workbook as a document of its own (editor ADR 1266): New, Open, Save
// and Undo of an application whose files are spreadsheets. The workbook is
// then in no Paged document: nothing is read from or written into one, and
// nothing is restored from the browser.

import type {
  BundleHost,
  DocumentFile,
  DocumentFormat,
  DocumentKindContribution,
  LossEntry,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import type { FormatLosses, SavedFormat } from "./engine-files";
import {
  ODS_EXTENSIONS,
  ODS_MIMES,
  openWorkbook,
  XLSM_MIME,
  XLSX_FAMILY_MIMES,
  XLSX_MIME,
} from "./import-xlsx";
import { FILES, SAVING } from "./messages";
import { isWorkbookPicture, pictureName } from "./object-commands";
import { takeRegionPaper } from "./printing";
import type { WorkbookSession } from "./session";
import { chartOnShow } from "./sheet-tabs";
import type { WorksheetUi } from "./surface/worksheet-ui";

export const WORKBOOK_KIND_ID = "media.paged.sheet.documentKind.workbook";

/** A workbook nobody named yet, as `CELL("filename")` reads it. */
const UNTITLED = "Book1";

/** What an application of workbooks opens and saves. */
export function workbookFormats(): readonly DocumentFormat[] {
  return [
    {
      id: "xlsx",
      label: t(FILES.xlsx),
      extensions: [".xlsx"],
      mimeType: XLSX_MIME,
    },
    {
      id: "xlsm",
      label: t(FILES.xlsm),
      extensions: [".xlsm"],
      mimeType: XLSM_MIME,
    },
    {
      id: "csv",
      label: t(FILES.csv),
      extensions: [".csv"],
      mimeType: "text/csv",
    },
    {
      id: "tsv",
      label: t(FILES.tsv),
      extensions: [".tsv", ".tab"],
      mimeType: "text/tab-separated-values",
    },
    {
      id: "xltx",
      label: t(FILES.template),
      extensions: [".xltx"],
      mimeType: XLSX_FAMILY_MIMES[2],
      save: false,
    },
    {
      id: "xltm",
      label: t(FILES.macroTemplate),
      extensions: [".xltm"],
      mimeType: XLSX_FAMILY_MIMES[3],
      save: false,
    },
    {
      id: "ods",
      label: t(FILES.ods),
      extensions: ODS_EXTENSIONS,
      mimeType: ODS_MIMES[0],
      save: false,
    },
  ];
}

/** The losses of a format in the person's words. */
function lossLines(l: FormatLosses): string[] {
  return [
    l.macros && t(SAVING.macros),
    l.sheets.length > 0 &&
      t(SAVING.sheets, {
        count: l.sheets.length,
        names: l.sheets.join(", "),
      }),
    l.formulas > 0 && t(SAVING.formulas, { count: l.formulas }),
    l.formatting && t(SAVING.formatting),
    l.objects && t(SAVING.objects),
    ...(l.text ?? []).map(textLoss),
  ].filter((line): line is string => !!line);
}

/** How many characters are named before the rest is only hinted at. */
const NAMED = 12;

function textLoss({ code, count, items = [] }: LossEntry): string {
  if (code !== "csv.encoding") return t(SAVING.unreadable, { count });
  const more = items.length > NAMED ? " …" : "";
  return t(SAVING.encoding, {
    characters: items.slice(0, NAMED).join(" ") + more,
  });
}

/** The kind over `session` and the worksheet's `screen`, which the module
 *  makes after registering. */
export function workbookKind(
  session: () => WorkbookSession,
  screen: () => Pick<WorksheetUi, "print" | "shown" | "cellAt"> | null = () =>
    null,
): DocumentKindContribution {
  const formats = workbookFormats();
  /** The file as it was opened, for a save with nothing changed. */
  let opened: { format: string; bytes: Uint8Array; revision: number } | null =
    null;

  const formatOf = (file: DocumentFile) =>
    formats.find((f) =>
      f.extensions.some((e) => file.name.toLowerCase().endsWith(e)),
    ) ?? formats.find((f) => f.mimeType === file.mimeType);

  /** Load `file` under `name`; the open workbook stays when it fails. */
  async function load(file: DocumentFile, name = file.name): Promise<void> {
    const format = formatOf(file);
    if (!format) throw new Error(t(FILES.unreadable));
    // The session reads the sort of file from its name.
    const named = format.extensions.some((e) => name.toLowerCase().endsWith(e))
      ? name
      : `${name}${format.extensions[0]}`;
    // A copy of its own: the host may hand its buffer on, which empties it.
    const bytes = file.bytes.slice();
    await openWorkbook(session(), file.bytes, named);
    screen()?.print(null);
    opened = {
      format: format.id,
      bytes,
      revision: session().editRevision(),
    };
  }

  /** The workbook that is open, its sheet on show. */
  function open() {
    const { engine, activeSheet } = session().state();
    if (!engine || activeSheet === null) throw new Error(t(SAVING.nothingOpen));
    return { engine, sheet: activeSheet };
  }

  return {
    id: WORKBOOK_KIND_ID,
    title: t(SAVING.workbook),
    formats,

    async newDocument(template) {
      if (template) await load(template, UNTITLED);
      else {
        await session().newWorkbook();
        const { bootError, engine } = session().state();
        if (bootError) throw new Error(bootError);
        if (engine) takeRegionPaper(engine, 0);
        screen()?.print(null);
      }
      // A file of this workbook is still to be written.
      opened = null;
    },

    open: (file) => load(file),

    async finishEdit() {
      if (session().cellEditState() === null) return;
      if (!session().commitCellEdit()) throw new Error(t(SAVING.entryRefused));
    },

    unfinished() {
      const edit = session().cellEditState();
      if (!edit) return false;
      // A cell that was opened and not changed is none.
      const here = edit.sheet === session().state().activeSheet;
      return !here || edit.text !== session().cellInputAt(edit.row, edit.col);
    },

    async serialize(format) {
      const { engine, sheet } = open();
      if (
        opened?.format === format &&
        opened.revision === session().editRevision()
      )
        return { bytes: opened.bytes.slice(), losses: [] };
      let losses: FormatLosses | undefined;
      let saved: { bytes: Uint8Array } | null = null;
      try {
        losses = engine.lossesAs?.(format, sheet);
        saved = session().saveWorkbookAs(format as SavedFormat);
      } catch {
        // Said below, as the session says what it caught itself.
      }
      if (!saved?.bytes.length)
        throw new Error(
          t(engine.hasStopped?.() ? SAVING.stopped : SAVING.failed),
        );
      return { bytes: saved.bytes, losses: losses ? lossLines(losses) : [] };
    },

    savedAs: (name) => session().nameWorkbook(name),

    takes: {
      label: t(SAVING.takePicture),
      // The sheet of a chart and the printed pages have no cells to put it on.
      accepts: ({ name, type }) =>
        isWorkbookPicture(name, type) &&
        chartOnShow(session()) === null &&
        !screen()?.shown().printing,
      async take(file, { clientX, clientY }) {
        if (session().cellEditState() && !session().commitCellEdit())
          throw new Error(t(SAVING.entryRefused));
        const cell = screen()?.cellAt(clientX, clientY);
        if (cell) session().selectCell(cell.row, cell.col);
        // A picture that is refused, the session says itself.
        session().addPicture(file.bytes, pictureName(file.name));
      },
    },

    print: async () => screen()?.print("print"),

    async close() {
      opened = null;
      screen()?.print(null);
      session().closeWorkbook();
    },

    revision: () => session().editRevision(),
    onDidChange: (listener) => session().onDidChange(() => listener()),
    undo: () => void session().undoCellEdit(),
    redo: () => void session().redoCellEdit(),
    history: () => ({
      undo: session().canUndoCellEdit() ? {} : null,
      redo: session().canRedoCellEdit() ? {} : null,
    }),
  };
}

/** Offer the kind. `active`: this editor is an application of workbooks. */
export function contributeWorkbookKind(
  host: BundleHost,
  session: () => WorkbookSession,
  screen: () => WorksheetUi | null,
): { active: boolean; dispose(): void } {
  if (!host.supports("contribute.documentKind@1"))
    return { active: false, dispose() {} };
  return host.contribute.documentKind(workbookKind(session, screen));
}
