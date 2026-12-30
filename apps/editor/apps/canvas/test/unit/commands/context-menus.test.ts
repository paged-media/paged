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

// The target-typed context menus (src/commands/context-menus.ts; the
// Direct Layout brief's 08.13–08.18): each target's rows, the counts and
// numbers their labels carry, the page's rows naming the page under the
// pointer, and the pasteboard's rows touching the view only. An object's
// menu starts with editing and ends with the shared actions in one submenu
// (ADR 1242 §3 as amended 2026-12-29). The chooser's rows name an object by
// its name, layer and type or lock (07.09).

import { describe, expect, test } from "bun:test";

import {
  contextMenuFor,
  contextRows,
  type MenuTarget,
} from "../../../src/commands/context-menus";
import {
  describeItem,
  frameSurfaceRows,
  pickLabel,
} from "../../../src/commands/canvas-context-menu";

const commands = (target: MenuTarget) =>
  contextRows(target).map((r) => r.command);

/** What every object's menu starts with, in this order. */
const EDITING = [
  "paged.edit.cut",
  "paged.edit.copy",
  "paged.edit.paste",
  "paged.edit.duplicate",
  "paged.object.delete",
];
/** The shared actions of the submenu: Copy is the menu's own, above. */
const SHARED = [
  "paged.verb.inspect",
  "paged.verb.transform",
  "paged.verb.bindData",
  "paged.verb.style",
  "paged.verb.version",
  "paged.verb.validate",
  "paged.verb.export",
];

