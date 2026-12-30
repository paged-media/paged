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
// The editor's half of the PDF module's parity (publish ADR 662): the script
// of `test/parity` logs here, over the real host and the module's wasm, what
// it logs on a host without an editor (paged-host's `parity.rs`).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "bun:test";

import { createHeadlessHost } from "@paged-media/plugin-sdk";

import { pdfBundle } from "../../src/activate";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
const read = (name: string) =>
  readFileSync(new URL(`../parity/${name}`, import.meta.url), "utf8");

it("[editor-shell.import-svg-pdf-vectors] a script gets the same with an editor and without", async () => {
  const h = await createHeadlessHost({ resolveFrom: ENGINE_ANCHOR });
  try {
    h.loadBundle(pdfBundle);
    await h.newBlank(612, 792);
    const run = await h.runScript(read("artwork.js"));
    const said = run.output.map((l) => l.replace(/^\[log\] /, "") + "\n");
    expect(run.error).toBeNull();
    expect(said.join("").split("\n")).toEqual(read("artwork.log").split("\n"));
  } finally {
    h.dispose();
  }
});
