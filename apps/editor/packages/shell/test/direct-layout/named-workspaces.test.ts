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

// Named workspaces in the layout model v2 (the brief's 07.04): saved in
// `workspaces` beside the modes' own, with their mode and what they
// include; chosen per mode (`selected`); renamed, deleted and reset; their
// pins brought back when chosen; and never a narrow window's collapse.

import { describe, expect, test } from "bun:test";

import {
  defaultLayout,
  defaultWorkspace,
  deleteNamedWorkspace,
  describeWorkspaceChanges,
  isNamed,
  namedWorkspaces,
  nameTaken,
  parseLayout,
  renameNamedWorkspace,
  resetArrangement,
  saveNamedWorkspace,
  selectedWorkspace,
  selectWorkspace,
  serializeLayout,
  setDockWidth,
  setPinned,
  withAutoCollapsed,
  withWorkspacePins,
  type LayoutV2,
} from "../../src/layout/direct/layout-model";

const MODES = [
  { id: "design", title: "Design" },
  { id: "write", title: "Write" },
];

const roundTrip = (layout: LayoutV2) =>
  parseLayout(JSON.parse(serializeLayout(layout)))!;

describe("saving a named workspace", () => {
  test("it keeps the arrangement, its mode and its pins, and reads back", () => {
    let layout: LayoutV2 = {
      ...defaultLayout(),
      barPins: { "paged.bar.kerning": true },
      toolPins: { "paged.tool.pen": true },
    };
    const ws = setPinned(
      setDockWidth(defaultWorkspace(), "left", 300),
      "paged.pages",
      true,
    );
    layout = saveNamedWorkspace(layout, " Long-form features ", ws, "write", {
      toolPins: true,
      barPins: false,
    });
    const back = roundTrip(layout);
    const saved = back.workspaces["Long-form features"]!;
    expect(isNamed(saved)).toBe(true);
    expect(saved.mode).toBe("write");
    expect(saved.toolPins).toEqual({ "paged.tool.pen": true });
    expect(saved.barPins).toBeUndefined();
    expect(saved.docks.left!.width).toBe(300);
    expect(namedWorkspaces(back).map((w) => w.name)).toEqual([
      "Long-form features",
    ]);
  });

  test("what a narrow window hid is not saved, and never stored", () => {
    let layout = withAutoCollapsed(defaultLayout(), [
      "dock.left",
      "right.swatches",
    ]);
    layout = saveNamedWorkspace(layout, "Laptop", defaultWorkspace(), "design");
    const back = roundTrip(layout);
    expect(back.collapsed).toEqual([]);
    expect(back.autoCollapsed).toEqual([]);
    expect(JSON.stringify(back.workspaces.Laptop)).not.toContain("dock.left");
  });

  test("a name is taken by a mode's title or another saved workspace, case aside", () => {
    const layout = saveNamedWorkspace(
      defaultLayout(),
      "Proofing",
      defaultWorkspace(),
      "design",
    );
    expect(nameTaken(layout, "design", MODES)).toBe("design");
    expect(nameTaken(layout, " PROOFING ", MODES)).toBe("Proofing");
    expect(nameTaken(layout, "Proofing", MODES, "Proofing")).toBeNull();
    expect(nameTaken(layout, "Print", MODES)).toBeNull();
  });

  test("saved under a mode's own id it stays the mode's arrangement", () => {
    const ws = setDockWidth(defaultWorkspace(), "right", 400);
    const layout = saveNamedWorkspace(
      defaultLayout(),
      "design",
      ws,
      "design",
      undefined,
      ["design", "write"],
    );
    expect(isNamed(layout.workspaces.design)).toBe(false);
    expect(layout.workspaces.design!.docks.right!.width).toBe(400);
  });
});

describe("choosing, renaming, deleting, resetting", () => {
  const base = saveNamedWorkspace(
    { ...defaultLayout(), barPins: { a: 1 } },
    "Proofing",
    defaultWorkspace(),
    "design",
  );

  test("chosen per mode; a mode's own id clears the choice", () => {
    let layout = selectWorkspace(base, "design", "Proofing");
    expect(selectedWorkspace(layout, "design")).toBe("Proofing");
    expect(selectedWorkspace(layout, "write")).toBe("write");
    layout = selectWorkspace(layout, "design", "design");
    expect(selectedWorkspace(layout, "design")).toBe("design");
    // A choice that names nothing saved reads as the mode's own.
    expect(
      selectedWorkspace({ ...base, selected: { design: "Gone" } }, "design"),
    ).toBe("design");
  });

  test("its pins come back when chosen", () => {
    const changed = { ...base, barPins: { b: 2 } };
    expect(
      withWorkspacePins(changed, base.workspaces.Proofing!).barPins,
    ).toEqual({ a: 1 });
    expect(withWorkspacePins(changed, defaultWorkspace())).toBe(changed);
  });

  test("renamed, the mode that showed it shows it under the new name", () => {
    const shown = selectWorkspace(base, "design", "Proofing");
    const renamed = renameNamedWorkspace(shown, "Proofing", "Print proofing");
    expect(Object.keys(renamed.workspaces)).toEqual(["Print proofing"]);
    expect(selectedWorkspace(renamed, "design")).toBe("Print proofing");
    expect(renameNamedWorkspace(shown, "Proofing", "  ")).toBe(shown);
  });

  test("deleted, the mode returns to its own; a mode's own cannot be deleted", () => {
    const shown = selectWorkspace(base, "design", "Proofing");
    const gone = deleteNamedWorkspace(shown, "Proofing");
    expect(gone.workspaces.Proofing).toBeUndefined();
    expect(selectedWorkspace(gone, "design")).toBe("design");
    const withMode = {
      ...base,
      workspaces: { ...base.workspaces, design: defaultWorkspace() },
    };
    expect(deleteNamedWorkspace(withMode, "design")).toBe(withMode);
  });

  test("reset returns the arrangement and keeps what makes it named; the preview words each change", () => {
    const ws = setPinned(
      setDockWidth(base.workspaces.Proofing!, "right", 400),
      "paged.stroke",
      true,
    );
    const fresh = resetArrangement(ws);
    expect(isNamed(fresh)).toBe(true);
    expect(describeWorkspaceChanges(ws, fresh)).toEqual([
      { kind: "pinned", panel: "paged.stroke", pinned: false },
      { kind: "width", dock: "right", from: 400, to: 314 },
    ]);
  });
});
