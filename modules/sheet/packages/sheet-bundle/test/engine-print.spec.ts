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

// Sheet ADR 548 — the doors of printing, over the real engine: what reaches
// Rust from TypeScript's shapes, and what comes back.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";

import { bootEngine } from "../src/engine";

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "bin", "sheet_js_bg.wasm"));

describe.skipIf(!built)("printing", () => {
  it("sets a page up, takes it back, and lists the pages", async () => {
    const e = await bootEngine();
    for (let r = 0; r < 60; r += 1) e.setCell(0, r, 0, `row ${r + 1}`);
    const before = e.pageSetup!(0);
    expect(before.paper).toEqual({
      id: 1,
      name: "Letter",
      width: 612,
      height: 792,
    });
    expect(before.fit).toBeNull();
    const was = e.setPageSetup!(0, {
      paper: { name: "A4" },
      fit: { wide: 1, tall: 0 },
      titles: { rows: "1:1", cols: null },
      header: { left: "", center: "&P of &N", right: "" },
      firstPage: undefined,
      errors: undefined,
    });
    expect(was).toEqual(before);
    expect(e.pageSetup!(0)).toMatchObject({
      paper: { id: 9, name: "A4" },
      fit: { wide: 1, tall: 0 },
      titles: { rows: "1:1", cols: null },
      errors: "displayed",
    });

    const pages = e.printPages!();
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({ sheet: 0, number: 1, cols: [0, 0] });
    expect(pages[1]!.titleRows).toEqual([0, 0]);
    expect(pages[1]!.titleCols).toBeUndefined();
    const some = e.printPages!({ sheet: 0, ranges: ["A2:B3"] });
    expect(some.map((p) => [p.rows, p.cols])).toEqual([
      [
        [1, 2],
        [0, 1],
      ],
    ]);

    const text = new TextDecoder().decode(e.pageView!({ sheet: 0 }, 1));
    expect(text).toContain("2 of 2");
    expect(text).toContain("row 60");
    expect(() => e.pageView!({}, 2)).toThrow("There is no page 3");

    e.setPageSetup!(0, was);
    expect(e.pageSetup!(0)).toEqual(before);
    expect(e.paperSizes!().map((p) => p.name)).toContain("A4");
  });
});
