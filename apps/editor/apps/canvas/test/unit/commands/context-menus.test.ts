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
// pointer, and the pasteboard's rows touching the view only. The chooser's
// rows name an object by its name, layer and type or lock (07.09).

import { describe, expect, test } from "bun:test";

import {
  contextMenuFor,
  contextRows,
  type MenuTarget,
} from "../../../src/commands/context-menus";
import {
  describeItem,
  pickLabel,
} from "../../../src/commands/canvas-context-menu";

const commands = (target: MenuTarget) =>
  contextRows(target).map((r) => r.command);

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

  test("picture (08.14): the picture, the frame, the frame as an object, then Delete frame", () => {
    const rows = contextRows({ kind: "picture" });
    const own = rows.filter((r) => r.group !== "verbs");
    expect(own.map((r) => [r.group, r.command])).toEqual([
      ["picture", "paged.picture.fitImage"],
      ["picture", "paged.picture.fillFrame"],
      ["picture", "paged.picture.crop"],
      ["picture", "paged.picture.replace"],
      ["picture", "paged.picture.editImage"],
      ["picture", "paged.picture.explain"],
      ["frame", "paged.object.editFramePath"],
      ["frame", "paged.panel.show.paged.text-wrap"],
      ["frame", "paged.panel.show.paged.picture-adjustments"],
      ["frame", "paged.links.showInLinks"],
      ["object", "paged.edit.cut"],
      ["object", "paged.edit.copy"],
      ["object", "paged.object.bringToFront"],
      ["object", "paged.object.bringForward"],
      ["object", "paged.object.sendBackward"],
      ["object", "paged.object.sendToBack"],
      ["object", "paged.object.lock"],
      ["delete", "paged.object.delete"],
    ]);
    expect(rows.find((r) => r.command === "paged.object.lock")?.label).toBe(
      "Lock frame",
    );
    expect(rows.find((r) => r.command === "paged.object.delete")?.label).toBe(
      "Delete frame",
    );
    expect(rows.filter((r) => r.submenu === "Arrange")).toHaveLength(4);
    // Remove picture waits for an operation that empties a frame (ADR 249,
    // amended 2026-12-18): no row.
    expect(rows.some((r) => r.command === "paged.picture.remove")).toBe(false);
  });

  test("objects (08.15): Delete names the count; the verbs stay a group (ADR 1242 §3, as amended)", () => {
    const rows = contextRows({ kind: "objects", count: 3 });
    expect(rows.find((r) => r.command === "paged.object.delete")?.label).toBe(
      "Delete 3 objects",
    );
    expect(
      contextRows({ kind: "objects", count: 1 }).find(
        (r) => r.command === "paged.object.delete",
      )?.label,
    ).toBe("Delete object");
    expect(rows.some((r) => r.group === "verbs")).toBe(true);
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

  test("a row whose command needs engine support that does not exist is not offered (ADR 249 as amended)", () => {
    const all = (
      [
        { kind: "text" },
        { kind: "picture" },
        { kind: "objects", count: 2 },
        { kind: "cell", row: 1, column: "A" },
        { kind: "page", pageId: "p1", page: 1 },
        { kind: "pasteboard" },
      ] as const
    ).flatMap((target) => commands(target));
    for (const missing of [
      "paged.table.selectRow",
      "paged.table.selectColumn",
      "paged.table.selectTable",
    ])
      expect(all).not.toContain(missing);
    expect(all).toContain("paged.table.selectCell");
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
    expect(picture.at(-1)).toMatchObject({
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
