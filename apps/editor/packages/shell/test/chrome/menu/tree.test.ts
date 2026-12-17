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

// The menu bar's MODEL (chrome/menu/tree.ts, `buildMenuTree`): how built-in
// and contributed items merge into one tree — the fixed core menus, the
// Insert-verb relocation, the plugin fold into Plugins ▸ <name>, groups and
// their order (a separator falls between two groups), one row per command.

import { describe, expect, test } from "bun:test";

import {
  buildMenuTree,
  commandNamespaceIs,
  CONTEXT_MENU_ROOT,
  CORE_MENUS,
  someLeaf,
  type MenuLeaf,
  type MenuNode,
  type MenuSubmenu,
} from "../../../src/chrome/menu/tree";
import type { MenuItemContribution } from "../../../src/registries/menu";

const item = (
  path: string,
  command: string,
  extra: Partial<MenuItemContribution> = {},
): MenuItemContribution => ({ path, command, ...extra });

/** A level as `label` / `[submenu]` strings, in render order. */
const labels = (nodes: MenuNode[]) =>
  nodes.map((n) => (n.type === "submenu" ? `[${n.label}]` : n.label));

/** Where the separators fall: the menu bar draws one wherever the group
 *  changes between two neighbours (renderNodes). */
const withSeparators = (nodes: MenuNode[]) => {
  const out: string[] = [];
  nodes.forEach((n, i) => {
    if (i > 0 && n.group !== nodes[i - 1].group) out.push("---");
    out.push(n.type === "submenu" ? `[${n.label}]` : n.label);
  });
  return out;
};

const menu = (tree: Array<[string, MenuNode[]]>, label: string) => {
  const found = tree.find(([l]) => l === label);
  if (!found) throw new Error(`no top-level menu "${label}"`);
  return found[1];
};

const sub = (nodes: MenuNode[], label: string): MenuSubmenu => {
  const s = nodes.find(
    (n): n is MenuSubmenu => n.type === "submenu" && n.label === label,
  );
  if (!s) throw new Error(`no submenu "${label}" in ${labels(nodes)}`);
  return s;
};

