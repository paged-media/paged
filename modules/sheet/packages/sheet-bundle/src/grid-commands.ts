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

// What a person does to the cells and the sheet on screen, as commands: the
// rows of an application's Format, View and Sheet menus (editor ADR 1266) and
// the palette's. Each acts on the selection or on the active sheet and is one
// step of the journal, like its key in the grid. A script has the object
// model instead, where every one of them names its range or sheet.

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import type { Refused } from "./application";
import type { GridKeyAction } from "./grid-nav";
import { COMMANDS } from "./messages";
import { areaA1 } from "./printing";
import type { SessionResult, WorkbookSession } from "./session";
import { sheetBeside } from "./sheet-tabs";

type Run = (
  session: WorkbookSession,
) => SessionResult | void | Promise<SessionResult>;

/** Runs what a key in the grid does. */
const key =
  (action: GridKeyAction): Run =>
  (session) =>
    void session.act(action);

/** Puts the sheet on show before or after its neighbour; at the end of the
 *  tabs it stays. */
const moved =
  (dir: 1 | -1): Run =>
  (session) => {
    const { activeSheet } = session.state();
    const to = sheetBeside(session.sheets(), activeSheet, dir);
    if (to !== null) return session.moveSheet(activeSheet!, to);
  };

/** The selected areas, as the workbook names them. */
const chosen = (session: WorkbookSession): string[] =>
  session.selectionAreas().map(areaA1);

type Entry = readonly [id: keyof typeof COMMANDS, run: Run];

/** What acts on cells, and has nothing to do on a chart sheet. */
const CELL_COMMANDS: readonly Entry[] = [
  ["toggleBold", key({ kind: "toggleStyle", style: "bold" })],
  ["toggleItalic", key({ kind: "toggleStyle", style: "italic" })],
  ["toggleUnderline", key({ kind: "toggleStyle", style: "underline" })],
  ["mergeSelection", (s) => s.mergeTarget()],
  ["unmergeSelection", (s) => s.unmergeTarget()],
  ["toggleFreeze", (s) => s.toggleFreeze()],
  ["fitColumns", (s) => s.autoFit("col")],
  ["fitRows", (s) => s.autoFit("row")],
  ["printSelection", (s) => s.setPrintAreas(s.state().activeSheet!, chosen(s))],
  ["printWholeSheet", (s) => s.setPrintAreas(s.state().activeSheet!, [])],
  ["insertPageBreak", (s) => s.insertPageBreaks()],
  ["removePageBreaks", (s) => s.removePageBreaks()],
];
const SHEET_COMMANDS: readonly Entry[] = [
  ["nextSheet", key({ kind: "sheet", dir: 1 })],
  ["previousSheet", key({ kind: "sheet", dir: -1 })],
  ["duplicateSheet", (s) => s.duplicateSheet(s.state().activeSheet!)],
  ["moveSheetLeft", moved(-1)],
  ["moveSheetRight", moved(1)],
  ["deleteSheet", (s) => s.deleteSheet(s.state().activeSheet!)],
  ["calculateNow", key({ kind: "calculate" })],
];

export function contributeGridCommands(
  host: BundleHost,
  session: WorkbookSession,
  when: { cells: () => boolean; sheet: () => boolean },
  refused: Refused,
): Disposable {
  const contribute = (on: () => boolean, [id, run]: Entry) =>
    host.contribute.command({
      id: `media.paged.sheet.command.${id}`,
      title: t(COMMANDS[id]),
      category: "Sheet",
      when: on,
      handler: async () => {
        // What is being typed is kept first; a cell that refuses it keeps
        // the person there.
        if (session.isCellEditing() && !session.commitCellEdit()) return;
        const r = await run(session);
        if (r && !r.ok) refused(id, r.message);
      },
    });
  const handles = [
    ...CELL_COMMANDS.map((entry) => contribute(when.cells, entry)),
    ...SHEET_COMMANDS.map((entry) => contribute(when.sheet, entry)),
  ];
  return {
    dispose() {
      for (const h of handles) h.dispose();
    },
  };
}
