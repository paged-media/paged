#!/usr/bin/env bun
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

// The README's samples, type-checked against the published types: each
// ```ts block becomes a module of its own in test/samples/.out, which
// `bun check -p test/samples/tsconfig.json` checks with the names a sample
// may use of its reader's page (test/samples/page.d.ts). Part of
// `bun run typecheck`: a sample that no longer fits fails there.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(PKG, "test/samples/.out");

const lines = readFileSync(join(PKG, "README.md"), "utf8").split("\n");
const samples = [];
let open = null;
lines.forEach((line, i) => {
  const fence = /^(\s*)```(\w*)/.exec(line);
  if (!fence) open?.body.push(line);
  else if (open) {
    if (open.lang === "ts") samples.push(open);
    open = null;
  } else open = { lang: fence[2], line: i + 1, body: [] };
});
if (samples.length < 4)
  throw new Error(`README.md: ${samples.length} ts samples found, expected 4+`);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const s of samples)
  writeFileSync(
    join(OUT, `readme-line-${s.line}.ts`),
    `${s.body.join("\n")}\nexport {};\n`,
  );
console.log(`README.md: ${samples.length} samples to check`);
