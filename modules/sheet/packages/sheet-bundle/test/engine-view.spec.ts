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

// Sheet ADR 544 — the doors of a worksheet that is a surface of its own, over
// the real engine: what reaches Rust from TypeScript's shapes.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";

import { bootEngine } from "../src/engine";

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "bin", "sheet_js_bg.wasm"));

describe.skipIf(!built)("a worksheet's own surface", () => {
  it("draws a frame, tells a pointer what it shows, and scrolls by points", async () => {
    const e = await bootEngine();
    for (let r = 0; r < 60; r += 1) e.setCell(0, r, 0, `row ${r + 1}`);
    e.setFreeze!(0, 1, 0);
    const at = e.scrollGrid!(
      0,
      { firstRow: 1, firstCol: 0, scrollX: 0, scrollY: 0 },
      5,
      20,
    );
    expect(at).toEqual({ firstRow: 2, firstCol: 0, scrollX: 5, scrollY: 5 });

    const shown = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const window = { ...at, widthPt: 300, heightPt: 200 };
    const plain = shown(e.getGridView!(0, window));
    expect(plain).toContain("row 1");
    expect(plain).toContain("row 3");
    expect(plain).not.toContain("row 2");
    const marked = shown(
      e.getGridView!(0, window, {
        selection: { anchorRow: 2, anchorCol: 0, rows: 2, cols: 1 },
        active: null,
        areas: undefined,
        references: [
          { top: 3, left: 0, bottom: 3, right: 0, color: "#118833" },
        ],
        editing: { row: 2, col: 0 },
        guide: { axis: "row", at: 40.5 },
        filters: [{ row: 0, col: 0, on: true }],
      }),
    );
    expect(marked).not.toContain("row 3");
    expect(marked.length).toBeGreaterThan(plain.length);

    const scene = e.getGridScene(0, at.firstRow, at.firstCol, 300, 200, {
      scrollX: at.scrollX,
      scrollY: at.scrollY,
      cells: false,
    });
    expect(scene.cells).toEqual([]);
    expect(scene.viewport.rowIndices?.slice(0, 3)).toEqual([0, 2, 3]);
    expect(scene.viewport.yOffsets.slice(0, 3)).toEqual([0, 15, 25]);
    const cut = e.getGridScene(0, at.firstRow, at.firstCol, 300, 200, {
      ...at,
      cut: true,
    });
    expect(cut.viewport.cols).toBe(scene.viewport.cols + 1);

    e.setColWidth!(0, 0, 0, e.colWidthOfPt!(90));
    const wide = e.getGridScene(0, 0, 0, 300, 200, { cells: false });
    expect(wide.viewport.xOffsets[1]).toBe(90);
    e.dispose();
  });
});
