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
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The target-typed context menus (the Direct Layout brief's 08.13–08.18;
// editor ADR 1248, MN-3; ADR 232 and 1242 §3 as amended). A right-click
// or Shift+F10 builds the menu for what it is about, never the one before:
//
//   text        a text range or caret: explain, comment, clipboard, type;
//   picture     a frame holding a placed picture: its fit, crop, file;
//   objects     the selected objects, with their count in Delete;
//   cell        a table cell: select it, its row, column or table; insert
//               and delete rows and columns, styles;
//   page        an empty spot on a page — that page, whatever is selected;
//   pasteboard  outside the pages: the view only, nothing that edits.
//
// Every row is a command, greyed by its own `when`; a command the editor
// does not register (a profile without it, a module not loaded) leaves its
// row out. A row whose command needs engine support that does not exist
// yet is not offered (ADR 249 as amended). The cell's Select › selects the
// cell, or its row, column or table as a cell range (09.22). The picture
// menu ends with Remove picture, which keeps the empty frame, and Delete
// frame (engine ADR 1397). An object's menu starts with editing (Cut, Copy,
// Paste, Duplicate, Delete; Arrange ›, Group, Lock), goes on with the
// target's own rows, and ends with the actions every object shares, in one
// submenu (ADR 1242 §3 as amended). A module's own rows join the target's
// through the reserved `Context/<target>/…` menu routes.

import type {
  ContextMenuEntry,
  ContextTarget,
  PagedEditor,
} from "@paged-media/shell";
import { CONTEXT_ROUTE, isEnabled } from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import {
  PAGED_EDIT_COPY,
  PAGED_EDIT_CUT,
  PAGED_EDIT_DUPLICATE,
  PAGED_EDIT_PASTE,
  PAGED_EDIT_PASTE_IN_PLACE,
} from "./clipboard-commands";
import {
  PAGED_OBJECT_BRING_FORWARD,
  PAGED_OBJECT_BRING_TO_FRONT,
  PAGED_OBJECT_DELETE,
  PAGED_OBJECT_GROUP,
  PAGED_OBJECT_HIDE,
  PAGED_OBJECT_LOCK,
  PAGED_OBJECT_SEND_BACKWARD,
  PAGED_OBJECT_SEND_TO_BACK,
  PAGED_OBJECT_UNGROUP,
} from "./object";
import {
  PAGED_FILE_PUBLICATION_SETUP,
  PAGED_LAYOUT_MARGINS_COLUMNS,
} from "../app/publication-setup/publication-setup-command";
import { PAGED_EDIT_SELECT_ALL } from "./select-all";
import { verbMenuRows } from "./verb-commands";
import type { CellStyleChoice, StyleChoice } from "./target-commands";
import { PAGED_OBJECT_ADD_CONSTRAINT } from "../constraints/add-constraint";

const M = defineMessages("app.contextMenus", {
  character: "Character",
  paragraph: "Paragraph",
  insertReference: "Insert reference",
  arrange: "Arrange",
  applyStyle: "Apply style",
  applyCellStyle: "Apply cell style",
  select: "Select",
  selectCell: "Cell",
  selectRow: "Row",
  selectColumn: "Column",
  selectTable: "Table",
  insert: "Insert",
  rotateView: "Rotate view",
  editingAids: "Editing aids",
  gridsAndSnapping: "Grids and snapping",
  textWrap: "Text wrap",
  pictureAdjustments: "Picture adjustments",
  lockFrame: "Lock frame",
  deleteFrame: "Delete frame",
  align: "Align",
  deleteObjects:
    "{count, plural, one {Delete object} other {Delete # objects}}",
  documentSetup: "Document setup…",
  marginsAndColumns: "Margins and columns",
  rulerGuides: "Ruler guides",
  addPageAfter: "Add page after {page}…",
  commentOnPage: "Comment on page {page}…",
  deleteRow: "Delete row {row}…",
  deleteColumn: "Delete column {column}…",
  focusWorkspace: "Focus workspace",
});

const PANEL = (id: string) => `paged.panel.show.${id}`;

/** What a context menu is about, with what its rows need of it. */
export type MenuTarget =
  | { kind: "text" }
  | { kind: "picture" }
  | { kind: "objects"; count: number }
  | { kind: "cell"; row: number; column: string }
  | {
      kind: "page";
      pageId: string;
      /** How the page is named: its folio ("7", "iv"), else its number. */
      page: number | string;
    }
  | { kind: "pasteboard" };

/** The document's styles, read as the menu opens: the rows of Apply
 *  style › (text) and Apply cell style › (a cell). */
export interface MenuChoices {
  styles?: readonly StyleChoice[];
  cellStyles?: readonly CellStyleChoice[];
}

type Row = ContextMenuEntry;
const row = (command: string, group: string, more: Partial<Row> = {}): Row => ({
  command,
  group,
  ...more,
});

/** Cut, Copy and Paste of the text, which a text's or a cell's menu starts
 *  with (ADR 1262). */
const textEditingRows = (): Row[] => [
  row(PAGED_EDIT_CUT, "edit"),
  row(PAGED_EDIT_COPY, "edit"),
  row(PAGED_EDIT_PASTE, "edit"),
];

/** 08.13 — a text range or caret. */
function textRows(styles: readonly StyleChoice[]): Row[] {
  return [
    ...textEditingRows(),
    row(PAGED_EDIT_SELECT_ALL, "edit"),
    row("paged.comments.commentOnText", "comment"),
    row(PANEL("paged.character"), "type", { label: t(M.character) }),
    row(PANEL("paged.paragraph"), "type", { label: t(M.paragraph) }),
    // Paragraph styles, then character styles, each a group of the submenu.
    ...styles.map((c) =>
      row(
        "paged.text.applyStyle",
        c.payload.kind === "paragraph" ? "type" : "type.character",
        {
          submenu: t(M.applyStyle),
          label: c.name,
          payload: c.payload,
        },
      ),
    ),
    row("paged.text.clearLocalOverrides", "type"),
    ...[
      "paged.insert.footnote",
      "paged.insert.endnote",
      "paged.insert.crossReference",
      "paged.insert.bookmark",
      "paged.core.insertHyperlink",
    ].map((c) => row(c, "insert", { submenu: t(M.insertReference) })),
    row("paged.text.explainFormatting", "explain"),
    row("paged.text.whyThisBreak", "explain"),
    row("paged.template.makeTextEditable", "template"),
  ];
}

const ARRANGE = [
  PAGED_OBJECT_BRING_TO_FRONT,
  PAGED_OBJECT_BRING_FORWARD,
  PAGED_OBJECT_SEND_BACKWARD,
  PAGED_OBJECT_SEND_TO_BACK,
];

/** What every object's menu starts with (ADR 1242 §3 as amended): the
 *  clipboard, Duplicate and Delete, then the object's place in the stack,
 *  Group and Lock. `frame`: one picture's frame, which Group does not take
 *  alone. */
function editingRows(deleteLabel: string, frame = false): Row[] {
  return [
    row(PAGED_EDIT_CUT, "edit"),
    row(PAGED_EDIT_COPY, "edit"),
    row(PAGED_EDIT_PASTE, "edit"),
    row(PAGED_EDIT_DUPLICATE, "edit"),
    row(PAGED_OBJECT_DELETE, "edit", { label: deleteLabel }),
    ...ARRANGE.map((c) => row(c, "arrange", { submenu: t(M.arrange) })),
    ...(frame
      ? [row(PAGED_OBJECT_LOCK, "arrange", { label: t(M.lockFrame) })]
      : [
          row(PAGED_OBJECT_GROUP, "arrange"),
          row(PAGED_OBJECT_UNGROUP, "arrange"),
          row(PAGED_OBJECT_LOCK, "arrange"),
          row(PAGED_OBJECT_HIDE, "arrange"),
        ]),
  ];
}

/** 08.14 — a frame holding a placed picture: the frame as an object, the
 *  picture (its fit, crop, file, pixels), the frame's path, wrap,
 *  adjustments and link. Two ends, apart: Remove picture keeps the frame
 *  empty, Delete frame takes it away (target-commands/picture.ts). */
function pictureRows(): Row[] {
  return [
    ...editingRows(t(M.deleteFrame), true),
    row("paged.picture.fitImage", "picture"),
    row("paged.picture.fillFrame", "picture"),
    row("paged.picture.crop", "picture"),
    row("paged.picture.replace", "picture"),
    row("paged.picture.editImage", "picture"),
    row("paged.picture.explain", "picture"),
    row("paged.picture.remove", "picture"),
    row("paged.object.editFramePath", "frame"),
    row(PANEL("paged.text-wrap"), "frame", { label: t(M.textWrap) }),
    row(PANEL("paged.picture-adjustments"), "frame", {
      label: t(M.pictureAdjustments),
    }),
    row("paged.links.showInLinks", "frame"),
  ];
}

/** 08.15 — the selected objects (the chooser of the objects under the
 *  point heads it, CanvasContextMenu's `objects`). */
function objectRows(count: number): Row[] {
  return [
    ...editingRows(t(M.deleteObjects, { count })),
    row(PAGED_EDIT_PASTE_IN_PLACE, "objects"),
    row(PANEL("paged.align"), "objects", { label: t(M.align) }),
    row(PAGED_OBJECT_ADD_CONSTRAINT, "objects"),
    row("paged.object.explainSelection", "objects"),
  ];
}

/** 08.16 — a table cell. */
function cellRows(
  target: { row: number; column: string },
  cellStyles: readonly CellStyleChoice[],
): Row[] {
  return [
    ...textEditingRows(),
    row("paged.table.editCellText", "cell"),
    ...(
      [
        ["paged.table.selectCell", M.selectCell],
        ["paged.table.selectRow", M.selectRow],
        ["paged.table.selectColumn", M.selectColumn],
        ["paged.table.selectTable", M.selectTable],
      ] as const
    ).map(([c, label]) =>
      row(c, "cell", { submenu: t(M.select), label: t(label) }),
    ),
    row("paged.table.cellOptions", "options"),
    row("paged.table.formatting", "options"),
    row("paged.table.insertRowAbove", "insert"),
    row("paged.table.insertRowBelow", "insert"),
    row("paged.table.insertColumnLeft", "insert"),
    row("paged.table.insertColumnRight", "insert"),
    ...cellStyles.map((c) =>
      row("paged.table.applyCellStyle", "style", {
        submenu: t(M.applyCellStyle),
        label: c.name,
        payload: c.payload,
      }),
    ),
    row("paged.table.fitRowToContent", "size"),
    row("paged.table.distributeColumns", "size"),
    row("paged.table.deleteRow", "delete", {
      label: t(M.deleteRow, { row: target.row }),
    }),
    row("paged.table.deleteColumn", "delete", {
      label: t(M.deleteColumn, { column: target.column }),
    }),
  ];
}

/** 08.17 — an empty spot on a page: that page's rows. */
function pageRows(target: { pageId: string; page: number | string }): Row[] {
  const onPage = { pageId: target.pageId };
  return [
    row(PAGED_FILE_PUBLICATION_SETUP, "setup", {
      label: t(M.documentSetup),
      payload: { section: "document" },
    }),
    row(PAGED_LAYOUT_MARGINS_COLUMNS, "setup", {
      label: t(M.marginsAndColumns),
    }),
    row(PANEL("paged.guides"), "setup", { label: t(M.rulerGuides) }),
    row("paged.page.applyMaster", "setup", { payload: onPage }),
    row(PAGED_EDIT_PASTE_IN_PLACE, "content"),
    row("paged.insert.placeImage", "content"),
    ...[
      "paged.insert.textFrame",
      "paged.insert.rectangle",
      "paged.insert.ellipse",
      "paged.insert.line",
      "paged.insert.tableDialog",
    ].map((c) => row(c, "content", { submenu: t(M.insert) })),
    row("paged.page.addPageAfter", "pages", {
      payload: onPage,
      label: t(M.addPageAfter, { page: target.page }),
    }),
    row("paged.comments.commentOnPage", "pages", {
      payload: onPage,
      label: t(M.commentOnPage, { page: target.page }),
    }),
    row("paged.view.fitPage", "view"),
  ];
}

const EDITING_AIDS = [
  "paged.view.toggleFrameEdges",
  "paged.view.toggleMarginsColumns",
  "paged.view.toggleGuides",
  "paged.view.toggleBaselineGrid",
  "paged.view.toggleTextThreads",
  "paged.view.toggleHiddenCharacters",
];

const GRIDS = [
  "paged.view.smartGuides",
  "paged.view.toggleSnapToPoints",
  "paged.view.showGrid",
  "paged.view.snapToGrid",
];

/** 08.18 — the pasteboard: the view, nothing that edits. */
function pasteboardRows(): Row[] {
  return [
    row("paged.view.fitSpread", "fit"),
    row("paged.view.zoomFit", "fit"),
    row("paged.view.zoomIn", "zoom"),
    row("paged.view.zoomOut", "zoom"),
    row("paged.view.zoom100", "zoom"),
    ...[
      "paged.view.rotateClockwise",
      "paged.view.rotateCounterclockwise",
      "paged.view.resetRotation",
    ].map((c) => row(c, "aids", { submenu: t(M.rotateView) })),
    ...EDITING_AIDS.map((c) =>
      row(c, "aids", { submenu: t(M.editingAids), checked: false }),
    ),
    ...GRIDS.map((c) =>
      row(c, "aids", { submenu: t(M.gridsAndSnapping), checked: false }),
    ),
    row("paged.view.focusWorkspace", "workspace", {
      label: t(M.focusWorkspace),
      checked: false,
    }),
  ];
}

/** The rows that end `target`'s menu: an object's shared actions. */
const closingRows = (target: MenuTarget): Row[] =>
  target.kind === "objects" || target.kind === "picture" ? verbMenuRows() : [];

/** The host's rows for `target`, without the modules' own. */
export function contextRows(
  target: MenuTarget,
  choices: MenuChoices = {},
): Row[] {
  return [...targetRows(target, choices), ...closingRows(target)];
}

function targetRows(target: MenuTarget, choices: MenuChoices): Row[] {
  switch (target.kind) {
    case "text":
      return textRows(choices.styles ?? []);
    case "picture":
      return pictureRows();
    case "objects":
      return objectRows(target.count);
    case "cell":
      return cellRows(target, choices.cellStyles ?? []);
    case "page":
      return pageRows(target);
    case "pasteboard":
      return pasteboardRows();
  }
}

/** The host's rows inside a module's frame surface, after the bundle's own
 *  (`names`: what those are called, in English): the same order, without a
 *  row the bundle has and without one that does not apply in there. */
export function rowsAfterBundle(
  names: ReadonlySet<string>,
  nameOf: (command: string) => string | undefined,
  applies: (command: string) => boolean,
): Row[] {
  return [
    ...editingRows(t(M.deleteObjects, { count: 1 })).filter((r) => {
      const name = nameOf(r.command);
      return applies(r.command) && !(name !== undefined && names.has(name));
    }),
    ...verbMenuRows(),
  ];
}

/** A registry's menu routes, as the menu reads them. */
interface MenuRoutes {
  routes(): ReadonlyArray<{
    command: string;
    route?: string;
    path: string;
    label: string;
    group?: string;
    order?: number;
    when?: unknown;
    checked?: unknown;
  }>;
  route?(command: string, name?: string): { checked?: unknown } | undefined;
}

/** The checked state the menu bar shows for `command` (its own route's),
 *  as the context menu shows it; undefined for a plain row. */
function checkedOf(
  menus: MenuRoutes,
  command: string,
  paged: unknown,
): boolean | "mixed" | undefined {
  const checked = menus.route?.(command)?.checked;
  if (typeof checked === "function") {
    try {
      const v = (checked as (p: unknown) => unknown)(paged);
      return v === "mixed" ? "mixed" : Boolean(v);
    } catch {
      return undefined;
    }
  }
  return typeof checked === "boolean" || checked === "mixed"
    ? checked
    : undefined;
}

/** The whole menu for `target`: the host's rows with the menu bar's
 *  checked state, the rows modules route to `Context/<target>/…`, and the
 *  shared actions last.
 *  A module's row is a shortcut for where its command applies (Direct
 *  Layout 08.11): it is offered only there, while the command's row in
 *  the menu bar stays and says why it does not apply. A row a bundle
 *  adds through `contribute.menu` is a route named by its address. */
export function contextMenuFor(
  paged: PagedEditor,
  target: MenuTarget,
  choices: MenuChoices = {},
): ContextMenuEntry[] {
  const registries = (
    paged as unknown as {
      registries?: {
        menus?: MenuRoutes;
        commands?: { applicability?(id: string): { state: string } };
      };
    }
  ).registries;
  const menus = registries?.menus;
  const applies = (command: string) =>
    (registries?.commands?.applicability?.(command).state ?? "here") === "here";
  const host = targetRows(target, choices).map((r) =>
    r.checked === undefined || !menus
      ? r
      : { ...r, checked: checkedOf(menus, r.command, paged) ?? false },
  );
  const last = closingRows(target);
  if (!menus) return [...host, ...last];
  const kind: ContextTarget = target.kind;
  const routed = menus
    .routes()
    .filter(
      (m) =>
        [CONTEXT_ROUTE, `${m.path}/${m.label}`].includes(
          m.route ?? CONTEXT_ROUTE,
        ) &&
        m.path.split("/")[0] === "Context" &&
        m.path.split("/")[1] === kind &&
        isEnabled(m.when as never, () => paged) &&
        applies(m.command) &&
        !host.some((r) => r.command === m.command),
    )
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
    .map((m): ContextMenuEntry => ({
      command: m.command,
      group: m.group ?? "modules",
      label: m.label,
    }));
  return [...host, ...routed, ...last];
}
