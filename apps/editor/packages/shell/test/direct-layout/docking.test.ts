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

// Docking (DL-07.02) over the layout model v2: the destinations a drag and
// "Move panel…" share, the drop geometry (a tab gap, a group's edge, the
// bed between groups, an empty dock), the no-op drops, group heights, and
// the user's collapse kept apart from what a narrow window hides.

import { describe, expect, test } from "bun:test";

import {
  dropTargetAt,
  moveChoices,
  placeInGroup,
  positionOf,
  toDestination,
  type DockGeometry,
} from "../../src/layout/direct/docking";
import {
  applyDestination,
  carryUnrecorded,
  createWorkspaceHistory,
  defaultLayout,
  defaultWorkspace,
  dockCollapseId,
  groupHeight,
  isNoMove,
  locate,
  moveTabToNewGroup,
  parseLayout,
  resetArrangement,
  serializeLayout,
  saveNamedWorkspace,
  setCollapsed,
  setDockWidth,
  setGroupHeight,
  updateWorkspace,
  withAutoCollapsed,
  type WorkspaceLayout,
} from "../../src/layout/direct/layout-model";

const tabsOf = (ws: WorkspaceLayout, dock: string) =>
  (ws.docks[dock]?.groups ?? []).map((g) => [g.id, g.tabs.map((t) => t.id)]);
const all = () => true;

describe("moving a tab (the model)", () => {
  test("into another group's strip, before a tab or at the end; the group it left shows a neighbour", () => {
    const ws = defaultWorkspace();
    const after = applyDestination(ws, "paged.stroke", {
      kind: "tab",
      groupId: "right.paragraph",
      index: 2,
    });
    expect(tabsOf(after, "right")).toEqual([
      ["right.styles", ["paged.paragraph-styles", "paged.library"]],
      [
        "right.paragraph",
        ["paged.paragraph", "paged.text-wrap", "paged.stroke"],
      ],
      ["right.swatches", ["paged.swatches", "paged.color"]],
    ]);
    expect(locate(after, "paged.stroke")?.group.active).toBe("paged.stroke");
    // Orders are renumbered in both groups.
    expect(
      locate(after, "paged.stroke")?.group.tabs.map((t) => t.order),
    ).toEqual([0, 1, 2]);
  });

  test("within its own group: a later gap counts the strip as drawn", () => {
    const ws = defaultWorkspace();
    // Swatches before the gap after Stroke: the end.
    const after = applyDestination(ws, "paged.swatches", {
      kind: "tab",
      groupId: "right.swatches",
      index: 3,
    });
    expect(
      locate(after, "paged.swatches")?.group.tabs.map((t) => t.id),
    ).toEqual(["paged.color", "paged.stroke", "paged.swatches"]);
  });

  test("into a new group of its own, in the other dock; a group it empties is dropped", () => {
    let ws = defaultWorkspace();
    ws = moveTabToNewGroup(ws, "paged.stroke", "left", 1);
    expect(tabsOf(ws, "left")).toEqual([
      ["left.pages", ["paged.pages", "paged.master-pages"]],
      ["left.group-1", ["paged.stroke"]],
      ["left.layers", ["paged.layers", "paged.stories"]],
    ]);
    // Moved on again: its own group, emptied, goes.
    ws = applyDestination(ws, "paged.stroke", {
      kind: "group",
      dock: "right",
      index: 1,
    });
    expect(tabsOf(ws, "left").map(([id]) => id)).toEqual([
      "left.pages",
      "left.layers",
    ]);
    expect(tabsOf(ws, "right").map(([id]) => id)).toEqual([
      "right.styles",
      "right.group-1",
      "right.paragraph",
      "right.swatches",
    ]);
  });

  test("a group a closed panel returns to is kept, even empty", () => {
    let ws = defaultWorkspace();
    ws = moveTabToNewGroup(ws, "paged.stroke", "left", 0);
    ws = { ...ws, lastGroup: { "paged.x": "left.group-1" } };
    ws = applyDestination(ws, "paged.stroke", {
      kind: "tab",
      groupId: "right.styles",
      index: 0,
    });
    expect(tabsOf(ws, "left")[0]).toEqual(["left.group-1", []]);
  });

  test("a move that leaves the tab where it is is no move", () => {
    const ws = defaultWorkspace();
    const at = (index: number) =>
      isNoMove(ws, "paged.color", {
        kind: "tab",
        groupId: "right.swatches",
        index,
      });
    expect([at(0), at(1), at(2), at(3)]).toEqual([false, true, true, false]);
    let one = moveTabToNewGroup(ws, "paged.stroke", "right", 3);
    expect(
      isNoMove(one, "paged.stroke", { kind: "group", dock: "right", index: 3 }),
    ).toBe(true);
    expect(
      isNoMove(one, "paged.stroke", { kind: "group", dock: "right", index: 4 }),
    ).toBe(true);
    one = moveTabToNewGroup(one, "paged.stroke", "right", 0);
    expect(locate(one, "paged.stroke")?.group.id).toBe("right.group-2");
  });
});

