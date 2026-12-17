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

// The editor's stylesheet reaches the page only through the mount module's
// import: no HTML link, no other entry. When the mount was split it was
// dropped, and the editor rendered unstyled while every DOM test passed
// (happy-dom applies no CSS). This pins the import where the editor starts.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

const MOUNT = new URL("../../../src/app/mount.tsx", import.meta.url);

describe("the editor's stylesheet", () => {
  test("is imported by the module that mounts the editor", () => {
    const source = readFileSync(MOUNT, "utf8");
    expect(source).toMatch(
      /^import "@paged-media\/shell\/styles\/globals\.css";$/m,
    );
  });
});