describe("each target builds its own menu", () => {
  test("text (08.13): explain, comment, the clipboard, the type panels, Clear local overrides, Insert reference ›", () => {
    const rows = contextRows({ kind: "text" });
    expect(rows.map((r) => r.command)).toEqual(
      expect.arrayContaining([
        "paged.text.explainFormatting",
        "paged.text.whyThisBreak",
        "paged.comments.commentOnText",
        "paged.edit.cut",
        "paged.edit.copy",
        "paged.edit.paste",
        "paged.text.clearLocalOverrides",
        "paged.template.makeTextEditable",
      ]),
    );
    expect(
      rows
        .filter((r) => r.submenu === "Insert reference")
        .map((r) => r.command),
    ).toContain("paged.insert.footnote");
    // No object verbs over a text range.
    expect(rows.some((r) => r.command.startsWith("paged.object."))).toBe(false);
  });

  test("an object's menu starts with editing, then Arrange, Group, Lock, and ends with the shared actions in one submenu", () => {
    const rows = contextRows({ kind: "objects", count: 2 });
    expect(rows.slice(0, 5).map((r) => r.command)).toEqual(EDITING);
    expect(new Set(rows.slice(0, 5).map((r) => r.group)).size).toBe(1);
    // What the menu itself lists, a submenu as one entry.
    const lines = rows
      .map((r) => (r.submenu ? `${r.submenu} ›` : r.command))
      .filter((l, i, all) => l !== all[i - 1]);
    expect(lines.slice(5)).toEqual([
      "Arrange ›",
      "paged.object.group",
      "paged.object.ungroup",
      "paged.object.lock",
      "paged.object.hide",
      "paged.edit.pasteInPlace",
      "paged.panel.show.paged.align",
      "paged.object.addConstraint",
      "paged.object.explainSelection",
      "More actions ›",
    ]);
    for (const kind of ["objects", "picture"] as const) {
      const own = contextRows({ kind, count: 1 } as MenuTarget);
      const shared = own.filter((r) => r.submenu === "More actions");
      expect(shared.map((r) => r.command)).toEqual(SHARED);
      expect(own.slice(-shared.length)).toEqual(shared);
      expect(own.slice(0, 5).map((r) => r.command)).toEqual(EDITING);
    }
  });

  test("no menu names a command twice", () => {
    for (const target of [
      { kind: "text" },
      { kind: "picture" },
      { kind: "objects", count: 2 },
      { kind: "cell", row: 1, column: "A" },
      { kind: "page", pageId: "p1", page: 1 },
      { kind: "pasteboard" },
    ] as MenuTarget[]) {
      const all = commands(target);
      expect(all).toEqual([...new Set(all)]);
      expect(all).not.toContain("paged.verb.copy");
    }
  });

  test("text and a cell's text (08.13, 08.16) start with Cut, Copy and Paste, which act on the text", () => {
    for (const target of [
      { kind: "text" },
      { kind: "cell", row: 1, column: "A" },
    ] as MenuTarget[])
      expect(commands(target).slice(0, 3)).toEqual(EDITING.slice(0, 3));
  });

  test("picture (08.14): editing and the frame, the picture, the frame's own, then Remove picture", () => {
    const rows = contextRows({ kind: "picture" });
    const own = rows.filter((r) => r.group !== "shared");
    expect(own.map((r) => [r.group, r.command])).toEqual([
      ["edit", "paged.edit.cut"],
      ["edit", "paged.edit.copy"],
      ["edit", "paged.edit.paste"],
      ["edit", "paged.edit.duplicate"],
      ["edit", "paged.object.delete"],
      ["arrange", "paged.object.bringToFront"],
      ["arrange", "paged.object.bringForward"],
      ["arrange", "paged.object.sendBackward"],
      ["arrange", "paged.object.sendToBack"],
      ["arrange", "paged.object.lock"],
      ["picture", "paged.picture.fitImage"],
      ["picture", "paged.picture.fillFrame"],
      ["picture", "paged.picture.crop"],
      ["picture", "paged.picture.replace"],
      ["picture", "paged.picture.editImage"],
      ["picture", "paged.picture.explain"],
      ["picture", "paged.picture.remove"],
      ["frame", "paged.object.editFramePath"],
      ["frame", "paged.panel.show.paged.text-wrap"],
      ["frame", "paged.panel.show.paged.picture-adjustments"],
      ["frame", "paged.links.showInLinks"],
    ]);
    expect(rows.find((r) => r.command === "paged.object.lock")?.label).toBe(
      "Lock frame",
    );
    expect(rows.find((r) => r.command === "paged.object.delete")?.label).toBe(
      "Delete frame",
    );
    expect(rows.filter((r) => r.submenu === "Arrange")).toHaveLength(4);
  });

  test("objects (08.15): Delete names the count", () => {
    const rows = contextRows({ kind: "objects", count: 3 });
    expect(rows.find((r) => r.command === "paged.object.delete")?.label).toBe(
      "Delete 3 objects",
    );
    expect(
      contextRows({ kind: "objects", count: 1 }).find(
        (r) => r.command === "paged.object.delete",
      )?.label,
    ).toBe("Delete object");
  });

  test("cell (08.16): row and column named in their deletes", () => {
    const rows = contextRows({ kind: "cell", row: 3, column: "B" });
    expect(rows.find((r) => r.command === "paged.table.deleteRow")?.label).toBe(
      "Delete row 3…",
    );
    expect(
      rows.find((r) => r.command === "paged.table.deleteColumn")?.label,
    ).toBe("Delete column B…");
    expect(commands({ kind: "cell", row: 1, column: "A" })).toEqual(
      expect.arrayContaining([
        "paged.table.insertRowAbove",
        "paged.table.insertColumnRight",
        "paged.table.distributeColumns",
      ]),
    );
  });

  test("Apply style › and Apply cell style › list the document's styles, each with its payload", () => {
    const styles = [
      {
        styleId: "ps1",
        name: "Body",
        payload: { kind: "paragraph" as const, styleId: "ps1" },
      },
      {
        styleId: "cs1",
        name: "Emphasis",
        payload: { kind: "character" as const, styleId: "cs1" },
      },
    ];
    const apply = contextRows({ kind: "text" }, { styles }).filter(
      (r) => r.submenu === "Apply style",
    );
    expect(apply.map((r) => [r.command, r.label, r.payload])).toEqual([
      ["paged.text.applyStyle", "Body", { kind: "paragraph", styleId: "ps1" }],
      [
        "paged.text.applyStyle",
        "Emphasis",
        { kind: "character", styleId: "cs1" },
      ],
    ]);
    // Paragraph and character styles are two groups of the submenu.
    expect(apply[0]!.group).not.toBe(apply[1]!.group);
    const cell = contextRows(
      { kind: "cell", row: 3, column: "B" },
      {
        cellStyles: [
          { styleId: "c1", name: "Header", payload: { styleId: "c1" } },
        ],
      },
    ).filter((r) => r.submenu === "Apply cell style");
    expect(cell.map((r) => [r.command, r.label, r.payload])).toEqual([
      ["paged.table.applyCellStyle", "Header", { styleId: "c1" }],
    ]);
    // No styles read: no empty submenu.
    expect(
      contextRows({ kind: "text" }).some((r) => r.submenu === "Apply style"),
    ).toBe(false);
  });

  test("cell (08.16): Select › the cell, its row, its column or its table", () => {
    const select = contextRows({ kind: "cell", row: 3, column: "B" }).filter(
      (r) => r.submenu === "Select",
    );
    expect(select.map((r) => [r.command, r.label])).toEqual([
      ["paged.table.selectCell", "Cell"],
      ["paged.table.selectRow", "Row"],
      ["paged.table.selectColumn", "Column"],
      ["paged.table.selectTable", "Table"],
    ]);
    // One group: the submenu is one block.
    expect(new Set(select.map((r) => r.group)).size).toBe(1);
  });

  test("page (08.17): the page under the pointer, by number and id, never the selection", () => {
    const rows = contextRows({ kind: "page", pageId: "p7", page: 7 });
    const after = rows.find((r) => r.command === "paged.page.addPageAfter");
    expect(after).toMatchObject({
      label: "Add page after 7…",
      payload: { pageId: "p7" },
    });
    expect(
      rows.find((r) => r.command === "paged.comments.commentOnPage")?.label,
    ).toBe("Comment on page 7…");
    // Nothing that acts on selected objects.
    expect(rows.some((r) => r.command.startsWith("paged.object."))).toBe(false);
    expect(rows.some((r) => r.command === "paged.edit.cut")).toBe(false);
  });

  test("pasteboard (08.18): the view only, nothing that edits", () => {
    const rows = contextRows({ kind: "pasteboard" });
    expect(
      rows.every(
        (r) =>
          r.command.startsWith("paged.view.") ||
          r.command === "paged.view.focusWorkspace",
      ),
    ).toBe(true);
    expect(rows.map((r) => r.command)).toEqual(
      expect.arrayContaining([
        "paged.view.fitSpread",
        "paged.view.zoomFit",
        "paged.view.zoom100",
      ]),
    );
  });

  test("two targets never share a menu: each opening builds its own", () => {
    const text = commands({ kind: "text" });
    const page = commands({ kind: "page", pageId: "p1", page: 1 });
    expect(text).not.toEqual(page);
  });
});

