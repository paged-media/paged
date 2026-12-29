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

// The bundle this package ships, held to the command line: the wasm session
// lays every page out exactly as the native `paged` does, for the same faces
// (engine ADR 1525). The engine's own test compares the two load paths
// natively (`paged-host`'s `viewer` test); this one compares the artifacts.
//
// It needs the built session wasm (`wasm/`) and a `paged` binary
// (`PAGED_CLI_BIN`). Without them it says `unavailable` and passes, unless
// `PAGED_REQUIRE_PAGED_CLI=1`.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "bun:test";

const root = resolve(import.meta.dir, "..");
const repo = resolve(root, "../../../..");
const wasm = join(root, "wasm/paged_sdk_bg.wasm");
const paged = process.env.PAGED_CLI_BIN ?? "";

/** The documents, with the families each sets text in and does not carry. */
const DOCUMENTS: [document: string, families: string[]][] = [
  ["apps/editor/apps/canvas/demos/assets/business-card.paged", []],
  ["apps/editor/apps/canvas/demos/assets/postcard.paged", []],
  ["apps/editor/apps/canvas/demos/assets/price-list.paged", []],
  ["engine/core/corpus/ids-scripts/templates/basic.idml", ["Open Sans"]],
];

/** What stands in for them on both sides. */
const FACE = join(repo, "engine/core/corpus/fonts/Inter.ttf");

/** The profile both sides are given for a document that asks for one, so
 *  the test does not depend on the profiles this machine has. */
const PROFILE = join(
  repo,
  "apps/editor/apps/canvas/demos/assets/demo-cmyk.icc",
);

interface BundledSession {
  load(
    bytes: Uint8Array,
    font?: Uint8Array,
  ): { ok: boolean; messages: { code: string; message: string }[] };
  register_font(
    family: string,
    style: string | undefined,
    bytes: Uint8Array,
  ): void;
  register_color_profile(name: string, bytes: Uint8Array): void;
  pageDigests(): BigUint64Array;
  free(): void;
}

const missing = !existsSync(wasm)
  ? "wasm/ is not built (moon run core:wasm-pkg)"
  : !paged || !existsSync(paged)
    ? "PAGED_CLI_BIN names no paged binary"
    : null;
if (missing && process.env.PAGED_REQUIRE_PAGED_CLI === "1")
  throw new Error(`required, but unavailable: ${missing}`);
if (missing)
  console.warn(`unavailable: viewer bundle against paged: ${missing}`);

describe.skipIf(missing !== null)("the shipped session wasm", () => {
  let open: () => Promise<BundledSession>;

  beforeAll(async () => {
    const glue = (await import(join(root, "wasm/paged_sdk.js"))) as {
      initSync(init: { module: Uint8Array }): unknown;
      ViewerSession: { ["new"](): Promise<BundledSession> };
    };
    glue.initSync({ module: readFileSync(wasm) });
    // The session asks whether WebGPU is there before it is made; laying a
    // document out does not use it.
    if (!("gpu" in navigator))
      Object.defineProperty(navigator, "gpu", {
        value: {},
        configurable: true,
      });
    open = () => glue.ViewerSession["new"]();
  });

  for (const [document, families] of DOCUMENTS) {
    it(`lays out ${document.split("/").pop()} as paged does`, async () => {
      const file = join(repo, document);
      const bytes = readFileSync(file);
      const session = await open();
      try {
        let loaded = session.load(bytes);
        expect(loaded.ok, JSON.stringify(loaded.messages)).toBe(true);
        const wanted = loaded.messages
          .find((m) => m.code === "idml.import.cmykProfileMissing")
          ?.message.match(/"([^"]+)"/)?.[1];
        const given: string[] = [];
        // `paged digest` marks text set in a stand-in face, as the editor's
        // canvas does; the viewer reports it instead. So both get a face for
        // every family the document names.
        const standIns = loaded.messages.filter(
          (m) => m.code === "idml.import.fontSubstituted",
        );
        expect(standIns.length).toBe(families.length);
        for (const family of families) {
          session.register_font(family, undefined, readFileSync(FACE));
          given.push("--font-family", `${family}=${FACE}`);
        }
        if (wanted) {
          session.register_color_profile(wanted, readFileSync(PROFILE));
          given.push("--cmyk-profile", PROFILE);
        }
        if (given.length > 0) {
          loaded = session.load(bytes);
          const codes = loaded.messages.map((m) => m.code);
          expect(codes).not.toContain("idml.import.cmykProfileMissing");
          expect(codes).not.toContain("idml.import.fontSubstituted");
        }

        const report = JSON.parse(
          // Exact 64-bit digests: JSON.parse would round them.
          execFileSync(
            paged,
            ["digest", file, "--compact", "--no-system-fonts", ...given],
            {
              encoding: "utf8",
              env: { ...process.env, PAGED_CMYK_PROFILE: "" },
            },
          ).replace(/:(\d{16,})/g, ':"$1"'),
        ) as { pageDigests: Record<string, string> };
        const native = Object.values(report.pageDigests).sort();
        expect(native.length).toBeGreaterThan(0);

        const bundled = Array.from(session.pageDigests(), String).sort();
        expect(bundled).toEqual(native);
      } finally {
        session.free();
      }
    }, 60_000);
  }
});
