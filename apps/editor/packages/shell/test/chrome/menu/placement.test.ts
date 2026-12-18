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

// The placement tables (chrome/menu/placement, editor ADR 1248): one per
// menu root, data only, every row a command's route. A row a module asks
// for is the table's row plus the module's behaviour; a row no table holds
// is an error, not a path literal.

import { describe, expect, test } from "bun:test";

import {
  MENU_PLACEMENT,
  MENU_ROUTE,
  isPlaced,
  menuPlacements,
  placed,
  placementOf,
  routeAddress,
  routeName,
} from "../../../src";

describe("the placement tables", () => {
  test("every row sits under its table's menu, with a label and no slash in it", () => {
    for (const [root, rows] of Object.entries(MENU_PLACEMENT))
      for (const row of rows) {
        expect({
          row: routeAddress(row),
          root: row.path.split("/")[0],
        }).toEqual({ row: routeAddress(row), root });
        expect(row.label.length > 0 && !row.label.includes("/")).toBe(true);
      }
  });

  test("a command has one route of a name; an address is one route's", () => {
    const keys = new Set<string>();
    const addresses = new Set<string>();
    for (const row of menuPlacements()) {
      const key = `${row.command} ${routeName(row)}`;
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      expect(addresses.has(routeAddress(row))).toBe(false);
      addresses.add(routeAddress(row));
    }
    expect(keys.size).toBe(menuPlacements().length);
  });

  test("the tables are data: no row carries behaviour", () => {
    for (const row of menuPlacements()) {
      const r = row as Record<string, unknown>;
      expect([r.when, r.checked, r.labelFor]).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    }
  });

  test("the tables hold the menus the bar builds from them, and only those", () => {
    expect(Object.keys(MENU_PLACEMENT)).toEqual([
      "File",
      "Edit",
      "Insert",
      "Object",
      "Type",
      "Layout",
      "View",
      "Window",
      "Help",
      "Data",
    ]);
  });
});

describe("placed", () => {
  test("the table's row with the caller's behaviour", () => {
    const when = () => true;
    const row = placed("paged.edit.cut", { when });
    expect(row).toMatchObject({
      command: "paged.edit.cut",
      path: "Edit",
      label: "Cut",
      group: "clipboard",
    });
    expect(row.when).toBe(when);
    expect(routeAddress(row)).toBe("Edit/Cut");
    expect(routeName(row)).toBe(MENU_ROUTE);
    // The table's row is not changed by a caller's behaviour.
    expect(
      (placementOf("paged.edit.cut") as Record<string, unknown>).when,
    ).toBeUndefined();
  });

  test("a route no table places is an error, and asking says so first", () => {
    expect(isPlaced("paged.edit.cut")).toBe(true);
    expect(isPlaced("paged.nothing.here")).toBe(false);
    expect(isPlaced("paged.edit.cut", "context")).toBe(false);
    expect(placementOf("paged.nothing.here")).toBeUndefined();
    expect(() => placed("paged.nothing.here")).toThrow(
      /no table places the "menu" route of "paged\.nothing\.here"/,
    );
  });
});
