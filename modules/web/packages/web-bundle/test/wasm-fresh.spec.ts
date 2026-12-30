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

// Is the wasm these specs execute the one the Rust sources build?
//
// Every spec runs bin/web_source_bg.wasm (the source rules and the bake),
// and those that boot the engine bin/blitz_web_bg.wasm, which are build
// output (gitignored) — whatever scripts/build-wasm.sh last left there. A Rust change not followed by a rebuild would leave the suite
// testing the OLD engine and passing. The build script stamps the source
// hash into the wasm (`engine_source_hash()`) and beside it
// (bin/SOURCE_HASH); this recomputes the hash from the checkout and
// compares all three.
//
// Same dual gate as engine.spec.ts: no artifact at all skips locally and
// FAILS under REQUIRE_REAL_ENGINE=1. A PRESENT artifact is always checked —
// a stale one is never silently tested.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, setDefaultTimeout } from "bun:test";

import { sourceHash } from "../../../../../tooling/js/source-hash.mjs";

// The hash walks the module's Rust sources synchronously. Warm that is a few
// milliseconds; the first read of a cold checkout, with every test worker
// reading at once, has taken several seconds on a developer machine.
setDefaultTimeout(30_000);

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, "..", "bin");
const ARTIFACTS = ["web_source", "blitz_web"];
const wasmOf = (name: string) => join(BIN, `${name}_bg.wasm`);
const STAMP = join(BIN, "SOURCE_HASH");
const present = ARTIFACTS.some((name) => existsSync(wasmOf(name)));
const required = process.env.REQUIRE_REAL_ENGINE === "1";

const REBUILD = "rebuild it with `bash scripts/build-wasm.sh --engine`";

describe.skipIf(!present && !required)(
  "the engine wasm in bin/ matches the Rust sources",
  () => {
    it("both wasm files and their SOURCE_HASH are present", () => {
      for (const name of ARTIFACTS) {
        const wasm = wasmOf(name);
        expect(existsSync(wasm), `${wasm} missing — ${REBUILD}`).toBe(true);
      }
      expect(existsSync(STAMP), `${STAMP} missing — ${REBUILD}`).toBe(true);
    });

    it("SOURCE_HASH equals the hash of the checkout's sources", () => {
      const stamped = existsSync(STAMP)
        ? readFileSync(STAMP, "utf8").trim()
        : "(none)";
      expect(
        stamped,
        `the wasm was built from different sources than this checkout — ${REBUILD}`,
      ).toBe(sourceHash("web"));
    });

    it.each(ARTIFACTS)(
      "%s itself carries the same hash (the stamp file was not edited by hand)",
      async (name) => {
        const glue = (await import(
          /* @vite-ignore */ join(BIN, `${name}.js`)
        )) as {
          initSync(o: { module: Buffer }): unknown;
          engine_source_hash?: () => string;
        };
        glue.initSync({ module: readFileSync(wasmOf(name)) });
        expect(
          typeof glue.engine_source_hash,
          `the wasm exports no engine_source_hash — it predates the stamp; ${REBUILD}`,
        ).toBe("function");
        const stamped = existsSync(STAMP)
          ? readFileSync(STAMP, "utf8").trim()
          : "(none)";
        expect(glue.engine_source_hash!()).toBe(stamped);
      },
    );
  },
);
