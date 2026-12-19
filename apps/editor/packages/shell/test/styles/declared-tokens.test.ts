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

// A colour token a style names and the theme does not declare is no colour:
// its fallback is the same in every theme (amber words made for white on the
// dark bar), and without one the declaration is dropped (a pressed button
// that looks like any other). Every `--pg-*` and `--chrome-*` the editor
// reads is declared in the style sheets, or set by the code that names it.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../..", import.meta.url));
const SOURCES = ["packages/shell/src", "packages/ui/src", "apps/canvas/src"];

test("every theme token the editor reads is declared", async () => {
  const declared = new Set<string>();
  const read = new Map<string, string>();
  for (const dir of SOURCES)
    for await (const path of new Bun.Glob(`${dir}/**/*.{ts,tsx,css}`).scan(
      root,
    )) {
      const text = await Bun.file(`${root}/${path}`).text();
      // `--pg-x: …` in a style sheet, `"--pg-x": …` in an inline style.
      for (const [, name] of text.matchAll(/(--(?:pg|chrome)-[\w-]+)"?\s*:/g))
        declared.add(name!);
      for (const [, name] of text.matchAll(/var\((--(?:pg|chrome)-[\w-]+)/g))
        if (!read.has(name!)) read.set(name!, path);
    }
  expect([...read].filter(([name]) => !declared.has(name))).toEqual([]);
});
