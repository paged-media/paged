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

// The menu migration table (src/commands/menu-migration.ts; editor ADR
// 1248, the design brief's chapter 33). Its old addresses are real ids, its
// commands are the ones those rows run, every first-level entry of the
// chapter is in it, every row the editor places has a destination, and an
// old path reads as the menu shows it in English and German.

import { readFileSync } from "node:fs";

import { describe, expect, test } from "bun:test";

import { menuPlacements, routeAddress } from "@paged-media/shell";
import { BUILT_IN_LOCALES, createStrings } from "@paged-media/strings";

import "../../../src/app/strings";
import {
  BRIEF_MENU_DETAILS,
  BRIEF_MENU_ENTRIES,
  MENU_MIGRATION,
  formerAddressesOf,
  hostMenuMoves,
  menuMoveOf,
  menuPathAliases,
  menuSearchAliases,
  proposedAddress,
} from "../../../src/commands/menu-migration";

const FEATURES = JSON.parse(
  readFileSync(new URL("../../../feature-ids.json", import.meta.url), "utf8"),
) as { features: { id: string }[]; deprecated: { id: string }[] };
const MENU_IDS = new Set(
  [...FEATURES.features, ...FEATURES.deprecated]
    .map((f) => f.id)
    .filter((id) => id.startsWith("menu:"))
    .map((id) => id.slice("menu:".length)),
);
/** The families the panels derive: their rows are not listed one by one. */
const FAMILY = /^(Window|Plugins)\//;
const today = (address: string) =>
  MENU_IDS.has(address) || FAMILY.test(address);
const placedAt = new Map(menuPlacements().map((p) => [routeAddress(p), p]));

const en = createStrings("en");
const de = createStrings("de", BUILT_IN_LOCALES.de);

describe("the table", () => {
  test("holds all 233 first-level entries of chapter 33, and no address twice", () => {
    expect(BRIEF_MENU_ENTRIES).toHaveLength(233);
    const kinds: Record<string, number> = {};
    for (const m of BRIEF_MENU_ENTRIES)
      kinds[m.kind] = (kinds[m.kind] ?? 0) + 1;
    expect(kinds).toEqual({ row: 176, submenu: 55, section: 2 });
    expect(BRIEF_MENU_DETAILS).toHaveLength(68);
    const froms = MENU_MIGRATION.map((m) => m.from);
    expect(new Set(froms).size).toBe(froms.length);
  });

  test("every old row is a menu id of today, or its alias ran out and the row is where the table sends it; it runs the command it names", () => {
    const strays: string[] = [];
    for (const m of MENU_MIGRATION) {
      if (m.kind !== "row") continue;
      // The aliases of the 0.91 moves left in 0.93 (their `removeIn`,
      // PM-0013 amendment 2): an old address is no id any more, and the
      // row must be at its destination.
      if (!today(m.from) && ![m.to, ...(m.also ?? [])].some(today))
        strays.push(m.from);
      const placement = placedAt.get(m.from);
      if (placement && placement.command !== m.command)
        strays.push(`${m.from}: ${m.command} ≠ ${placement.command}`);
    }
    expect(strays).toEqual([]);
  });

  test("every old submenu has rows of today under it, or under where the table sends it", () => {
    const ids = [...MENU_IDS];
    const holds = (path: string) => ids.some((id) => id.startsWith(`${path}/`));
    const empty = MENU_MIGRATION.filter((m) => m.kind === "submenu")
      .filter((m) => !holds(m.from) && !holds(m.to))
      .map((m) => m.from);
    // Window's categories hold the panels' family rows. The modules' own
    // menus (Doc, Slide, Slide Show, Animations, Design) offer panels and
    // module rows only, none of them a host menu id; Draw ▸ Type became a
    // row (Create outlines), not a submenu.
    expect(empty.filter((from) => !FAMILY.test(from))).toEqual([
      "Animations",
      "Design",
      "Doc",
      "Slide",
      "Slide Show",
      "Draw/Type",
    ]);
  });

  test("every row the editor places has a destination", () => {
    const unplanned = menuPlacements()
      .map((p) => routeAddress(p))
      .filter((address) => proposedAddress(address) === null);
    expect(unplanned).toEqual([]);
  });
});

describe("moves (MN-3)", () => {
  test("a route that moved went where the table sends it", () => {
    const astray: string[] = [];
    for (const route of menuPlacements())
      for (const from of route.formerPaths ?? []) {
        const to = proposedAddress(from);
        const also = menuMoveOf(from)?.also ?? [];
        if (to !== routeAddress(route) && !also.includes(routeAddress(route)))
          astray.push(`${from} → ${routeAddress(route)} (the table: ${to})`);
      }
    expect(astray).toEqual([]);
  });
});

describe("proposedAddress", () => {
  test("a row's own entry, else its submenu's move", () => {
    expect(proposedAddress("Edit/Go to page…")).toBe("Layout/Go to page…");
    expect(proposedAddress("Edit/Cut")).toBe("Edit/Cut");
    expect(proposedAddress("Object/Clipping mask/Make")).toBe(
      "Object/Masks/Clipping mask/Make",
    );
    expect(proposedAddress("Type/Format/Bold")).toBe(
      "Type/Character formatting/Bold",
    );
    expect(menuMoveOf("Type/Format/Justify")).toMatchObject({
      to: "Type/Paragraph formatting/Justify",
      section: "Alignment",
    });
    expect(proposedAddress("Nowhere/At all")).toBeNull();
  });

  test("the editor has made every move the brief asks of its own rows", () => {
    // MN-3 made most (Package for handoff… once its command came, DG-2),
    // MN-4 Delete pages… (the highlighted pages, behind a confirmation),
    // MN-5 Generate image…: the image module's Image ▸ Generate row names
    // its old address and opens the host's panel outside the image.
    expect(hostMenuMoves()).toEqual([]);
    // A row that moved is where the table sends it.
    expect(proposedAddress("Layout/Go to page…")).toBe("Layout/Go to page…");
    expect(proposedAddress("Object/Generate image…")).toBe(
      "Image/Generate/Generate image…",
    );
  });
});

describe("search aliases (MN-2)", () => {
  test("an old path reads segment by segment in each locale", () => {
    expect(menuPathAliases("Edit/Go to page…", [en, de])).toEqual([
      "Edit › Go to page…",
      `${de.t("menu.Edit")} › ${de.t("menu.Go to page…")}`,
    ]);
    // A segment with no German word reads in English.
    expect(menuPathAliases("Nowhere/At all", [en, de])).toEqual([
      "Nowhere › At all",
    ]);
  });

  test("a moved command is found by where it was; one that stays adds nothing", () => {
    expect(formerAddressesOf("paged.edit.goTo")).toEqual(["Edit/Go to page…"]);
    expect(menuSearchAliases("paged.edit.goTo", [en, de])).toEqual(
      menuPathAliases("Edit/Go to page…", [en, de]),
    );
    expect(menuSearchAliases("paged.edit.cut", [en, de])).toEqual([]);
    expect(menuSearchAliases("paged.panel.show.paged.xray", [en])).toContain(
      "Explain this",
    );
  });
});
