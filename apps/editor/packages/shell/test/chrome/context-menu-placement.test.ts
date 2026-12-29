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

// ADR 232 §3 as amended: a menu Shift+F10 opens under text stays under its
// line and scrolls, or opens above it; it never covers the line.

import { describe, expect, test } from "bun:test";

import { contextMenuPlacement } from "../../src/chrome/context-menu-placement";

describe("the canvas context menu's placement", () => {
  test("a point (a right-click, a selection's centre) is a point: the menu goes where it fits", () => {
    expect(contextMenuPlacement({ x: 40, y: 500 }, 720)).toEqual({
      top: 500,
      height: 0,
    });
  });

  test("under a line, the anchor is the line, and the menu is held below it at the room left", () => {
    // A caret's line from 382 to 390 in a 720 px window: 322 px below.
    expect(contextMenuPlacement({ x: 531, y: 390, lineTop: 382 }, 720)).toEqual(
      { top: 382, height: 8, maxHeight: 322 },
    );
  });

  test("with too little room below for a few rows, it is not held: it opens above the line, not over it", () => {
    const place = contextMenuPlacement({ x: 10, y: 640, lineTop: 628 }, 720);
    expect(place).toEqual({ top: 628, height: 12 });
  });
});

describe("a menu at a point, once its height is known", () => {
  const at = (y: number, menuHeight: number) =>
    contextMenuPlacement({ x: 40, y }, 900, menuHeight);

  test("with room below it opens below the point", () => {
    expect(at(200, 600)).toEqual({
      top: 200,
      height: 0,
      side: "bottom",
      offset: 0,
    });
  });

  test("with no room below it opens upwards", () => {
    expect(at(700, 600)).toEqual({
      top: 700,
      height: 0,
      side: "top",
      offset: 0,
    });
  });

  test("fitting neither below nor above, it moves up to the window's bottom edge, every row in view", () => {
    // 8 px from either edge: a 700 px menu ends at 892.
    expect(at(450, 700)).toEqual({
      top: 450,
      height: 0,
      side: "bottom",
      offset: 192 - 450,
    });
  });

  test("taller than the window it takes the window's height and scrolls", () => {
    expect(at(450, 1200)).toEqual({
      top: 450,
      height: 0,
      side: "bottom",
      offset: 8 - 450,
      maxHeight: 884,
    });
  });
});
