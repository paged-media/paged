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

// A narrow editor's menu bar (chrome/menu/more.ts; the Direct Layout
// brief's main header and chapter 33): whole menus nest under More, then
// under Menu, in the bar's order; nothing is clipped or dropped. The
// measuring (a zone that clips the bar) is the release check RC5's, in a
// browser (tests/e2e/direct-layout/menus/).

import { describe, expect, test } from "bun:test";

import {
  fitMenus,
  KEPT_BESIDE_MORE,
  narrower,
} from "../../../src/chrome/menu/more";
import type { MenuNode } from "../../../src/chrome/menu/tree";

const menus = (...labels: string[]): Array<[string, MenuNode[]]> =>
  labels.map((label) => [
    label,
    [{ type: "leaf", label: `${label} row`, command: label, order: 0 }],
  ]);

const CORE = menus(
  "File",
  "Edit",
  "Insert",
  "Object",
  "Type",
  "Layout",
  "View",
  "Plugins",
  "Window",
  "Help",
);

describe("narrower", () => {
  test("a clipped bar nests one step at a time: More, then Menu", () => {
    expect(narrower("full")).toBe("more");
    expect(narrower("more")).toBe("menu");
  });
});

describe("fitMenus", () => {
  test("full: every menu on the bar", () => {
    const fitted = fitMenus(CORE, menus("Draw"), "full");
    expect(fitted.core.map(([l]) => l)).toEqual(CORE.map(([l]) => l));
    expect(fitted.context.map(([l]) => l)).toEqual(["Draw"]);
  });

  test("more: the first menus stay, the rest nest whole under More, in order; the contextual menu stays", () => {
    const fitted = fitMenus(CORE, menus("Draw"), "more");
    expect(fitted.core.map(([l]) => l)).toEqual([
      ...CORE.slice(0, KEPT_BESIDE_MORE).map(([l]) => l),
      "More",
    ]);
    const [, more] = fitted.core.at(-1)!;
    expect(more.map((n) => n.label)).toEqual(
      CORE.slice(KEPT_BESIDE_MORE).map(([l]) => l),
    );
    // Whole: each nested menu keeps its rows.
    expect(more[0]).toMatchObject({
      type: "submenu",
      children: CORE[KEPT_BESIDE_MORE]![1],
    });
    expect(fitted.context.map(([l]) => l)).toEqual(["Draw"]);
  });

  test("menu: one Menu holds every menu, the contextual ones last", () => {
    const fitted = fitMenus(CORE, menus("Image"), "menu");
    expect(fitted.core.map(([l]) => l)).toEqual(["Menu"]);
    expect(fitted.context).toEqual([]);
    expect(fitted.core[0]![1].map((n) => n.label)).toEqual([
      ...CORE.map(([l]) => l),
      "Image",
    ]);
  });

  test("a bar that already fits is left alone", () => {
    const few = menus("File", "Edit");
    expect(fitMenus(few, [], "more").core).toEqual(few);
  });
});