describe("group heights and collapse", () => {
  test("a group's height belongs to the tab it shows, and rounds", () => {
    let ws = setGroupHeight(defaultWorkspace(), "right.styles", 211.6);
    const group = (w: WorkspaceLayout) =>
      w.docks.right!.groups.find((g) => g.id === "right.styles")!;
    expect(groupHeight(group(ws))).toBe(212);
    // Another tab of the group shares the dock until it is given one.
    ws = {
      ...ws,
      docks: {
        ...ws.docks,
        right: {
          ...ws.docks.right!,
          groups: ws.docks.right!.groups.map((g) =>
            g.id === "right.styles" ? { ...g, active: "paged.library" } : g,
          ),
        },
      },
    };
    expect(groupHeight(group(ws))).toBeNull();
    ws = setGroupHeight(ws, "right.styles", null);
    expect(groupHeight(group(ws))).toBeNull();
  });

  test("heights are stored in v2 and read back", () => {
    const ws = setGroupHeight(defaultWorkspace(), "left.pages", 300);
    const layout = { ...defaultLayout(), workspaces: { design: ws } };
    const back = parseLayout(JSON.parse(serializeLayout(layout)))!;
    expect(groupHeight(back.workspaces.design!.docks.left!.groups[0]!)).toBe(
      300,
    );
  });

  test("what the user closed is stored; what a narrow window hid never is", () => {
    let layout = setCollapsed(defaultLayout(), dockCollapseId("right"), true);
    layout = withAutoCollapsed(layout, ["right.swatches", "dock.left"]);
    const back = parseLayout(JSON.parse(serializeLayout(layout)))!;
    expect(back.collapsed).toEqual(["dock.right"]);
    expect(back.autoCollapsed).toEqual([]);
    expect(setCollapsed(back, "dock.right", false).collapsed).toEqual([]);
  });
});

