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

// Which rows, where (chrome/menu/resolve.ts, editor ADR 1265): the general
// editor's menus as the profile keeps them, and an application's own table.

import { describe, expect, test } from "bun:test";

import {
  resolveMenus,
  type MenuSources,
} from "../../../src/chrome/menu/resolve";
import type { MenuNode } from "../../../src/chrome/menu/tree";
import { commandsOfTable } from "../../../src/profile/menu-table";
import { baseProfile } from "../../../src/profile/resolve";
import type { ApplicationMenu } from "../../../src/profile/types";
import type { MenuItemContribution } from "../../../src/registries";

const SHEET = "media.paged.sheet.command";

const items: MenuItemContribution[] = [
  { path: "File/Open…", command: "paged.file.openIdml", order: 20 },
  { path: "File/Save", command: "paged.file.save", order: 30 },
  {
    path: "View/Rulers",
    command: "paged.view.rulers",
    checked: true,
    aliases: ["scale"],
  },
  { path: "Spreadsheets/Insert rows", command: `${SHEET}.insertRows` },
  { path: "Context/Insert rows", command: `${SHEET}.insertRows`, route: "ctx" },
];

const sources = (over: Partial<MenuSources> = {}): MenuSources => ({
  items,
  commands: {
    get: (id) => ({ title: `title of ${id}` }),
    offered: () => true,
  },
  allows: () => true,
  region: baseProfile().regions.menubar,
  table: null,
  place: {
    framed: new Set(["media.paged.sheet"]),
    here: new Set(),
    keptByMode: [],
    applies: () => true,
  },
  ...over,
});

/** The menus as text, a divider as "-". */
const text = (nodes: readonly MenuNode[]): unknown[] =>
  nodes.flatMap((n, i) => [
    ...(i > 0 && nodes[i - 1]!.group !== n.group ? ["-"] : []),
    n.type === "leaf" ? n.label : { [n.label]: text(n.children) },
  ]);
const shown = (from: MenuSources) => {
  const { core, context } = resolveMenus(from);
  return {
    core: core.map(([label]) => label),
    context: context.map(([label]) => label),
  };
};

describe("the general editor's menus", () => {
  test("a module's menu is on the bar where its content is", () => {
    expect(shown(sources())).toEqual({
      core: ["File", "View", "Plugins"],
      context: [],
    });
    const place = { ...sources().place, here: new Set(["media.paged.sheet"]) };
    expect(shown(sources({ place })).context).toEqual(["Spreadsheets"]);
  });

  test("the profile's menu bar keeps and orders them", () => {
    const region = { kind: "list" as const, items: ["View", "File"] };
    expect(shown(sources({ region })).core).toEqual(["View", "File"]);
    expect(resolveMenus(sources({ region: null })).core).toEqual([]);
  });

  test("a row the editor does not offer is in no menu", () => {
    const allows = (path: string) => path !== "View/Rulers";
    const commands = {
      get: () => ({ title: "" }),
      offered: (id: string) => id !== "paged.file.save",
    };
    const { core } = resolveMenus(sources({ allows, commands }));
    expect(core.map(([label]) => label)).toEqual(["File", "Plugins"]);
    expect(text(core[0]![1])).toEqual(["Open…"]);
  });
});

describe("an application's own menus", () => {
  const table: ApplicationMenu[] = [
    {
      menu: "File",
      rows: [
        "paged.file.openIdml",
        { kind: "separator" },
        { command: "paged.file.save", label: "Save workbook" },
      ],
    },
    {
      menu: "Insert",
      rows: [
        `${SHEET}.insertRows`,
        { menu: "More", rows: ["paged.view.rulers"] },
      ],
    },
    { menu: "Empty", rows: ["gone.command"] },
  ];
  const commands = {
    get: (id: string) =>
      id === "gone.command" ? undefined : { title: `title of ${id}` },
    offered: () => true,
  };
  const resolved = resolveMenus(sources({ table, commands }));

  test("the host's and the module's commands stand in the menus it names", () => {
    expect(resolved.context).toEqual([]);
    expect(resolved.core.map(([label, rows]) => [label, text(rows)])).toEqual([
      ["File", ["Open…", "-", "Save workbook"]],
      ["Insert", ["Insert rows", { More: ["Rulers"] }]],
    ]);
  });

  test("a row keeps its command's tick", () => {
    const more = resolved.core[1]![1][1]!;
    expect(more.type === "submenu" && more.children[0]).toMatchObject({
      command: "paged.view.rulers",
      checked: true,
    });
  });

  test("a command without a menu row of its own shows its title", () => {
    const own = [{ menu: "Data", rows: ["sheet.sort"] }];
    const { core } = resolveMenus(sources({ table: own }));
    expect(text(core[0]![1])).toEqual(["title of sheet.sort"]);
  });

  test("what the editor does not offer stays away here too", () => {
    const withheld = {
      ...commands,
      offered: (id: string) => !id.includes("file"),
    };
    const { core } = resolveMenus(sources({ table, commands: withheld }));
    expect(core.map(([label]) => label)).toEqual(["Insert"]);
  });

  test("the commands it names, submenus included", () => {
    expect(commandsOfTable(table)).toEqual([
      "paged.file.openIdml",
      "paged.file.save",
      `${SHEET}.insertRows`,
      "paged.view.rulers",
      "gone.command",
    ]);
  });
});
