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

// Editor ADR 1259 (Direct Layout C3) — what an edit context does to the
// docks: its panels open at their homes as temporary tabs, or show where
// the user already has them; leaving closes the temporary tabs it opened
// and shows each group's tab again; a tab the user pinned meanwhile stays.

import { describe, expect, test } from "bun:test";

import {
  activateTab,
  defaultWorkspace,
  dockWidth,
  locate,
  setPinned,
  type WorkspaceLayout,
} from "../../src/layout/direct/layout-model";
import {
  HOME_GROUPS,
  openAtHome,
  widenForPanel,
} from "../../src/layout/direct/panel-home";
import {
  restoreTabSnapshot,
  tabSnapshotOf,
} from "../../src/layout/direct/tab-snapshot";

const groupOf = (ws: WorkspaceLayout, id: string) =>
  locate(ws, id)?.group.id ?? null;
const shown = (ws: WorkspaceLayout, group: string) =>
  Object.values(ws.docks)
    .flatMap((d) => d.groups)
    .find((g) => g.id === group)?.active ?? null;

describe("a panel's home", () => {
  test("a module panel opens as a temporary tab in its home's group", () => {
    const ws = openAtHome(defaultWorkspace(), "x.brushes", "paint", "right");
    expect(groupOf(ws, "x.brushes")).toBe(HOME_GROUPS.paint.group);
    const at = locate(ws, "x.brushes")!;
    expect(at.group.tabs[at.index]!.temporary).toBe(true);
    const layers = openAtHome(ws, "x.layers", "structure", "right");
    expect(groupOf(layers, "x.layers")).toBe("left.layers");
  });

  test("a panel the user has is shown where it is, never opened twice", () => {
    const ws = openAtHome(
      defaultWorkspace(),
      "paged.stroke",
      "styles",
      "right",
    );
    expect(groupOf(ws, "paged.stroke")).toBe("right.swatches");
    const all = Object.values(ws.docks)
      .flatMap((d) => d.groups)
      .flatMap((g) => g.tabs)
      .filter((t) => t.id === "paged.stroke");
    expect(all).toHaveLength(1);
    expect(shown(ws, "right.swatches")).toBe("paged.stroke");
  });

  test("no home: the side the host chose; output has no group and opens on the right", () => {
    const a = openAtHome(defaultWorkspace(), "x.a", undefined, "left");
    expect(locate(a, "x.a")?.dock).toBe("left");
    const b = openAtHome(defaultWorkspace(), "x.b", "output", "left");
    expect(locate(b, "x.b")?.dock).toBe("right");
  });

  test("a minimum width widens the dock that shows the panel, never narrows it", () => {
    const ws = openAtHome(defaultWorkspace(), "x.wide", "paint", "right");
    const wide = widenForPanel(ws, "x.wide", 400);
    expect(dockWidth(wide, "right")).toBe(400);
    expect(widenForPanel(wide, "x.wide", 200)).toBe(wide);
    expect(widenForPanel(ws, "x.wide", undefined)).toBe(ws);
  });
});

describe("the docks put back", () => {
  test("leaving closes the temporary tabs the context opened and shows each group's tab again", () => {
    const before = defaultWorkspace();
    const snapshot = tabSnapshotOf(before);
    let ws = openAtHome(before, "x.brushes", "paint", "right");
    ws = openAtHome(ws, "paged.layers", "structure", "left");
    ws = activateTab(ws, "paged.color");
    const after = restoreTabSnapshot(ws, snapshot);
    expect(locate(after, "x.brushes")).toBeNull();
    expect(shown(after, "right.swatches")).toBe("paged.swatches");
    expect(shown(after, "left.layers")).toBe("paged.layers");
    expect(tabSnapshotOf(after)).toEqual(snapshot);
  });

  test("a tab the user pinned while inside stays", () => {
    const before = defaultWorkspace();
    const snapshot = tabSnapshotOf(before);
    let ws = openAtHome(before, "x.brushes", "paint", "right");
    ws = setPinned(ws, "x.brushes", true);
    const after = restoreTabSnapshot(ws, snapshot);
    expect(groupOf(after, "x.brushes")).toBe("right.swatches");
  });
});