describe("workspace Undo leaves the sizes", () => {
  test("a move undone keeps a height and a width set after it", () => {
    const history = createWorkspaceHistory();
    const start = defaultLayout();
    const moved = updateWorkspace(start, "design", (ws) =>
      applyDestination(ws, "paged.stroke", {
        kind: "group",
        dock: "left",
        index: 0,
      }),
    );
    history.record(start, "move Stroke");
    const sized = updateWorkspace(moved, "design", (ws) =>
      setDockWidth(setGroupHeight(ws, "right.styles", 260), "right", 360),
    );
    const back = carryUnrecorded(sized, history.undo(sized)!);
    const ws = back.workspaces.design!;
    expect(locate(ws, "paged.stroke")?.group.id).toBe("right.swatches");
    expect(groupHeight(ws.docks.right!.groups[0]!)).toBe(260);
    expect(ws.docks.right!.width).toBe(360);
    // Redo brings the move back with the sizes.
    const again = carryUnrecorded(back, history.redo(back)!);
    expect(locate(again.workspaces.design!, "paged.stroke")?.dock).toBe("left");
    expect(again.workspaces.design!.docks.right!.width).toBe(360);
  });

  test("a reset undone brings back the widths it set; redone, it sets them again", () => {
    const history = createWorkspaceHistory();
    const start = updateWorkspace(defaultLayout(), "design", (ws) =>
      setDockWidth(ws, "right", 360),
    );
    const reset = updateWorkspace(start, "design", resetArrangement);
    history.record(start, "reset", true);
    expect(history.undoSetsSizes()).toBe(true);
    expect(history.undo(reset)!.workspaces.design!.docks.right!.width).toBe(
      360,
    );
    expect(history.redoSetsSizes()).toBe(true);
    expect(history.redo(start)!.workspaces.design!.docks.right!.width).toBe(
      reset.workspaces.design!.docks.right!.width,
    );
    history.record(reset, "move");
    expect(history.undoSetsSizes()).toBe(false);
  });

  test("undoing Save as does not bring the named workspace back", () => {
    const start = defaultLayout();
    const saved = saveNamedWorkspace(
      start,
      "Proofing",
      defaultWorkspace(),
      "design",
      { toolPins: true, barPins: true },
    );
    expect(Object.keys(carryUnrecorded(saved, start).workspaces)).toEqual([]);
  });
});

/** Two docks drawn side by side: left [Pages][Layers], right [Styles]
 *  [Paragraph, Text wrap][Swatches, Color, Stroke]; strips 38 px high,
 *  tabs 80 px wide, a 6 px gutter. */
function geometry(): DockGeometry[] {
  const group = (
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    tabs: string[],
  ) => ({
    id,
    rect: { x, y, w, h },
    header: { x, y, w, h: 38 },
    tabs: tabs.map((t, i) => ({
      id: t,
      rect: { x: x + 20 + i * 80, y, w: 80, h: 38 },
    })),
  });
  return [
    {
      side: "left",
      rect: { x: 54, y: 160, w: 246, h: 600 },
      groups: [
        group("left.pages", 60, 166, 234, 290, ["paged.pages"]),
        group("left.layers", 60, 462, 234, 292, ["paged.layers"]),
      ],
    },
    {
      side: "right",
      rect: { x: 1000, y: 160, w: 314, h: 600 },
      groups: [
        group("right.styles", 1006, 166, 302, 190, ["paged.paragraph-styles"]),
        group("right.paragraph", 1006, 362, 302, 190, [
          "paged.paragraph",
          "paged.text-wrap",
        ]),
        group("right.swatches", 1006, 558, 302, 196, [
          "paged.swatches",
          "paged.color",
          "paged.stroke",
        ]),
      ],
    },
  ];
}

