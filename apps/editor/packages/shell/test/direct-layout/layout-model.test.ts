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

// The Direct Layout workspace's layout model v2 (layout/direct/
// layout-model.ts, editor ADR 1251): the migration of the cockpit's v1
// blobs by panel id, unknown ids and fields kept, the round trip, auto-
// collapse never stored, the tab operations, and the workspace's own undo
// stack.

import { describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import {
  DEFAULT_GROUPS,
  DEFAULT_DOCK_WIDTH,
} from "../../src/layout/direct/composition";
import {
  addTab,
  carryUnrecorded,
  closeTab,
  replaceTab,
  createWorkspaceHistory,
  defaultLayout,
  defaultWorkspace,
  dockWidth,
  locate,
  migrateFromV1,
  MODE_GROUPS,
  modeWorkspace,
  moveTab,
  openTab,
  parkedPanels,
  parseLayout,
  renamePanels,
  resetArrangement,
  resolveLayout,
  RESTORED_GROUP,
  serializeLayout,
  setPinned,
  updateWorkspace,
  workspaceOf,
  type CockpitV1Mode,
  type DocksV1Mode,
  type LayoutV2,
  type WorkspaceLayout,
} from "../../src/layout/direct/layout-model";

/** Every tab id of a workspace's dock, group by group. */
const tabsOf = (ws: WorkspaceLayout, dock: string) =>
  (ws.docks[dock]?.groups ?? []).map((g) => [g.id, g.tabs.map((t) => t.id)]);
const activeOf = (ws: WorkspaceLayout, group: string) =>
  Object.values(ws.docks)
    .flatMap((d) => d.groups)
    .find((g) => g.id === group)?.active;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

describe("the default arrangement (brief ch07)", () => {
  test("left: Pages and Masters over Layers and Stories; right: three groups", () => {
    const ws = defaultWorkspace();
    expect(tabsOf(ws, "left")).toEqual([
      ["left.pages", ["paged.pages", "paged.master-pages"]],
      ["left.layers", ["paged.layers", "paged.stories"]],
    ]);
    expect(tabsOf(ws, "right")).toEqual([
      ["right.styles", ["paged.paragraph-styles", "paged.library"]],
      ["right.paragraph", ["paged.paragraph", "paged.text-wrap"]],
      ["right.swatches", ["paged.swatches", "paged.color", "paged.stroke"]],
    ]);
    expect(activeOf(ws, "right.swatches")).toBe("paged.swatches");
    expect(dockWidth(ws, "left")).toBe(DEFAULT_DOCK_WIDTH.left);
    expect(dockWidth(ws, "right")).toBe(DEFAULT_DOCK_WIDTH.right);
    expect(DEFAULT_GROUPS.left.length + DEFAULT_GROUPS.right.length).toBe(5);
  });

  test("a workspace that was never saved reads as the default", () => {
    expect(workspaceOf(defaultLayout(), "design")).toEqual(defaultWorkspace());
  });
});

describe("what a workflow mode's workspace opens with", () => {
  const CHECK = { left: "paged.check", right: ["paged.output-readiness"] };
  const opensWith = (name: string) =>
    modeWorkspace(name === "prepress" ? CHECK : {});

  test("the mode's own panels lead their dock, above the brief's groups", () => {
    const ws = modeWorkspace(CHECK);
    expect(tabsOf(ws, "left")).toEqual([
      [MODE_GROUPS.left, ["paged.check"]],
      ...tabsOf(defaultWorkspace(), "left"),
    ]);
    expect(tabsOf(ws, "right")).toEqual([
      [MODE_GROUPS.right, ["paged.output-readiness"]],
      ...tabsOf(defaultWorkspace(), "right"),
    ]);
    expect(activeOf(ws, MODE_GROUPS.left)).toBe("paged.check");
    expect(modeWorkspace({})).toEqual(defaultWorkspace());
  });

  test("an application's own arrangement stands in place of the brief's", () => {
    const ws = modeWorkspace({
      left: "paged.pages",
      docks: { right: [["a", "b"], ["paged.layers"]] },
    });
    expect(tabsOf(ws, "left")).toEqual([]);
    expect(tabsOf(ws, "right")).toEqual([
      ["right.application.0", ["a", "b"]],
      ["right.application.1", ["paged.layers"]],
    ]);
    expect(activeOf(ws, "right.application.0")).toBe("a");
    expect(ws.docks.right.width).toBeNull();
    const wide = modeWorkspace({
      docks: { left: [["a"]], width: { left: 520 } },
    });
    expect([wide.docks.left.width, wide.docks.right.width]).toEqual([
      520,
      null,
    ]);
    // A panel opens on the side it asks for, in a dock without groups too.
    const opened = openTab(ws, "paged.info", "left");
    expect(tabsOf(opened, "left")).toEqual([["left.opened", ["paged.info"]]]);
  });

  test("a panel the brief's groups hold is shown there, never twice", () => {
    const ws = modeWorkspace({
      left: "paged.stories",
      right: ["paged.character", "paged.paragraph", "paged.story-inspector"],
    });
    expect(tabsOf(ws, "left")).toEqual(tabsOf(defaultWorkspace(), "left"));
    expect(activeOf(ws, "left.layers")).toBe("paged.stories");
    expect(tabsOf(ws, "right")).toEqual([
      [MODE_GROUPS.right, ["paged.character", "paged.story-inspector"]],
      ...tabsOf(defaultWorkspace(), "right"),
    ]);
    expect(activeOf(ws, MODE_GROUPS.right)).toBe("paged.character");
  });

  test("a change starts from it, Undo returns to it and Reset gives it back", () => {
    const layout = defaultLayout();
    const changed = updateWorkspace(
      layout,
      "prepress",
      (ws) => closeTab(ws, "paged.output-readiness"),
      opensWith,
    );
    const ws = workspaceOf(changed, "prepress", opensWith);
    expect(locate(ws, "paged.output-readiness")).toBeNull();
    expect(locate(ws, "paged.check")).not.toBeNull();
    expect(workspaceOf(changed, "design", opensWith)).toEqual(
      defaultWorkspace(),
    );
    const undone = carryUnrecorded(changed, layout, null, opensWith);
    expect(
      locate(workspaceOf(undone, "prepress"), "paged.output-readiness"),
    ).not.toBeNull();
    expect(resetArrangement(ws, opensWith("prepress"))).toEqual(
      modeWorkspace(CHECK),
    );
  });

  test("a workspace left behind keeps the panels no other shows, by group", () => {
    const check = modeWorkspace(CHECK);
    const design = openTab(defaultWorkspace(), "paged.object-styles", "right");
    const at = locate(design, "paged.object-styles")!.group.id;
    expect([...parkedPanels(design, [check], "left")]).toEqual([
      [MODE_GROUPS.left, ["paged.check"]],
    ]);
    expect([...parkedPanels(check, [design, design], "right")]).toEqual([
      [at, ["paged.object-styles"]],
    ]);
    expect([...parkedPanels(design, [], "right")]).toEqual([]);
  });

  test("the cockpit's tabs of a mode migrate beside its left panel", () => {
    const layout = migrateFromV1(
      {
        prepress: {
          rightTabs: ["paged.object-styles"],
          activeTab: "paged.object-styles",
        },
      },
      { prepress: { left: 300 }, data: { left: 280 } },
      (mode) => (mode === "prepress" ? CHECK : { right: ["x.data"] }),
    )!;
    const check = workspaceOf(layout, "prepress");
    expect(locate(check, "paged.check")?.group.id).toBe(MODE_GROUPS.left);
    // The tabs are the user's: one they closed does not come back.
    expect(locate(check, "paged.output-readiness")).toBeNull();
    expect(locate(check, "paged.object-styles")?.group.id).toBe(RESTORED_GROUP);
    // No stored tabs: the mode's own.
    expect(locate(workspaceOf(layout, "data"), "x.data")?.group.id).toBe(
      MODE_GROUPS.right,
    );
  });
});

describe("migration of paged.cockpit.v1 and paged.cockpit.docks.v1", () => {
  type Row = {
    name: string;
    cockpit: Record<string, CockpitV1Mode>;
    docks: Record<string, DocksV1Mode>;
    check: (layout: LayoutV2 | null) => void;
  };
  const rows: Row[] = [
    {
      name: "nothing stored → nothing to migrate (the default stands)",
      cockpit: {},
      docks: {},
      check: (layout) => expect(layout).toBeNull(),
    },
    {
      name: "tabs that have a default home stay there; the active one is raised",
      cockpit: {
        design: {
          rightTabs: ["paged.paragraph", "paged.color"],
          activeTab: "paged.color",
        },
      },
      docks: {},
      check: (layout) => {
        const ws = layout!.workspaces.design!;
        expect(tabsOf(ws, "right")).toEqual(
          tabsOf(defaultWorkspace(), "right"),
        );
        expect(activeOf(ws, "right.swatches")).toBe("paged.color");
      },
    },
    {
      name: "tabs without a home join one restored group, in order, unknown ids kept",
      cockpit: {
        prepress: {
          rightTabs: [
            "paged.properties",
            "media.example.missing-plugin",
            "paged.properties",
            "paged.swatches",
          ],
          activeTab: "media.example.missing-plugin",
        },
      },
      docks: {},
      check: (layout) => {
        const ws = layout!.workspaces.prepress!;
        const restored = ws.docks.right!.groups.at(-1)!;
        expect(restored.id).toBe(RESTORED_GROUP);
        expect(restored.tabs.map((t) => t.id)).toEqual([
          "paged.properties",
          "media.example.missing-plugin",
        ]);
        expect(restored.active).toBe("media.example.missing-plugin");
        expect(restored.tabs.map((t) => t.order)).toEqual([0, 1]);
      },
    },
    {
      name: "an active tab of the left dock is raised there",
      cockpit: { content: { rightTabs: [], activeTab: "paged.stories" } },
      docks: {},
      check: (layout) => {
        const ws = layout!.workspaces.content!;
        expect(activeOf(ws, "left.layers")).toBe("paged.stories");
        expect(ws.docks.right!.groups.map((g) => g.id)).not.toContain(
          RESTORED_GROUP,
        );
      },
    },
    {
      name: "widths, the left pin and the form column's width are kept",
      cockpit: {},
      docks: { data: { left: 300, right: 400, form: 360, leftPinned: true } },
      check: (layout) => {
        const ws = layout!.workspaces.data!;
        expect(ws.docks.left!.width).toBe(300);
        expect(ws.docks.right!.width).toBe(400);
        expect(ws.docks.left!.pinned).toBe(true);
        expect(ws.docks.form).toEqual({ width: 360, groups: [] });
        // The groups are the default's.
        expect(tabsOf(ws, "left")).toEqual(tabsOf(defaultWorkspace(), "left"));
      },
    },
    {
      name: "each mode becomes a workspace of its name",
      cockpit: {
        design: { rightTabs: ["paged.swatches"], activeTab: "paged.swatches" },
      },
      docks: { export: { right: 280 } },
      check: (layout) => {
        expect(Object.keys(layout!.workspaces).sort()).toEqual([
          "design",
          "export",
        ]);
        expect(layout!.workspaces.export!.docks.right!.width).toBe(280);
        expect(layout!.autoCollapsed).toEqual([]);
        expect(layout!.schemaVersion).toBe(2);
      },
    },
  ];
  for (const row of rows) {
    test(row.name, () => {
      covers("setting:paged.layout.v2");
      // On a copy: the v1 values are never changed.
      const cockpit = deepFreeze(structuredClone(row.cockpit));
      const docks = deepFreeze(structuredClone(row.docks));
      row.check(migrateFromV1(cockpit, docks));
      expect(cockpit).toEqual(row.cockpit);
      expect(docks).toEqual(row.docks);
    });
  }

  test("resolve order: a usable v2 wins; else v1 migrated; else the default", () => {
    covers("setting:paged.layout.v2");
    let v1Read = 0;
    const v1 = () => {
      v1Read += 1;
      return {
        cockpit: { design: { rightTabs: ["paged.color"], activeTab: null } },
        docks: {},
      };
    };
    const stored = serializeLayout(defaultLayout());
    expect(resolveLayout(JSON.parse(stored), v1).source).toBe("stored");
    expect(v1Read).toBe(0);
    expect(resolveLayout({ schemaVersion: 3 }, v1).source).toBe("migrated");
    expect(resolveLayout("garbage", v1).source).toBe("migrated");
    expect(resolveLayout(null, () => ({ cockpit: {}, docks: {} })).source).toBe(
      "default",
    );
  });
});

describe("unknown ids and fields are kept", () => {
  const stored = {
    schemaVersion: 2,
    futureRootField: { kept: true },
    barPins: { "paged.text": ["font", "size"] },
    toolPins: { rail: ["tool.pen"] },
    collapsed: ["right.styles", 7],
    autoCollapsed: ["left.pages"],
    workspaces: {
      design: {
        futureWorkspaceField: "kept",
        lastGroup: { "paged.layers": "left.layers", bad: 3 },
        docks: {
          left: {
            width: 280,
            futureDockField: 1,
            groups: [
              {
                id: "left.pages",
                active: "media.example.unregistered",
                futureGroupField: [1, 2],
                tabs: [
                  {
                    id: "media.example.unregistered",
                    order: 1,
                    height: 220,
                    pinned: true,
                    temporary: false,
                    futureTabField: "kept",
                  },
                  { id: "paged.pages", order: 0 },
                ],
              },
            ],
          },
          bottom: { width: null, groups: [] },
        },
      },
    },
  };

  test("a panel this editor does not know stays in the layout, with its fields", () => {
    covers("setting:paged.layout.v2");
    const layout = parseLayout(structuredClone(stored))!;
    const ws = layout.workspaces.design!;
    const group = ws.docks.left!.groups[0]!;
    // Sorted by their order; the unregistered panel keeps its place.
    expect(group.tabs.map((t) => t.id)).toEqual([
      "paged.pages",
      "media.example.unregistered",
    ]);
    expect(group.active).toBe("media.example.unregistered");
    expect(group.tabs[1]).toMatchObject({
      height: 220,
      pinned: true,
      futureTabField: "kept",
    });
    expect(group.futureGroupField).toEqual([1, 2]);
    expect(ws.docks.left!.futureDockField).toBe(1);
    expect(ws.docks.bottom).toEqual({ width: null, groups: [] });
    expect(ws.futureWorkspaceField).toBe("kept");
    expect(ws.lastGroup).toEqual({ "paged.layers": "left.layers" });
    expect(layout.futureRootField).toEqual({ kept: true });
    expect(layout.barPins).toEqual({ "paged.text": ["font", "size"] });
    expect(layout.toolPins).toEqual({ rail: ["tool.pen"] });
    expect(layout.collapsed).toEqual(["right.styles"]);
  });

  test("they survive the round trip", () => {
    covers("setting:paged.layout.v2");
    const once = parseLayout(structuredClone(stored))!;
    const twice = parseLayout(JSON.parse(serializeLayout(once)))!;
    expect(twice).toEqual(once);
    expect(
      twice.workspaces.design!.docks.left!.groups[0]!.tabs[1]!.futureTabField,
    ).toBe("kept");
  });

  test("auto-collapse is never read back and never stored", () => {
    covers("setting:paged.layout.v2");
    const layout = parseLayout(structuredClone(stored))!;
    expect(layout.autoCollapsed).toEqual([]);
    const live: LayoutV2 = { ...layout, autoCollapsed: ["right.swatches"] };
    expect(JSON.parse(serializeLayout(live)).autoCollapsed).toEqual([]);
    // The user's own closure is stored.
    expect(JSON.parse(serializeLayout(live)).collapsed).toEqual([
      "right.styles",
    ]);
  });

  test("a panel named twice lives in the first group that names it", () => {
    const layout = parseLayout({
      schemaVersion: 2,
      workspaces: {
        w: {
          docks: {
            right: {
              groups: [
                { id: "a", tabs: [{ id: "p" }, { id: "q" }] },
                { id: "b", tabs: [{ id: "p" }, { id: "r" }] },
                { id: "a", tabs: [{ id: "s" }] },
              ],
            },
          },
        },
      },
    })!;
    expect(tabsOf(layout.workspaces.w!, "right")).toEqual([
      ["a", ["p", "q"]],
      ["b", ["r"]],
    ]);
  });

  test("what is not a v2 layout is refused, never half-read", () => {
    for (const raw of [null, 3, "x", [], {}, { schemaVersion: 1 }])
      expect(parseLayout(raw)).toBeNull();
  });
});

describe("tab operations", () => {
  test("a closed panel returns to the group it was closed from", () => {
    let ws = defaultWorkspace();
    ws = closeTab(ws, "paged.text-wrap");
    expect(locate(ws, "paged.text-wrap")).toBeNull();
    expect(ws.lastGroup["paged.text-wrap"]).toBe("right.paragraph");
    ws = openTab(ws, "paged.text-wrap", "left");
    const at = locate(ws, "paged.text-wrap")!;
    expect(at.group.id).toBe("right.paragraph");
    expect(at.group.active).toBe("paged.text-wrap");
    expect(at.group.tabs[at.index]!.temporary).toBe(true);
    expect(ws.lastGroup["paged.text-wrap"]).toBeUndefined();
  });

  test("closing the shown tab shows its neighbour; orders are renumbered", () => {
    let ws = defaultWorkspace();
    ws = closeTab(ws, "paged.swatches");
    const group = locate(ws, "paged.color")!.group;
    expect(group.active).toBe("paged.color");
    expect(group.tabs.map((t) => [t.id, t.order])).toEqual([
      ["paged.color", 0],
      ["paged.stroke", 1],
    ]);
  });

  test("a panel shown in another's place takes its tab, height and pin, and the other returns to that group", () => {
    const before = setPinned(defaultWorkspace(), "paged.swatches", true);
    const ws = replaceTab(before, "paged.swatches", "test.other");
    const at = locate(ws, "test.other")!;
    expect(at.group.id).toBe("right.swatches");
    expect(at.index).toBe(0);
    expect(at.group.active).toBe("test.other");
    expect(at.group.tabs[0]!.pinned).toBe(true);
    expect(locate(ws, "paged.swatches")).toBeNull();
    expect(ws.lastGroup["paged.swatches"]).toBe("right.swatches");
    // Open elsewhere already: it moves here, one tab per panel.
    const moved = replaceTab(before, "paged.swatches", "paged.text-wrap");
    expect(locate(moved, "paged.text-wrap")!.group.id).toBe("right.swatches");
    expect(moved.lastGroup["paged.text-wrap"]).toBeUndefined();
  });

  test("a panel opened anywhere is one tab: adding it again shows it", () => {
    const ws = addTab(defaultWorkspace(), "left.pages", "paged.color");
    expect(locate(ws, "paged.color")!.group.id).toBe("right.swatches");
    expect(locate(ws, "paged.color")!.group.active).toBe("paged.color");
  });

  test("a panel with no home opens as a temporary tab on its side", () => {
    const ws = openTab(defaultWorkspace(), "paged.properties", "right");
    const at = locate(ws, "paged.properties")!;
    expect(at.group.id).toBe("right.styles");
    expect(at.group.tabs[at.index]).toMatchObject({ temporary: true });
  });

  test("moving a tab places it at the index and shows it", () => {
    const ws = moveTab(defaultWorkspace(), "paged.stroke", "left.pages", 1);
    expect(locate(ws, "paged.stroke")!.group.tabs.map((t) => t.id)).toEqual([
      "paged.pages",
      "paged.stroke",
      "paged.master-pages",
    ]);
    expect(
      locate(ws, "paged.swatches")!.group.tabs.map((t) => t.order),
    ).toEqual([0, 1]);
  });

  test("pinning keeps a tab and makes it the user's", () => {
    let ws = openTab(defaultWorkspace(), "paged.properties", "right");
    ws = setPinned(ws, "paged.properties", true);
    const at = locate(ws, "paged.properties")!;
    expect(at.group.tabs[at.index]).toMatchObject({
      pinned: true,
      temporary: false,
    });
  });

  test("a change to one workspace leaves the others", () => {
    const layout = updateWorkspace(defaultLayout(), "design", (ws) =>
      closeTab(ws, "paged.library"),
    );
    expect(Object.keys(layout.workspaces)).toEqual(["design"]);
    expect(
      locate(workspaceOf(layout, "content"), "paged.library"),
    ).not.toBeNull();
    // No change, no new layout.
    const same = updateWorkspace(layout, "design", (ws) => ws);
    expect(same).toBe(layout);
  });
});

describe("the workspace's own undo stack", () => {
  test("undo and redo step through workspace changes only", () => {
    const history = createWorkspaceHistory(2);
    const a = defaultLayout();
    const b = updateWorkspace(a, "design", (ws) => closeTab(ws, "paged.color"));
    history.record(a, "Close Color");
    expect(history.undoLabel()).toBe("Close Color");
    expect(history.undo(b)).toBe(a);
    expect(history.redoLabel()).toBe("Close Color");
    expect(history.redo(a)).toBe(b);
    expect(history.redo(b)).toBeNull();
  });

  test("a new change clears redo; the depth is bounded", () => {
    const history = createWorkspaceHistory(2);
    const l = defaultLayout();
    history.record(l, "one");
    history.record(l, "two");
    history.record(l, "three");
    expect(history.undo(l)).toBe(l);
    expect(history.undo(l)).toBe(l);
    expect(history.undo(l)).toBeNull();
    history.record(l, "four");
    expect(history.redoLabel()).toBeNull();
  });
});

// Direct Layout PN-2: a retired panel's saved tab opens the panel that
// replaced it (`PANEL_RENAMES`, from the app's deprecated ids).
describe("retired panels in a saved layout", () => {
  const withTabs = (tabs: string[], active: string): LayoutV2 => {
    let ws = defaultWorkspace();
    for (const t of tabs) ws = addTab(ws, "left.layers", t);
    const left = ws.docks.left!;
    ws = {
      ...ws,
      docks: {
        ...ws.docks,
        left: {
          ...left,
          groups: left.groups.map((g) =>
            g.id === "left.layers" ? { ...g, active } : g,
          ),
        },
      },
    };
    return updateWorkspace(defaultLayout(), "design", () => ws);
  };

  test("a renamed tab becomes the survivor once, active kept", () => {
    const layout = withTabs(
      ["paged.pages-list", "paged.outline"],
      "paged.outline",
    );
    const renamed = renamePanels(
      layout,
      new Map([
        ["paged.pages-list", "paged.pages"],
        ["paged.outline", "paged.document-map"],
      ]),
    );
    const ws = workspaceOf(renamed, "design");
    // `paged.pages` is already in the Pages group: the Page list's tab
    // goes, the Outline's opens the document map, which stays active.
    expect(tabsOf(ws, "left")).toEqual([
      ["left.pages", ["paged.pages", "paged.master-pages"]],
      ["left.layers", ["paged.layers", "paged.stories", "paged.document-map"]],
    ]);
    const layers = ws.docks.left!.groups.find((g) => g.id === "left.layers")!;
    expect(layers.active).toBe("paged.document-map");
    expect(layers.tabs.map((t) => t.order)).toEqual([0, 1, 2]);
  });

  test("two retired tabs of one survivor make one tab; no rename is a no-op", () => {
    const layout = withTabs(
      ["paged.spreads", "paged.pages-list"],
      "paged.spreads",
    );
    const once = renamePanels(
      layout,
      new Map([
        ["paged.spreads", "paged.document-map"],
        ["paged.pages-list", "paged.document-map"],
      ]),
    );
    const layers = workspaceOf(once, "design").docks.left!.groups.find(
      (g) => g.id === "left.layers",
    )!;
    expect(layers.tabs.map((t) => t.id)).toEqual([
      "paged.layers",
      "paged.stories",
      "paged.document-map",
    ]);
    expect(layers.active).toBe("paged.document-map");
    expect(renamePanels(layout, new Map())).toBe(layout);
    const unrelated = new Map([["paged.no-such-panel", "paged.pages"]]);
    expect(renamePanels(layout, unrelated)).toBe(layout);
  });

  test("a null replacement drops the tab, and an emptied group goes", () => {
    let ws = defaultWorkspace();
    ws = {
      ...ws,
      docks: {
        ...ws.docks,
        left: {
          ...ws.docks.left!,
          groups: [
            ...ws.docks.left!.groups,
            {
              id: "left.old",
              tabs: [{ id: "paged.retired", order: 0 }],
              active: "paged.retired",
            } as never,
          ],
        },
      },
    };
    const layout = updateWorkspace(defaultLayout(), "design", () => ws);
    const renamed = renamePanels(layout, new Map([["paged.retired", null]]));
    expect(
      tabsOf(workspaceOf(renamed, "design"), "left").map(([id]) => id),
    ).toEqual(["left.pages", "left.layers"]);
  });
});
