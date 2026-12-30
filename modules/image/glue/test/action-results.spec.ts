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

// An action gives the same file in the editor and on a computer without one
// (image ADR 496, engine ADR 1570): the chains the Rust test ran natively
// (image-engine/tests/it/actions.rs), run here through the shared registry
// and the shipped wasm, byte for byte and under the same key — the key a
// data column's result is kept by (data ADR 563).

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "bun:test";

import type {
  ActionAsset,
  ActionStep,
  PluginManifest,
} from "@paged-media/plugin-api";
import {
  createActionRegistry,
  createBundleHost,
  loadBundle,
} from "@paged-media/plugin-sdk";

import { imageBundle } from "../src";
import { makeFakeEditor, mapBacking, silentConsole } from "./helpers";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const { inputs, results } = JSON.parse(
  readFileSync(path("./fixtures/action-results.json"), "utf8"),
) as {
  inputs: { mediaType: string; base64: string }[];
  results: {
    input: number;
    chain: ActionStep[];
    key: string;
    mediaType: string;
    sha256: string;
  }[];
};

/** Another bundle that runs them, as the data module does for a column. */
const RUNNER: PluginManifest = {
  id: "media.paged.data",
  name: "data",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { actions: { run: true } },
};

it.skipIf(!existsSync(path("../wasm/image_js_bg.wasm")))(
  "every action's result is the native one, byte for byte [plugin-platform.actions-door]",
  async () => {
    const actions = createActionRegistry();
    const fake = makeFakeEditor();
    const image = loadBundle(() => fake.editor, imageBundle, {
      console: silentConsole,
      storage: mapBacking(),
      actions,
    });
    const { host } = createBundleHost(() => fake.editor, RUNNER, {
      console: silentConsole,
      actions,
      capabilityMode: "enforce",
    });
    const wrong: string[] = [];
    for (const r of results) {
      const input = inputs[r.input]!;
      const ran = await host.actions.runChain(r.chain, {
        bytes: new Uint8Array(Buffer.from(input.base64, "base64")),
        mediaType: input.mediaType,
      });
      const out = ran.output as ActionAsset;
      const sha256 = createHash("sha256").update(out.bytes).digest("hex");
      const name = `${input.mediaType} ${JSON.stringify(r.chain)}`;
      if (sha256 !== r.sha256) wrong.push(`${name}: other bytes`);
      if (ran.key !== r.key) wrong.push(`${name}: key ${ran.key}`);
      if (out.mediaType !== r.mediaType)
        wrong.push(`${name}: ${out.mediaType}`);
    }
    image.dispose();
    expect(wrong).toEqual([]);
    expect(results.length).toBeGreaterThanOrEqual(18);
  },
);
