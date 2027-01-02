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

// Solo Data (editor ADR 1271, data ADR 574): an application whose documents
// are templates for data. Its panel leads from the data to the pages; the
// canvas shows the template, and the pages made of it while they are looked
// at. They leave as a file of their own.

import type { ApplicationSpec } from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import {
  editMenu,
  fileMenu,
  HELP_MENU,
  menu,
  panel,
  windowMenu,
  ZOOM,
} from "./menus";

/** The words of these menus, translated where they are shown. */
defineMessages("menu", {
  "New template…": "New template…",
  "Print the pages…": "Print the pages…",
});

const DATA = "media.paged.data.command";
const WORKSPACE = "media.paged.data.panel.workspace";
const data = (...names: string[]): string[] =>
  names.map((name) => `${DATA}.${name}`);
const object = (...names: string[]): string[] =>
  names.map((name) => `paged.object.${name}`);

const PAGES = data("savePages", "exportPagesPdf");

export const DATA_APPLICATION: ApplicationSpec = {
  id: "data",
  documentKind: "media.paged.data.documentKind.template",
  library: true,
  recovery: true,
  exports: PAGES,
  docks: { left: [[WORKSPACE]], width: { left: 420 } },
  menus: [
    fileMenu({
      make: "New template…",
      deliver: [
        ...PAGES,
        { command: "paged.file.print", label: "Print the pages…" },
      ],
    }),
    editMenu(),
    menu(
      "View",
      data("showTemplate"),
      ZOOM,
      [
        "paged.view.toggleGuides",
        "paged.view.showGrid",
        "paged.view.smartGuides",
      ],
      ["paged.view.focusWorkspace"],
    ),
    menu("Insert", [
      "paged.insert.textFrame",
      "paged.insert.rectangle",
      "paged.insert.placeImage",
    ]),
    menu(
      "Arrange",
      object("bringToFront", "bringForward", "sendBackward", "sendToBack"),
      object("group", "ungroup"),
      [{ command: panel("paged.align"), label: "Align…" }],
    ),
    menu("Data", data("generatePages"), data("replaceData")),
    windowMenu(
      [panel(WORKSPACE)],
      [
        "paged.properties",
        "paged.character",
        "paged.paragraph",
        "paged.swatches",
        "paged.layers",
        "paged.pages",
      ].map(panel),
    ),
    HELP_MENU,
  ],
};

const tools = ["type", "rectangle", "hand", "zoom"].map(
  (name) => `paged.tool.${name}`,
);

/** Records are never merged, repeated or placed into the template: that is
 *  what the pages made of it are for. */
export const DATA_FEATURES: Readonly<Record<string, boolean>> = {
  ...Object.fromEntries(
    data(
      "mergeRecords",
      "repeatWithData",
      "lowerBinding",
      "captureDataSet",
      "applyDataSet",
    ).map((id) => [`command:${id}`, false]),
  ),
  // Text, a box for a picture, and what moves the page.
  "tool:paged.tool.*": false,
  "command:paged.tool.activate.paged.tool.*": false,
  ...Object.fromEntries(
    ["paged.tool.select", ...tools].flatMap((id) => [
      [`tool:${id}`, true],
      [`command:paged.tool.activate.${id}`, true],
    ]),
  ),
  "command:paged.file.package": false,
  "command:paged.file.publicationSetup": false,
  "command:paged.file.newFromBrief": false,
  "command:paged.file.newDialog": false,
  "command:paged.file.openPdf": false,
  "command:paged.file.saveAsIdml": false,
};

/** What search offers first. */
export const DATA_SUGGESTIONS: readonly string[] = [
  "paged.file.new",
  "paged.file.openIdml",
  ...data("generatePages", "replaceData", "savePages", "exportPagesPdf"),
];