describe("the menu model (buildMenuTree)", () => {
  test("the core menus keep their fixed order whatever registered first", () => {
    const tree = buildMenuTree([
      item("Help/About", "h"),
      item("View/Zoom in", "v"),
      item("Window/Layers", "w"),
      item("File/Open…", "f"),
      item("Edit/Undo", "e"),
      item("Layout/Pages", "l"),
      item("Type/Story", "t"),
      item("Object/Group", "o"),
    ]);
    expect(tree.map(([l]) => l)).toEqual([
      "File",
      "Edit",
      "Object",
      "Type",
      "Layout",
      "View",
      "Window",
      "Help",
    ]);
    expect(CORE_MENUS).toEqual([
      "File",
      "Edit",
      "Insert",
      "Object",
      "Type",
      "Layout",
      "View",
      "Plugins",
      "Window",
      "Help",
    ]);
  });

  test("a menu nobody contributes to does not exist; a single-segment path is dropped", () => {
    const tree = buildMenuTree([item("File/Open…", "f"), item("Orphan", "x")]);
    expect(tree.map(([l]) => l)).toEqual(["File"]);
  });

  test("context (plugin) menus follow the core menus, and are folded into Plugins too", () => {
    const tree = buildMenuTree([
      item("Sheet/Insert rows", "media.paged.sheet.command.insertRows"),
      item("File/Open…", "f"),
      item("Draw/Pathfinder/Unite", "media.paged.draw.command.unite"),
    ]);
    expect(tree.map(([l]) => l)).toEqual(["File", "Plugins", "Draw", "Sheet"]);
    const plugins = menu(tree, "Plugins");
    expect(labels(plugins)).toEqual(["[Draw]", "[Sheet]"]);
    // The context copy is untouched by the fold.
    expect(labels(menu(tree, "Draw"))).toEqual(["[Pathfinder]"]);
    expect(labels(sub(plugins, "Draw").children)).toEqual(["[Pathfinder]"]);
  });

  test("submenus nest by path, with the default order 100", () => {
    const tree = buildMenuTree([
      item("Window/Styles/Swatches", "paged.panel.show.paged.swatches"),
      item("Window/Styles/Gradients", "paged.panel.show.paged.gradients"),
      item("Window/Layers", "paged.panel.show.paged.layers", { order: 5 }),
    ]);
    const w = menu(tree, "Window");
    expect(labels(w)).toEqual(["Layers", "[Styles]"]);
    const styles = sub(w, "Styles");
    expect(styles.order).toBe(100);
    // Same group, same order: alphabetical.
    expect(labels(styles.children)).toEqual(["Gradients", "Swatches"]);
  });

  test("a submenu sits where its lowest child does", () => {
    const tree = buildMenuTree([
      item("Object/Arrange/Send to back", "b", { order: 40, group: "arr" }),
      item("Object/Group", "g", { order: 20, group: "grp" }),
      item("Object/Arrange/Bring to front", "f", { order: 10, group: "arr" }),
    ]);
    const o = menu(tree, "Object");
    expect(labels(o)).toEqual(["[Arrange]", "Group"]);
    expect(sub(o, "Arrange").order).toBe(10);
    expect(labels(sub(o, "Arrange").children)).toEqual([
      "Bring to front",
      "Send to back",
    ]);
  });

  test("groups rank by their lowest member; members sort inside; a separator divides groups", () => {
    const tree = buildMenuTree([
      item("File/Export PDF…", "pdf", { order: 58, group: "produce" }),
      item("File/Save (.paged)", "save", { order: 31, group: "save" }),
      item("File/Open PDF…", "openPdf", { order: 15, group: "open" }),
      item("File/Save As IDML…", "saveIdml", { order: 33, group: "save" }),
      item("File/Open…", "open", { order: 10, group: "open" }),
    ]);
    expect(withSeparators(menu(tree, "File"))).toEqual([
      "Open…",
      "Open PDF…",
      "---",
      "Save (.paged)",
      "Save As IDML…",
      "---",
      "Export PDF…",
    ]);
  });

  test("a contributed item merges into a built-in menu at its own order (Edit: Undo first)", () => {
    const builtIn = [
      item("Edit/Undo", "paged.editor.undo", { order: -20, group: "undo" }),
      item("Edit/Redo", "paged.editor.redo", { order: -10, group: "undo" }),
      item("Edit/Select all", "paged.edit.selectAll", {
        order: 10,
        group: "select",
      }),
    ];
    const contributed = [
      item("Edit/Selection to mask", "media.paged.image.command.toMask", {
        order: 5,
        group: "image",
      }),
    ];
    for (const items of [
      [...builtIn, ...contributed],
      [...contributed, ...builtIn],
    ]) {
      expect(withSeparators(menu(buildMenuTree(items), "Edit"))).toEqual([
        "Undo",
        "Redo",
        "---",
        "Selection to mask",
        "---",
        "Select all",
      ]);
    }
  });

  test("Insert verbs filed under a core menu gather in Insert; a context menu keeps its own", () => {
    const tree = buildMenuTree([
      item("Object/Insert spreadsheet…", "media.paged.sheet.command.insert"),
      item("Layout/Insert page", "paged.insert.newPage"),
      item("Sheet/Insert rows", "media.paged.sheet.command.insertRows"),
      // Deeper than two segments: stays where it was put.
      item("Object/Insert/Text frame", "paged.insert.textFrame"),
    ]);
    expect(labels(menu(tree, "Insert"))).toEqual(["Page", "Spreadsheet…"]);
    expect(labels(menu(tree, "Sheet"))).toEqual(["Insert rows"]);
    expect(labels(menu(tree, "Object"))).toEqual(["[Insert]"]);
  });

  test("one command, one row per level", () => {
    const tree = buildMenuTree([
      item("View/Zoom in", "paged.view.zoomIn"),
      item("View/Zoom in (again)", "paged.view.zoomIn"),
      item("View/Sub/Zoom in", "paged.view.zoomIn"),
    ]);
    const v = menu(tree, "View");
    expect(labels(v)).toEqual(["[Sub]", "Zoom in"]);
    expect(labels(sub(v, "Sub").children)).toEqual(["Zoom in"]);
  });

  test("a plugin's own menu merges with its panels under Plugins ▸ <name>, without duplicates", () => {
    const tree = buildMenuTree([
      // The shell's Window-menu derivation files a plugin panel here.
      item(
        "Plugins/Data/Data sources",
        "paged.panel.show.media.paged.data.panel.sources",
        { group: "panels", groupLabel: "Panels" },
      ),
      // The plugin's own top-level menu opens the same panel, and more.
      item(
        "Data/Data sources…",
        "paged.panel.show.media.paged.data.panel.sources",
      ),
      item("Data/Run query", "media.paged.data.command.runQuery"),
      item("Draw/Stroke", "paged.panel.show.media.paged.draw.panel.stroke", {
        group: "panels",
      }),
    ]);
    const data = sub(menu(tree, "Plugins"), "Data");
    const commands = data.children
      .filter((n): n is MenuLeaf => n.type === "leaf")
      .map((n) => n.command);
    // The panel command appears once.
    expect(
      commands.filter(
        (c) => c === "paged.panel.show.media.paged.data.panel.sources",
      ),
    ).toHaveLength(1);
    expect(commands).toContain("media.paged.data.command.runQuery");
    // Every plugin submenu is one alphabetical section with no heading.
    for (const n of menu(tree, "Plugins")) {
      expect(n.group).toBe("plugins");
      expect(n.groupLabel).toBeUndefined();
      expect(n.order).toBe(0);
    }
    expect(labels(menu(tree, "Plugins"))).toEqual(["[Data]", "[Draw]"]);
  });

  test("a plugin panel named like one of its command submenus moves into it as '<name> panel'", () => {
    const tree = buildMenuTree([
      item(
        "Plugins/Draw/Appearance",
        "paged.panel.show.media.paged.draw.panel.appearance",
        { group: "panels" },
      ),
      item("Draw/Appearance/Add fill", "media.paged.draw.command.addFill", {
        order: 10,
      }),
      item("Draw/Appearance/Add stroke", "media.paged.draw.command.addStroke", {
        order: 20,
      }),
    ]);
    const draw = sub(menu(tree, "Plugins"), "Draw");
    expect(labels(draw.children)).toEqual(["[Appearance]"]);
    expect(labels(sub(draw.children, "Appearance").children)).toEqual([
      "Appearance panel",
      "Add fill",
      "Add stroke",
    ]);
  });

  test("a leaf carries what the bar renders: when, labelFor, seam, label kind, icon, accelerator, heading", () => {
    const when = () => true;
    const labelFor = () => "Undo Brush stroke";
    const [[, nodes]] = buildMenuTree([
      item("Edit/Undo", "paged.editor.undo", {
        when,
        labelFor,
        accelerator: "cmd+z",
        icon: "ui-undo",
        group: "undo",
        groupLabel: "History",
      }),
      item("Edit/Soon", "paged.soon", { disabled: true }),
      item("Edit/Version", "paged.help.version", { kind: "label" }),
      item("Edit/Mixed", "paged.mixed", { checked: "mixed" }),
    ]);
    const undo = nodes.find(
      (n): n is MenuLeaf => n.type === "leaf" && n.label === "Undo",
    )!;
    expect(undo).toMatchObject({
      command: "paged.editor.undo",
      accelerator: "cmd+z",
      icon: "ui-undo",
      group: "undo",
      groupLabel: "History",
    });
    expect(undo.when).toBe(when);
    expect(undo.labelFor).toBe(labelFor);
    const soon = nodes.find((n) => n.label === "Soon") as MenuLeaf;
    expect(soon.disabled).toBe(true);
    const version = nodes.find((n) => n.label === "Version") as MenuLeaf;
    expect(version.kind).toBe("label");
    // Editor ADR 1248 — a route's tri-state toggle reaches the leaf.
    const mixed = nodes.find((n) => n.label === "Mixed") as MenuLeaf;
    expect(mixed.checked).toBe("mixed");
  });
});

