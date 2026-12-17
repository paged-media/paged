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

// Writes the ML service's test model (editor ADR 290): two one-node ONNX
// models, the two variants of the test registry's `paged.fixture.matte`
// entry, under test/fixtures/ml. Run after changing onnx-fixture.ts and
// paste the printed sha256 and size into test/fixtures/ml/models.json;
// registry.test.ts fails while they disagree.
//
//   bun test/unit/ml/gen-ml-fixtures.ts

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { FIXTURE_DIR, ML_FIXTURES } from "./fixtures";

mkdirSync(FIXTURE_DIR, { recursive: true });
for (const [name, bytes] of Object.entries(ML_FIXTURES)) {
  writeFileSync(join(FIXTURE_DIR, name), bytes());
  const sha = createHash("sha256").update(bytes()).digest("hex");
  console.log(`${name}  sha256 ${sha}  size ${bytes().length}`);
}