describe("the modules' rows and the bar's checks", () => {
  test("a module's Context/<target>/… route joins that target's menu only, and a toggle shows the bar's state", () => {
    const routes = [
      {
        command: "media.paged.image.command.adjustSelected",
        route: "context",
        path: "Context/picture",
        label: "Edit image",
      },
      {
        command: "media.paged.sheet.command.copy",
        route: "context",
        path: "Context",
        label: "Copy",
      },
    ];
    const paged = {
      registries: {
        menus: {
          routes: () => routes,
          route: (command: string) =>
            command === "paged.view.smartGuides"
              ? { checked: () => true }
              : undefined,
        },
      },
    } as never;
    const picture = contextMenuFor(paged, { kind: "picture" });
    // One of the picture's own rows: ahead of the shared actions.
    const shared = picture.findIndex((r) => r.group === "shared");
    expect(picture[shared - 1]).toMatchObject({
      command: "media.paged.image.command.adjustSelected",
      label: "Edit image",
    });
    expect(
      contextMenuFor(paged, { kind: "text" }).some((r) =>
        r.command.startsWith("media."),
      ),
    ).toBe(false);
    const board = contextMenuFor(paged, { kind: "pasteboard" });
    expect(
      board.find((r) => r.command === "paged.view.smartGuides")?.checked,
    ).toBe(true);
  });

  test("a bundle's row (a route named by its address) is offered only where its command applies", () => {
    const blend = "media.paged.draw.command.blendSelected";
    let state = "here";
    const paged = {
      registries: {
        menus: {
          routes: () => [
            {
              command: blend,
              route: "Context/objects/Make blend",
              path: "Context/objects",
              label: "Make blend",
            },
          ],
        },
        commands: {
          applicability: (id: string) =>
            id === blend ? { state, reason: "Why not" } : { state: "here" },
        },
      },
    } as never;
    const offered = () =>
      contextMenuFor(paged, { kind: "objects", count: 2 }).some(
        (r) => r.command === blend,
      );
    expect(offered()).toBe(true);
    state = "disabled";
    expect(offered()).toBe(false);
  });
});

