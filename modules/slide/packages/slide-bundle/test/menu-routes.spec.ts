/*
 * This file is part of paged (https://paged.media).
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

// The Direct Layout menu routes (editor ADR 1248; the design brief's
// chapter 33): the deck's verbs are one Presentations directory in four
// headed sections, its file verbs sit in File ▸ Open by format and Other
// formats, its media in Insert ▸ Slide media, and every moved row names
// the address it had.

import { describe, expect, it } from "bun:test";

import { ANIM_MENU } from "../src/anim/contribute";
import { CONTENT_MENU } from "../src/content-commands";
import { DESIGN_MENU } from "../src/design";
import { MASTER_MENU } from "../src/masters-commands";
import { MENU_ENTRIES } from "../src/menu";
import { routeExtras, type SlideMenuRow } from "../src/menu-routes";
import { OUTPUT_MENU } from "../src/output/commands";
import { SHOW_MENU } from "../src/show/contribute";

const ROWS: SlideMenuRow[] = [
  ...MENU_ENTRIES,
  ...ANIM_MENU,
  ...CONTENT_MENU,
  ...DESIGN_MENU,
  ...MASTER_MENU,
  ...OUTPUT_MENU,
  ...SHOW_MENU,
];

/** The Presentations rows as the bar sorts one level: a group ranks by its
 *  lowest order, rows by order inside it. */
function presentations(): SlideMenuRow[] {
  const rows = ROWS.filter(([p]) => p.startsWith("Presentations/"));
  const rank = new Map<string, number>();
  for (const [, , g, o] of rows)
    rank.set(g, Math.min(rank.get(g) ?? Infinity, o));
  return rows.sort((a, b) => rank.get(a[2])! - rank.get(b[2])! || a[3] - b[3]);
}

describe("the Presentations directory", () => {
  it("holds the four sections, in order, as headings rather than flyouts", () => {
    const rows = presentations();
    // One level: no row nests a flyout under the directory.
    expect(rows.every(([p]) => p.split("/").length === 2)).toBe(true);
    const headings = rows
      .map(([p, , g, , f]) => routeExtras(p, g, f).groupLabel)
      .filter((h): h is string => h !== undefined);
    expect([...new Set(headings)]).toEqual([
      "Slide editing",
      "Themes",
      "Animations",
      "Presenting",
    ]);
    expect(rows.map(([p]) => p.slice("Presentations/".length))).toEqual([
      "New slide",
      "Duplicate slide",
      "Delete slide",
      "Reset slide",
      "Move slide up",
      "Move slide down",
      "Previous slide",
      "Next slide",
      "Add Section",
      "Format Painter",
      "Copy formatting",
      "Paste formatting",
      "SmartArt text pane",
      "New comment",
      "Slide sorter",
      "Slide master",
      "Themes",
      "Browse for Themes…",
      "Animation Pane",
      "Preview Animations",
      "Animation Painter",
      "From Beginning",
      "From Current Slide",
      "Presenter View",
      "Rehearse Timings",
      "Custom Shows…",
    ]);
  });

  it("every row names the address it had, and its old directory is a search word", () => {
    for (const [path, , group, , former] of presentations()) {
      expect(former, path).toHaveLength(1);
      const old = former![0].split("/")[0];
      expect(["Slide", "Slide Show", "Design", "Animations", "View"]).toContain(
        old,
      );
      const { aliases } = routeExtras(path, group, former);
      if (old === "View") expect(aliases).toBeUndefined();
      else expect(aliases).toEqual([old]);
    }
    expect(
      SHOW_MENU.find(([p]) => p === "Presentations/Slide sorter")?.[4],
    ).toEqual(["View/Slide Sorter"]);
    expect(
      MASTER_MENU.find(([p]) => p === "Presentations/Slide master")?.[4],
    ).toEqual(["View/Slide Master"]);
  });

  it("no row registers under a former top-level menu", () => {
    const tops = new Set(ROWS.map(([p]) => p.split("/")[0]));
    expect([...tops].sort()).toEqual(["File", "Insert", "Presentations"]);
  });
});

describe("the deck's rows in the host's menus", () => {
  const row = (path: string) => ROWS.find(([p]) => p === path);

  it("the PowerPoint file verbs are File ▸ Open by format and File ▸ Other formats", () => {
    expect(row("File/Open by format/PowerPoint deck…")?.slice(2)).toEqual([
      "open",
      16.5,
      ["File/Open PowerPoint deck…"],
    ]);
    expect(row("File/Other formats/PowerPoint deck…")?.slice(2)).toEqual([
      "produce",
      55.1,
      ["File/Export PowerPoint deck…"],
    ]);
    expect(row("File/Other formats/Export presentation…")?.slice(2)).toEqual([
      "produce",
      55.2,
      ["File/Export…"],
    ]);
    expect(
      row("File/Other formats/Save as presentation template…")?.slice(2),
    ).toEqual(["produce", 55.3, ["File/Save as template…"]]);
  });

  it("the slide media are Insert ▸ Slide media, in the host's content section", () => {
    const media = ROWS.filter(([p]) => p.startsWith("Insert/Slide media/"))
      .sort((a, b) => a[3] - b[3])
      .map(([p, , g, o, f]) => [p.split("/")[2], g, o, f]);
    expect(media).toEqual([
      ["Shapes…", "content", 60, ["Insert/Shapes…"]],
      ["Pictures…", "content", 61, ["Insert/Pictures…"]],
      ["Icons…", "content", 62, ["Insert/Icons…"]],
      ["Video…", "content", 63, ["Insert/Video…"]],
      ["Audio…", "content", 64, ["Insert/Audio…"]],
    ]);
  });
});
