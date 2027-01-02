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

// Web as an application of its own (editor ADR 1270): an HTML source and the
// pages it makes. The pages follow the source, so nothing here makes, moves
// or threads a page or a frame, and nothing draws on one.

import type { ApplicationSpec } from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import { NO_PAGE_OBJECTS } from "./features";
import {
  fileMenu,
  HELP_MENU,
  menu,
  panel,
  SETTINGS,
  windowMenu,
  ZOOM,
} from "./menus";

/** The words of these menus, translated where they are shown. */
defineMessages("menu", {
  "New web document…": "New web document…",
});

const WEB = "media.paged.web.command";
const SOURCE = "media.paged.web.panel.source";
const web = (...names: string[]): string[] =>
  names.map((name) => `${WEB}.${name}`);

export const WEB_APPLICATION: ApplicationSpec = {
  id: "web",
  documentKind: "media.paged.web.documentKind.page",
  library: true,
  recovery: true,
  exports: [
    "paged.file.exportPdf",
    `${WEB}.exportHtml`,
    `${WEB}.saveFlattenedCopy`,
  ],
  // The source to the left, its pages in the middle, and nothing else.
  docks: { left: [[SOURCE]], width: { left: 520 } },
  menus: [
    fileMenu({
      make: "New web document…",
      deliver: [
        "paged.file.print",
        "paged.file.exportPdf",
        ...web("exportHtml", "saveFlattenedCopy"),
      ],
    }),
    menu("Edit", ["paged.editor.undo", "paged.editor.redo"], SETTINGS),
    menu("View", web("browserPreview", "redrawPages"), ZOOM, [
      "paged.view.focusWorkspace",
    ]),
    windowMenu([panel(SOURCE), panel("paged.pages")]),
    HELP_MENU,
  ],
};

/** An HTML document has no page objects to work on, and its module's
 *  commands for a frame on someone's page are not registered (web ADR 422).
 */
export const WEB_FEATURES = NO_PAGE_OBJECTS;

/** What search offers first. */
export const WEB_SUGGESTIONS: readonly string[] = [
  "paged.file.new",
  "paged.file.openIdml",
  ...web("browserPreview", "exportHtml"),
  "paged.file.exportPdf",
];