describe("inside a module's frame surface (ADR 1242 §3 as amended)", () => {
  const editor = (
    own: readonly string[],
    applies: (command: string) => boolean,
  ) =>
    ({
      registries: {
        menus: {
          list: () => [
            { path: "Edit/Cut", command: "paged.edit.cut" },
            { path: "Edit/Copy", command: "paged.edit.copy" },
            { path: "Edit/Paste", command: "paged.edit.paste" },
            { path: "Object/Group", command: "paged.object.group" },
            ...own.map((label, order) => ({
              path: `Context/${label}`,
              command: `media.paged.test.${label}`,
              order,
            })),
          ],
          routes: () => [],
        },
        commands: {
          applicability: (id: string) => ({
            state: applies(id) ? "here" : "disabled",
          }),
        },
      },
    }) as never;

  test("the bundle's rows stay first; the host's follow in the same order, without one the bundle has and without one that does not apply inside", () => {
    // Cut, Copy and Paste follow the context; the objects' rows do not
    // apply inside one.
    const inside = (id: string) => !id.startsWith("paged.object.");
    const sheet = frameSurfaceRows(
      editor(["Cut", "Copy", "Insert rows", "Group"], inside),
    ).map((r) => r.command);
    expect(sheet).toEqual([
      "media.paged.test.Cut",
      "media.paged.test.Copy",
      "media.paged.test.Insert rows",
      "media.paged.test.Group",
      "paged.edit.paste",
      "paged.edit.duplicate",
      ...SHARED,
    ]);
    // A bundle with no rows of its own.
    expect(
      frameSurfaceRows(editor([], () => true))
        .slice(0, 5)
        .map((r) => r.command),
    ).toEqual(EDITING);
  });
});

describe("Select object here (07.09)", () => {
  test("a row names the object, its layer and its type, or that it is locked", () => {
    expect(
      pickLabel({
        name: "Headline",
        layer: "Type",
        kind: "Text frame",
        locked: false,
      }),
    ).toBe("Headline · Type · Text frame");
    expect(
      pickLabel({
        name: "Page number",
        layer: "Folio",
        kind: "Text frame",
        locked: true,
      }),
    ).toBe("Page number · Folio · Locked");
    expect(
      pickLabel({
        name: "Rectangle 2",
        layer: null,
        kind: "Rectangle",
        locked: false,
      }),
    ).toBe("Rectangle 2 · Rectangle");
  });

  test("the name, layer and lock come from the item's properties", () => {
    expect(
      describeItem([
        { path: "itemName", value: { type: "text", value: "Headline" } },
        { path: "itemLayer", value: { type: "text", value: "u12" } },
        { path: "elementLocked", value: { type: "bool", value: true } },
      ]),
    ).toEqual({ name: "Headline", layerId: "u12", locked: true });
    expect(describeItem([])).toEqual({
      name: null,
      layerId: null,
      locked: false,
    });
  });
});
