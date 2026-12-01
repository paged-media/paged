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

// The engine builds the crates in engine/core/vendor (patched copies of
// published crates: the colour engine, the geometry, the PDF syntax, the AV1
// decoder, the shaders) into what ships, through `[patch.crates-io]`. A
// workflow that runs when the engine's crates change must run when those
// copies change too: a vendored change once reached the shipped wasm with
// neither the editor's tests nor the deploy running on main.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

const WORKFLOWS = join(import.meta.dir, "..", "..", ".github", "workflows");

test("every workflow filtered on the engine's crates is filtered on its vendored crates too", () => {
  const missing = readdirSync(WORKFLOWS)
    .filter((f) => /\.ya?ml$/.test(f))
    .filter((f) => {
      const text = readFileSync(join(WORKFLOWS, f), "utf8");
      const crates = (text.match(/- "engine\/core\/crates\/\*\*"/g) ?? [])
        .length;
      const vendor = (text.match(/- "engine\/core\/vendor\/\*\*"/g) ?? [])
        .length;
      return crates > vendor;
    });
  expect(missing).toEqual([]);
});
