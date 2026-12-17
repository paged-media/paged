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

// The menu registry: a path is an item's identity, and its change events.
// The model the bar builds from it is chrome/menu/tree.ts
// (test/chrome/menu/tree.test.ts).

import { describe, expect, test } from "bun:test";

import {
  createMenuRegistry,
  type MenuItemContribution,
  type MenuRegistryEvent,
} from "../../src/registries/menu";

const item = (
  path: string,
  command: string,
  extra: Partial<MenuItemContribution> = {},
): MenuItemContribution => ({ path, command, ...extra });

describe("the menu registry", () => {
  test("path is the identity: register, get, list in order, refuse a duplicate", () => {
    const r = createMenuRegistry();
    r.register(item("File/Open…", "paged.file.openIdml"));
    r.register(item("Edit/Undo", "paged.editor.undo"));
    expect(r.get("File/Open…")?.command).toBe("paged.file.openIdml");
    expect(r.list().map((m) => m.path)).toEqual(["File/Open…", "Edit/Undo"]);
    expect(() => r.register(item("File/Open…", "other"))).toThrow(
      /already registered/,
    );
    // The same COMMAND at a second path is legal (two doors, one verb).
    expect(() =>
      r.register(item("Help/Open…", "paged.file.openIdml")),
    ).not.toThrow();
  });

  test("onChange reports registrations and removals exactly once", () => {
    const r = createMenuRegistry();
    const events: MenuRegistryEvent[] = [];
    const sub = r.onChange((e) => void events.push(e));
    const h = r.register(item("View/Zoom in", "paged.view.zoomIn"));
    r.register(item("View/Zoom out", "paged.view.zoomOut"));
    h.dispose();
    h.dispose();
    r.unregister("View/Zoom out");
    r.unregister("View/never");
    sub.dispose();
    r.register(item("View/Fit", "paged.view.zoomFit"));
    expect(
      events.map((e) =>
        e.kind === "registered" ? `+${e.contribution.path}` : `-${e.path}`,
      ),
    ).toEqual([
      "+View/Zoom in",
      "+View/Zoom out",
      "-View/Zoom in",
      "-View/Zoom out",
    ]);
  });
});
