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

// W2.3 (sheet ADR 526) — hyperlinks in the grid: the link under a point.

import { describe, expect, it } from "bun:test";

import { linkAt, type GridScene } from "../src";

const scene: GridScene = {
  viewport: {
    firstRow: 0,
    firstCol: 0,
    rows: 3,
    cols: 3,
    xOffsets: [0, 40, 80, 120],
    yOffsets: [0, 15, 30, 45],
  },
  cells: [],
  styles: [],
  gridlines: { h: [], v: [] },
  links: [
    { row: 0, col: 0, x: 0, y: 0, w: 40, h: 15, url: "https://paged.media" },
  ],
};

describe("hyperlinks and pictures in the grid [sheet.xlsx.pictures]", () => {
  it("finds the link under a point", () => {
    expect(linkAt(scene, 10, 5)?.url).toBe("https://paged.media");
    expect(linkAt(scene, 50, 5)).toBeNull();
  });
});
