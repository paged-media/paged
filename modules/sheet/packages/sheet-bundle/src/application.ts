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

// The module in an editor that is an application of workbooks (editor ADR
// 1266, sheet ADR 546): the worksheet in its centre, what its menus add to
// the sheet's commands, its keys, and the sheet as the whole document's
// context. In the publishing editor the panel and these commands do not show.

import type { BundleHost } from "@paged-media/plugin-api";
import { contributePanel } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { COMMANDS, NOTICES, PANELS } from "./messages";
import { objectCommands } from "./object-commands";
import type { SessionResult, WorkbookSession } from "./session";
import { chartOnShow } from "./sheet-tabs";
import { makeWorksheetEditor } from "./surface/worksheet-editor";
import { worksheetUi, type WorksheetUi } from "./surface/worksheet-ui";

export const WORKSHEET_PANEL_ID = "media.paged.sheet.panel.worksheet";
const C = "media.paged.sheet.command";

/** What a command says when the workbook does not take it. */
export type Refused = (command: string, message: string) => void;

/** An application says it where the person looks; on a page the sheet's own
 *  bar and panels do, and the log keeps it. */
export function refusals(host: BundleHost, application: boolean): Refused {
  return (command, message) => {
    if (!application) {
      host.log.warn(`${command}: ${message}`);
      return;
    }
    const title = (COMMANDS as Record<string, string>)[command];
    host.notify({
      action: title ? t(title) : t(NOTICES.sheet),
      outcome: "blocked",
      prominent: true,
      title: message,
      key: "sheet.refused",
    });
  };
}

/** Keys of the application, beside those of the cells: they also work while
 *  the focus is in the bar or a panel. */
const KEYS: readonly [key: string, command: string][] = [
  ["=", "zoomIn"],
  ["+", "zoomIn"],
  ["-", "zoomOut"],
  ["0", "zoom100"],
  ["f", "findInSheet"],
  ["g", "findNext"],
  ["b", "toggleBold"],
  ["i", "toggleItalic"],
  ["u", "toggleUnderline"],
  ["1", "formatCells"],
];

export function contributeApplication(
  host: BundleHost,
  session: WorkbookSession,
  {
    active,
    workbookIsOpen,
    refused,
  }: { active: boolean; workbookIsOpen: () => boolean; refused: Refused },
): {
  ui: WorksheetUi;
  /** Its keys and its menus, once the `sheet` context they belong to is
   *  registered. */
  begin(): void;
  dispose(): void;
} {
  const ui = worksheetUi(session, refused);
  // Full Paged has no worksheet to show: a sheet lies on a page there.
  if (active)
    contributePanel(host, {
      id: WORKSHEET_PANEL_ID,
      title: t(PANELS.worksheet),
      icon: "panel-canvas",
      component: makeWorksheetEditor({ host, session, ui }),
    });
  const sheetIsShown = () => workbookIsOpen() && ui.shown().printing === null;
  const cellsAreShown = () => sheetIsShown() && chartOnShow(session) === null;
  const command = (
    id: keyof typeof COMMANDS & string,
    run: () => SessionResult | void | Promise<SessionResult | void>,
    when = () => active && cellsAreShown(),
  ) =>
    host.contribute.command({
      id: `${C}.${id}`,
      title: t(COMMANDS[id]),
      category: "Sheet",
      when,
      handler: async () => {
        const r = await run();
        if (r && !r.ok) refused(id, r.message);
      },
    });
  command("zoomIn", () => ui.zoom.step(1));
  command("zoomOut", () => ui.zoom.step(-1));
  command("zoom100", () => ui.zoom.set(1));
  command(
    "renameSheet",
    () => ui.askName(session.state().activeSheet),
    () => active && sheetIsShown(),
  );
  for (const [id, run, offered] of objectCommands(host, session, ui))
    command(id, run, () => active && cellsAreShown() && (offered?.() ?? true));
  const pages = () => active && workbookIsOpen();
  command("pageSetup", () => ui.print("setup"), pages);
  command("exportPdf", () => ui.print("pdf"), pages);

  const subs: { dispose(): void }[] = [];
  const begin = () => {
    if (!active) return;
    // What the cells do not take from the keyboard, a paste above all, has no
    // panel here that would say so.
    subs.push(
      session.onNotice((n) => {
        if (n.tone === "error") refused("", n.text);
      }),
    );
    for (const [key, id] of KEYS)
      for (const mod of ["cmd", "ctrl"])
        host.contribute.keybinding({
          key: `${mod}+${key}`,
          command: `${C}.${id}`,
          scope: { editContext: "sheet" },
        });
    host.contribute.keybinding({
      key: "shift+f2",
      command: `${C}.newComment`,
      scope: { editContext: "sheet" },
    });
    // Excel's key for the first object of a sheet; Tab goes on from there.
    host.contribute.keybinding({
      key: "ctrl+alt+5",
      command: `${C}.nextObject`,
      scope: { editContext: "sheet" },
    });
    // The workbook is the document: its menus, bar, keys and the panels that
    // answer for its cells apply wherever the focus is, while there are cells
    // to see.
    let held = false;
    const sync = () => {
      const open = cellsAreShown();
      if (open === held) return;
      held = open;
      host.shell.setDocumentContext(open ? "sheet" : null);
    };
    if (host.supports("shell.documentContext@1")) {
      subs.push(session.onDidChange(sync), { dispose: ui.subscribe(sync) });
      sync();
    }
  };
  return {
    ui,
    begin,
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}
