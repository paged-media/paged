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

// The menus of an application (editor ADR 1265), made from the same few
// parts: every one opens, saves and closes its files alike, undoes alike and
// has the same help. What is its own (what New makes, what it inserts,
// formats and exports) it names itself. A table is the whole bar: a command
// no row names is not in the menus, and search still finds it.

import type { ApplicationMenu, ApplicationMenuRow } from "@paged-media/shell";

export type Rows = readonly ApplicationMenuRow[];

/** A menu of sections, a line between each two that have rows. */
export function menu(name: string, ...sections: Rows[]): ApplicationMenu {
  const rows = sections
    .filter((s) => s.length > 0)
    .flatMap((s, i): ApplicationMenuRow[] =>
      i === 0 ? [...s] : [{ kind: "separator" }, ...s],
    );
  return { menu: name, rows };
}

/** What the File menu of one application has of its own. */
export interface FileRows {
  /** What its New makes, as the row says it: "New workbook". */
  readonly make: string;
  /** More ways to begin: from a template, from a picture. */
  readonly begin?: Rows;
  /** What is brought into the open document. */
  readonly place?: Rows;
  /** What leaves it beside its own file. */
  readonly deliver?: Rows;
  /** The document's own settings. */
  readonly setup?: Rows;
}

export const fileMenu = (own: FileRows): ApplicationMenu =>
  menu(
    "File",
    [
      { command: "paged.file.new", label: own.make },
      ...(own.begin ?? []),
      "paged.file.openIdml",
      "paged.file.openRecent",
    ],
    [
      "paged.file.savePaged",
      "paged.file.saveAs",
      "paged.file.saveCopy",
      "paged.file.close",
    ],
    own.place ?? [],
    own.setup ?? [],
    own.deliver ?? [],
  );

/** Edit, for an application whose document is pages and objects. */
export const editMenu = (...more: Rows[]): ApplicationMenu =>
  editing(["paged.edit.pasteInPlace", "paged.edit.duplicate"], more);

/** Edit, for one whose document is text. */
export const textEditMenu = (...more: Rows[]): ApplicationMenu =>
  editing([], more);

const editing = (objects: Rows, more: readonly Rows[]): ApplicationMenu =>
  menu(
    "Edit",
    ["paged.editor.undo", "paged.editor.redo"],
    [
      "paged.edit.cut",
      "paged.edit.copy",
      "paged.edit.paste",
      ...objects,
      "paged.edit.selectAll",
    ],
    [
      "paged.edit.find",
      "paged.edit.replace",
      "paged.edit.findNext",
      "paged.edit.findPrevious",
    ],
    ...more,
    SETTINGS,
  );

/** The editor's own settings, last in Edit. */
export const SETTINGS: Rows = [
  {
    menu: "Settings",
    rows: [
      "paged.settings.open",
      {
        menu: "Appearance",
        rows: [
          "paged.view.theme.system",
          "paged.view.theme.light",
          "paged.view.theme.dark",
        ],
      },
    ],
  },
];

/** The zoom rows of a View menu. */
export const ZOOM: Rows = [
  "paged.view.zoomIn",
  "paged.view.zoomOut",
  "paged.view.zoom100",
  "paged.view.fitPage",
];

/** Window: the application's panels, by their commands. */
export const windowMenu = (...panels: Rows[]): ApplicationMenu =>
  menu("Window", ...panels, [
    "paged.workspace.movePanel",
    "paged.workspace.reset",
  ]);

/** The command that shows a panel. */
export const panel = (id: string): string => `paged.panel.show.${id}`;

export const HELP_MENU: ApplicationMenu = menu(
  "Help",
  ["paged.palette.toggle"],
  ["paged.help.docs", panel("paged.keyboard-shortcuts")],
  [
    panel("paged.problems"),
    "paged.help.reportIssue",
    "paged.help.copyVersion",
    "paged.help.version",
  ],
);