describe("what the bar leaves off, and what it folds", () => {
  test("`Context/…` rows belong to a frame's right-click menu, not to the bar", () => {
    const tree = buildMenuTree([
      item(`${CONTEXT_MENU_ROOT}/Sheet/Insert row`, "media.paged.sheet.x"),
      item("File/Open…", "f"),
    ]);
    expect(tree.map(([l]) => l)).toEqual(["File"]);
  });

  test("a panel row named like the plugin's own row that opens it goes; the plugin's word stays", () => {
    const tree = buildMenuTree([
      item(
        "Plugins/Data/Data query",
        "paged.panel.show.media.paged.data.panel.query",
        { group: "panels" },
      ),
      item("Data/Data query…", "media.paged.data.command.openQuery"),
      item(
        "Plugins/Data/Sources",
        "paged.panel.show.media.paged.data.panel.sources",
        { group: "panels" },
      ),
    ]);
    const data = sub(menu(tree, "Plugins"), "Data");
    expect(labels(data.children).sort()).toEqual(["Data query…", "Sources"]);
  });

  test("the core menus are the bar's fixed set", () => {
    expect(CORE_MENUS[0]).toBe("File");
    expect(CORE_MENUS).toContain("Plugins");
    expect(CORE_MENUS.at(-1)).toBe("Help");
  });
});

