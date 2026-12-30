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
// The editor's half of the web module's parity (web ADR 420): the script of
// `web-conformance/objects` logs here, over the real host and the module's
// wasm, what it logs on a host without an editor (paged-host's `web.rs`).

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { BundleHost } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { webBundle } from "../../src";
import { W1_EMPTY_PAGE } from "../fixtures/corpus";
import { blitzPresent, primeBlitz, recordScene, requireBlitz } from "./blitz";
import { openHost } from "./host";

requireBlitz("web conformance — object model parity");

const DIR = join(import.meta.dir, "../../../web-conformance/objects");
const read = (name: string) => readFileSync(join(DIR, name), "utf8");

describe.skipIf(!blitzPresent)(
  "web conformance — a script gets the same with an editor and without @feat:plugin-web.object-model",
  () => {
    let h: HeadlessHost;

    beforeEach(async () => {
      h = await openHost();
      recordScene(h);
      await h.load(W1_EMPTY_PAGE.bytes());
      await primeBlitz(h.host as unknown as BundleHost);
      h.loadBundle(webBundle);
    });
    afterEach(() => h?.dispose());

    it("logs the recorded lines", async () => {
      const run = await h.runScript(read("objects.js"));
      const said = run.output.map((l) => l.replace(/^\[log\] /, "") + "\n");
      expect(run.error).toBeNull();
      expect(said.join("").split("\n")).toEqual(
        read("objects.log").split("\n"),
      );
    });
  },
);
