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

// The menu registry: a route's identity is its command and its name, its
// address is unique, an item (the shape before routes) is read as a route
// and listed back unchanged, and its change events. The model the bar
// builds from it is chrome/menu/tree.ts (test/chrome/menu/tree.test.ts).

import { describe, expect, test } from "bun:test";

import {
  CONTEXT_ROUTE,
  MENU_ROUTE,
  createMenuRegistry,
  itemOfRoute,
  reservedContextTarget,
  routeAddress,
  routeOfItem,
  type MenuItemContribution,
  type MenuRegistryEvent,
  type RouteContribution,
} from "../../src/registries/menu";

const item = (
  path: string,
  command: string,
  extra: Partial<MenuItemContribution> = {},
): MenuItemContribution => ({ path, command, ...extra });

describe("the menu registry", () => {
  test("an item keeps its address as its identity: register, get, list in order, refuse a duplicate", () => {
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

const route = (
  command: string,
  path: string,
  label: string,
  extra: Partial<RouteContribution> = {},
): RouteContribution => ({ command, path, label, ...extra });

describe("routes (editor ADR 1248)", () => {
  test("a route's identity is its command and its name, not its address", () => {
    const r = createMenuRegistry();
    const h = r.register(route("paged.edit.goTo", "Edit", "Go to page…"));
    expect(r.route("paged.edit.goTo")?.path).toBe("Edit");
    expect(r.route("paged.edit.goTo", MENU_ROUTE)?.label).toBe("Go to page…");
    // The same command's menu route a second time is a duplicate, wherever
    // it would sit.
    expect(() =>
      r.register(route("paged.edit.goTo", "Layout", "Go to page…")),
    ).toThrow(/route "menu" of "paged.edit.goTo" already registered/);
    // Moved: a new address, the same route; the old one is a former path.
    h.dispose();
    r.register(
      route("paged.edit.goTo", "Layout", "Go to page…", {
        formerPaths: ["Edit/Go to page…"],
      }),
    );
    expect(r.get("Edit/Go to page…")).toBeUndefined();
    expect(r.route("paged.edit.goTo")?.formerPaths).toEqual([
      "Edit/Go to page…",
    ]);
    expect(r.list().map((m) => m.path)).toEqual(["Layout/Go to page…"]);
  });

  test("one command, several named routes", () => {
    const r = createMenuRegistry();
    const history = "paged.panel.show.paged.history";
    r.register(route(history, "Edit", "History"));
    r.register(
      route(history, "Window/Utilities", "History", { route: "window" }),
    );
    r.register(route("media.x.cmd.sort", "Context", "Sort…"));
    expect(
      r.routesOf(history).map((x) => `${x.route} ${routeAddress(x)}`),
    ).toEqual(["menu Edit/History", "window Window/Utilities/History"]);
    // A `Context/…` route is the "context" route unless it names another.
    expect(r.route("media.x.cmd.sort", CONTEXT_ROUTE)?.label).toBe("Sort…");
    expect(r.routes()).toHaveLength(3);
  });

  test("an address holds one route, whoever registers it", () => {
    const r = createMenuRegistry();
    r.register(route("a", "View", "Zoom in"));
    expect(() => r.register(item("View/Zoom in", "b"))).toThrow(
      /path "View\/Zoom in" already registered/,
    );
    expect(() => r.register(route("c", "View", "Zoom/in"))).toThrow(/holds a/);
    expect(() => r.register(route("c", "View", ""))).toThrow(/empty/);
  });

  test("an item is read as a route named by its address, and listed back as it came", () => {
    const r = createMenuRegistry();
    const checked = () => "mixed" as const;
    const it = item("Type/Format/Bold", "paged.text.bold", {
      order: 3,
      group: "emphasis",
      checked,
    });
    r.register(it);
    expect(r.list()[0]).toBe(it);
    const asRoute = r.routes()[0]!;
    expect(asRoute).toMatchObject({
      command: "paged.text.bold",
      route: "Type/Format/Bold",
      path: "Type/Format",
      label: "Bold",
      order: 3,
      group: "emphasis",
    });
    expect(asRoute.checked).toBe(checked);
    // A route lists as an item at its address, with its name.
    r.register(route("paged.text.italic", "Type/Format", "Italic"));
    expect(r.get("Type/Format/Italic")).toMatchObject({
      path: "Type/Format/Italic",
      command: "paged.text.italic",
      route: MENU_ROUTE,
    });
    // An item may name its route.
    r.register(
      item("Window/Color/Swatches", "show.swatches", { route: "window" }),
    );
    expect(r.route("show.swatches", "window")?.path).toBe("Window/Color");
  });

  test("routeOfItem and itemOfRoute are inverse on the address", () => {
    const it: MenuItemContribution = {
      path: "Object/Arrange/Bring to front",
      command: "paged.object.bringToFront",
      route: MENU_ROUTE,
      order: 1,
      aliases: ["Front"],
    };
    expect(itemOfRoute(routeOfItem(it))).toEqual(it);
    expect(routeOfItem({ path: "Lonely", command: "x" })).toMatchObject({
      path: "",
      label: "Lonely",
    });
  });

  test("the events carry the route", () => {
    const r = createMenuRegistry();
    const events: string[] = [];
    r.onChange((e) =>
      events.push(`${e.kind === "registered" ? "+" : "-"}${e.route.route}`),
    );
    r.register(route("a", "Edit", "A")).dispose();
    expect(events).toEqual(["+menu", "-menu"]);
  });

  test("Context/<target>/… is reserved for the target-typed menus", () => {
    expect(reservedContextTarget("Context/text/Explain formatting")).toBe(
      "text",
    );
    expect(reservedContextTarget("Context/pasteboard/Paste here")).toBe(
      "pasteboard",
    );
    // A frame surface's own row, and a submenu that names no target.
    expect(reservedContextTarget("Context/Sort…")).toBeNull();
    expect(reservedContextTarget("Context/Rows/Insert")).toBeNull();
    expect(reservedContextTarget("Edit/text/Copy")).toBeNull();
  });
});