describe("the context-menu helpers", () => {
  test("a command, or the panel-show form, is in a namespace by prefix", () => {
    expect(
      commandNamespaceIs("media.paged.draw.command.unite", "media.paged.draw"),
    ).toBe(true);
    expect(
      commandNamespaceIs(
        "paged.panel.show.media.paged.draw.panel.stroke",
        "media.paged.draw",
      ),
    ).toBe(true);
    // A namespace is whole segments: `drawing` is not `draw`.
    expect(
      commandNamespaceIs("media.paged.drawing.command.x", "media.paged.draw"),
    ).toBe(false);
    expect(commandNamespaceIs("media.paged.draw", "media.paged.draw")).toBe(
      false,
    );
  });

  test("someLeaf looks through every submenu", () => {
    const [[, nodes]] = buildMenuTree([
      item("Object/Arrange/Bring to front", "front"),
      item("Object/Group", "group"),
    ]);
    expect(someLeaf(nodes, (l) => l.command === "front")).toBe(true);
    expect(someLeaf(nodes, (l) => l.command === "group")).toBe(true);
    expect(someLeaf(nodes, (l) => l.command === "nope")).toBe(false);
    expect(someLeaf([], () => true)).toBe(false);
  });

  test("a row's outerGroup places its outermost submenu; inside, the rows keep their sections (MN-3)", () => {
    const [[, nodes]] = buildMenuTree([
      item("Type/Paragraph styles", "styles", { group: "styles", order: 20 }),
      item("Type/Character formatting/Bold", "bold", {
        group: "emphasis",
        groupLabel: "Emphasis",
        outerGroup: "formatting",
        order: 30.01,
      }),
      item("Type/Character formatting/All caps", "caps", {
        group: "case",
        groupLabel: "Case and position",
        outerGroup: "formatting",
        order: 30.05,
      }),
      item("Type/Glyphs", "glyphs", { group: "insert", order: 40 }),
    ]);
    expect(withSeparators(nodes)).toEqual([
      "Paragraph styles",
      "---",
      "[Character formatting]",
      "---",
      "Glyphs",
    ]);
    const sub = nodes.find((n): n is MenuSubmenu => n.type === "submenu")!;
    expect(sub.group).toBe("formatting");
    expect(sub.groupLabel).toBeUndefined();
    expect(withSeparators(sub.children)).toEqual(["Bold", "---", "All caps"]);
    expect(sub.children.map((n) => n.groupLabel)).toEqual([
      "Emphasis",
      "Case and position",
    ]);
  });

  test("a deeper submenu takes its row's own group and heading", () => {
    const [[, nodes]] = buildMenuTree([
      item("Edit/Settings…", "settings", { group: "settings", order: 75 }),
      item("Edit/Settings/Appearance/Light", "light", {
        group: "settings-app",
        groupLabel: "Application",
        outerGroup: "settings",
        order: 76,
      }),
    ]);
    const settings = nodes.find((n): n is MenuSubmenu => n.type === "submenu")!;
    expect(settings.group).toBe("settings");
    const appearance = settings.children[0] as MenuSubmenu;
    expect(appearance).toMatchObject({
      label: "Appearance",
      group: "settings-app",
      groupLabel: "Application",
    });
  });

  test("an external row says so to the bar", () => {
    const [[, nodes]] = buildMenuTree([
      item("Help/Documentation", "docs", { external: true }),
    ]);
    expect((nodes[0] as MenuLeaf).external).toBe(true);
  });
});
