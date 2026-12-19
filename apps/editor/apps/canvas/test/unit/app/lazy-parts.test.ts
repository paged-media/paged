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

// Everything that loads when it is first shown can be asked for again after
// a failed load (offline, or a release that replaced the files): it is made
// with the shell's `lazyPart`, not React's `lazy`, which keeps the failure
// for good. A dialog or a flyout stands in a `Deferred` besides, or a load
// that fails takes the whole editor down with the work in it.

import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../..", import.meta.url));

/** The helper itself, and the Direct Layout body: without its files there is
 *  no editor to keep. */
const ALLOWED = [
  "packages/shell/src/PagedShell.tsx",
  "packages/shell/src/chrome/lazy-part.ts",
];

describe("parts that load when first shown", () => {
  test("only the shell's lazyPart uses React's lazy", async () => {
    const found: string[] = [];
    for (const dir of ["apps/canvas/src", "packages/shell/src"])
      for await (const path of new Bun.Glob(`${dir}/**/*.{ts,tsx}`).scan(root))
        if (
          /import[^;]*[{,\s]lazy[,\s][^;]*from "react"/.test(
            await Bun.file(`${root}/${path}`).text(),
          )
        )
          found.push(path);
    expect(found.sort()).toEqual(ALLOWED);
  });
});