describe("the drop geometry", () => {
  test("over a tab strip: the gap nearest the pointer, a vertical line", () => {
    const hit = dropTargetAt({ x: 1190, y: 380 }, geometry(), "paged.stroke");
    expect(hit?.place).toEqual({
      kind: "tab",
      dock: "right",
      groupId: "right.paragraph",
      before: null,
    });
    expect(hit?.line).toEqual({ x: 1185, y: 362, w: 2, h: 38 });
    const first = dropTargetAt({ x: 1030, y: 370 }, geometry(), "paged.stroke");
    expect(first?.place).toEqual({
      kind: "tab",
      dock: "right",
      groupId: "right.paragraph",
      before: "paged.paragraph",
    });
  });

  test("over a group: its upper half is above it, its lower half below", () => {
    const below = dropTargetAt({ x: 1100, y: 330 }, geometry(), "paged.stroke");
    expect(below?.place).toEqual({
      kind: "group",
      dock: "right",
      before: "right.paragraph",
    });
    // On the edge between Styles and Paragraph, across the dock.
    expect(below?.line).toEqual({ x: 1000, y: 358, w: 314, h: 2 });
    const above = dropTargetAt({ x: 1100, y: 220 }, geometry(), "paged.stroke");
    expect(above?.place).toEqual({
      kind: "group",
      dock: "right",
      before: "right.styles",
    });
  });

  test("the bed below the last group, and an empty dock: a new group at the end", () => {
    const bed = dropTargetAt({ x: 100, y: 758 }, geometry(), "paged.stroke");
    expect(bed?.place).toEqual({ kind: "group", dock: "left", before: null });
    const empty: DockGeometry[] = [
      { side: "left", rect: { x: 54, y: 160, w: 120, h: 600 }, groups: [] },
    ];
    expect(
      dropTargetAt({ x: 60, y: 300 }, empty, "paged.stroke")?.place,
    ).toEqual({ kind: "group", dock: "left", before: null });
  });

  test("outside the docks, or where the tab already is, there is no destination", () => {
    expect(
      dropTargetAt({ x: 600, y: 400 }, geometry(), "paged.stroke"),
    ).toBeNull();
    // Stroke's own gaps: before itself and at the strip's end.
    expect(
      dropTargetAt({ x: 1186, y: 570 }, geometry(), "paged.stroke"),
    ).toBeNull();
    expect(
      dropTargetAt({ x: 1300, y: 570 }, geometry(), "paged.stroke"),
    ).toBeNull();
    // Before Stroke is a move for Swatches.
    expect(
      dropTargetAt({ x: 1186, y: 570 }, geometry(), "paged.swatches")?.place,
    ).toEqual({
      kind: "tab",
      dock: "right",
      groupId: "right.swatches",
      before: "paged.stroke",
    });
  });

  test("a place becomes the model's destination by id, past tabs it does not draw", () => {
    const ws = defaultWorkspace();
    expect(
      toDestination(ws, {
        kind: "tab",
        dock: "right",
        groupId: "right.styles",
        before: "paged.library",
      }),
    ).toEqual({ kind: "tab", groupId: "right.styles", index: 1 });
    expect(
      toDestination(ws, { kind: "group", dock: "right", before: null }),
    ).toEqual({ kind: "group", dock: "right", index: 3 });
    expect(
      toDestination(ws, { kind: "group", dock: "left", before: "nope" }),
    ).toBeNull();
  });
});

describe("Move panel… offers the same places", () => {
  test("every drawn group of each dock, a new group per dock, and positions", () => {
    const ws = defaultWorkspace();
    const shows = (id: string) => id !== "paged.library";
    const { groups, newGroups } = moveChoices(ws, "paged.stroke", shows);
    expect(groups.map((g) => [g.id, g.name, g.others, g.current])).toEqual([
      [
        "left.pages",
        "paged.pages",
        ["paged.pages", "paged.master-pages"],
        false,
      ],
      ["left.layers", "paged.layers", ["paged.layers", "paged.stories"], false],
      [
        "right.styles",
        "paged.paragraph-styles",
        ["paged.paragraph-styles"],
        false,
      ],
      [
        "right.paragraph",
        "paged.paragraph",
        ["paged.paragraph", "paged.text-wrap"],
        false,
      ],
      [
        "right.swatches",
        "paged.swatches",
        ["paged.swatches", "paged.color"],
        true,
      ],
    ]);
    expect(newGroups).toEqual([
      { dock: "left", below: "paged.layers" },
      { dock: "right", below: "paged.swatches" },
    ]);
    const paragraph = groups[3]!;
    // After Text wrap: the strip's end.
    expect(placeInGroup(paragraph, 2)).toEqual({
      kind: "tab",
      dock: "right",
      groupId: "right.paragraph",
      before: null,
    });
    expect(positionOf(ws, "paged.stroke", groups[4]!)).toBe(2);
    expect(positionOf(ws, "paged.stroke", paragraph)).toBe(2);
    expect(moveChoices(ws, "paged.stroke", all).groups).toHaveLength(5);
  });
});
