/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// paged.sheet as a program (editor ADR 1265, sheet ADR 546): a worksheet in
// the centre and nothing of a page. Its document is a workbook, which its
// module makes, opens and saves; the page the editor holds beside it is never
// shown.
//
// Until it has passed its sign-off it is a preset of its own,
// `solo:sheet-next`, that nothing links to; `solo:sheet` is the sheet on a
// page.

import type { EditorProfile } from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import {
  fileMenu,
  HELP_MENU,
  menu,
  panel,
  SETTINGS,
  windowMenu,
  type Rows,
} from "./menus";

/** The words of these menus, translated where they are shown. */
defineMessages("menu", {
  "New workbook": "New workbook",
  "Print area": "Print area",
  "Page breaks": "Page breaks",
  Insert: "Insert",
  Format: "Format",
  Data: "Data",
  Sheet: "Sheet",
  Cut: "Cut",
  Copy: "Copy",
  Paste: "Paste",
  "Clear contents": "Clear contents",
  "Find and replace…": "Find and replace…",
  "Find next": "Find next",
  Bold: "Bold",
  Italic: "Italic",
  Underline: "Underline",
});

const M = defineMessages("app.soloSheet", {
  blurb: "Workbooks, formulas and charts",
});

const SHEET = "media.paged.sheet.command";
const ids = (...names: string[]) => names.map((name) => `${SHEET}.${name}`);
const sheet = (...names: string[]): Rows => ids(...names);
const named = (name: string, label: string) => ({
  command: `${SHEET}.${name}`,
  label,
});

/** What the module offers for a workbook in a publication: placing it on a
 *  page, and the panels that stand in for a worksheet there. */
const ON_A_PAGE = [
  ...[
    "lowerToFrame",
    "lowerChartToFrame",
    "paginateToChain",
    "showGridInFrame",
    "hideGridInFrame",
    "openGrid",
    "relink",
    "styleFromCell",
    "place",
    "sheetFromDataset",
    "publishDataset",
    "unpublishDataset",
  ].map((name) => `command:${SHEET}.${name}`),
  "panel:media.paged.sheet.panel.grid",
  "panel:media.paged.sheet.panel.datasets",
];

export const SHEET_APPLICATION: EditorProfile = {
  extends: "full",
  title: "paged.sheet",
  get blurb() {
    return t(M.blurb);
  },
  bundles: ["media.paged.sheet"],
  panels: ["paged.history", "paged.problems", "paged.keyboard-shortcuts"],
  modes: [
    {
      id: "design",
      title: "paged.sheet",
      get blurb() {
        return t(M.blurb);
      },
      slots: {
        left: "",
        tabs: [
          "media.paged.sheet.panel.properties",
          "media.paged.sheet.panel.workbook",
        ],
        canvas: "panel:media.paged.sheet.panel.worksheet",
      },
      paletteSuggestions: [
        `${SHEET}.sortRange`,
        `${SHEET}.toggleFilter`,
        `${SHEET}.formatCells`,
      ],
      menus: ["*"],
    },
  ],
  regions: {
    "tool-rail": null,
    // One mode: no switcher. The sheet's zoom is under the sheet.
    "mode-bar": null,
    shelf: null,
  },
  canvas: { rulers: false, titleBar: false, thumbnails: false },
  features: {
    ...Object.fromEntries(ON_A_PAGE.map((id) => [id, false])),
    // Place puts a picture on a page; its key, Ctrl+D, is Fill down.
    "command:paged.insert.placeImage": false,
    "command:paged.tool.*": false,
    // How a page is shown.
    "command:paged.view.toggleScreenPreview": false,
    "command:paged.view.outline": false,
    "command:paged.view.overprintPreview": false,
    "command:paged.view.pixelPreview": false,
  },
  storageScope: ".solo.media.paged.sheet.workbook",
  application: {
    id: "sheet",
    documentKind: "media.paged.sheet.documentKind.workbook",
    library: true,
    recovery: true,
    docks: "closed",
    exports: ids("exportPdf", "exportCsv"),
    menus: [
      fileMenu({
        make: "New workbook",
        setup: [
          ...sheet("pageSetup"),
          {
            menu: "Print area",
            rows: sheet("printSelection", "printWholeSheet"),
          },
          {
            menu: "Page breaks",
            rows: sheet("insertPageBreak", "removePageBreaks"),
          },
        ],
        deliver: ["paged.file.print", ...sheet("exportPdf", "exportCsv")],
      }),
      menu(
        "Edit",
        ["paged.editor.undo", "paged.editor.redo"],
        [
          named("cutSelection", "Cut"),
          named("copySelection", "Copy"),
          named("pasteSelection", "Paste"),
          ...sheet("pasteSpecial"),
        ],
        [
          ...sheet("fillDown", "fillRight"),
          named("clearCells", "Clear contents"),
        ],
        [
          named("findReplace", "Find and replace…"),
          named("findNext", "Find next"),
          ...sheet("nextObject"),
        ],
        SETTINGS,
      ),
      menu(
        "View",
        sheet("zoomIn", "zoomOut", "zoom100"),
        sheet("toggleFreeze", "toggleR1C1"),
        ["paged.view.focusWorkspace"],
      ),
      menu(
        "Insert",
        sheet("insertRows", "insertColumns", "addSheet"),
        sheet("insertChart", "insertPicture"),
        sheet("newComment"),
      ),
      menu(
        "Format",
        sheet("formatCells"),
        [
          named("toggleBold", "Bold"),
          named("toggleItalic", "Italic"),
          named("toggleUnderline", "Underline"),
        ],
        sheet("mergeSelection", "unmergeSelection"),
        sheet("fitColumns", "fitRows"),
        sheet("hideSelection", "unhideSelection"),
        [
          {
            menu: "Arrange",
            rows: sheet(
              "objectToFront",
              "objectForward",
              "objectBackward",
              "objectToBack",
            ),
          },
        ],
        sheet("deleteRows", "deleteColumns"),
      ),
      menu(
        "Data",
        sheet("sortRange", "toggleFilter"),
        sheet("dataValidation", "circleInvalid"),
        sheet("groupSelection", "ungroupSelection"),
        sheet("goalSeek", "calculateNow"),
      ),
      menu(
        "Sheet",
        sheet("renameSheet", "duplicateSheet"),
        sheet("moveSheetLeft", "moveSheetRight"),
        sheet("previousSheet", "nextSheet"),
        sheet("deleteSheet"),
      ),
      windowMenu(
        [
          panel("media.paged.sheet.panel.properties"),
          panel("media.paged.sheet.panel.workbook"),
        ],
        [panel("paged.history")],
      ),
      HELP_MENU,
    ],
  },
};
