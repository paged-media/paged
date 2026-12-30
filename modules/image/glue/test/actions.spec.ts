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

// The image module's actions (PM-0015; extensions ADR 344): the bundle
// registers them on a shared registry, ANOTHER bundle runs them, and an
// output is decoded again by the real engine. What each action does is held
// in Rust (image-engine/tests/it/actions.rs, image ADR 496); this holds the
// bridge, on the built wasm.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "bun:test";

import type { ActionAsset, PluginManifest } from "@paged-media/plugin-api";
import {
  createActionRegistry,
  createBundleHost,
  loadBundle,
} from "@paged-media/plugin-sdk";

import { imageBundle } from "../src";
import generated from "../src/generated/actions.json";
import { bootEngine, type ImageEngine } from "../src/engine";
import { makeFakeEditor, mapBacking, silentConsole } from "./helpers";

const WASM = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "wasm",
  "image_js_bg.wasm",
);
const built = existsSync(WASM);

const RUNNER: PluginManifest = {
  id: "media.paged.data",
  name: "data",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { actions: { run: true } },
};

function hosts() {
  const registry = createActionRegistry();
  const fake = makeFakeEditor();
  const image = loadBundle(() => fake.editor, imageBundle, {
    console: silentConsole,
    storage: mapBacking(),
    actions: registry,
  });
  const runner = createBundleHost(() => fake.editor, RUNNER, {
    console: silentConsole,
    actions: registry,
    capabilityMode: "enforce",
  }).host;
  return { registry, image, runner };
}

/** The declared ids by their last part. */
const ID = Object.fromEntries(
  generated.map((d) => [d.id.split("/")[1]!, d.id]),
) as Record<string, string>;

const W = 20;
const H = 10;

/** A saturated left half (red) and a blue right half, opaque. */
function twoColours(): Uint8Array {
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      px.set(x < W / 2 ? [220, 30, 40, 255] : [20, 40, 200, 255], i);
    }
  return px;
}

let engine: ImageEngine;
let png: ActionAsset;

/** Decode an action's output with the real engine. */
function decoded(out: unknown): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const a = out as ActionAsset;
  expect(a.bytes).toBeInstanceOf(Uint8Array);
  const d = engine.decode(a.bytes);
  try {
    return {
      width: d.width,
      height: d.height,
      rgba: engine.tile(d.handle, 0, 0, d.width, d.height),
    };
  } finally {
    engine.freeImage(d.handle);
  }
}

const px = (r: { width: number; rgba: Uint8Array }, x: number, y: number) =>
  Array.from(r.rgba.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4));

describe.skipIf(!built)(
  "media.paged.image actions on a shared registry [plugin-platform.actions-door]",
  () => {
    beforeAll(async () => {
      engine = await bootEngine();
      png = {
        bytes: engine.encode(twoColours(), W, H, "png"),
        mediaType: "image/png",
      };
    });

    it("registers nine actions, and none without a registry", () => {
      const { runner, image } = hosts();
      expect(runner.actions.list().map((a) => a.id)).toEqual(
        generated.map((d) => d.id),
      );
      expect(
        runner.actions.list("asset").find((a) => a.id === ID.info!)?.output,
      ).toBe("value");
      image.dispose();
      expect(runner.actions.list()).toEqual([]);

      const fake = makeFakeEditor();
      // Without a registry activate registers nothing and does not throw.
      loadBundle(() => fake.editor, imageBundle, {
        console: silentConsole,
        storage: mapBacking(),
      }).dispose();
    });

    it("info reads the size and the colour treatment [image.codec.core-codecs]", async () => {
      const { runner } = hosts();
      const r = await runner.actions.run(ID.info!, png);
      expect(r.output).toMatchObject({
        width: W,
        height: H,
        format: "png",
        colour: "assumed-srgb",
        depthReduced: false,
      });
    });

    it("an asset action answers bytes with their media type, its parameters passed on", async () => {
      const { runner } = hosts();
      const j = (
        await runner.actions.run(ID.convert!, png, {
          format: "jpeg",
          quality: 80,
        })
      ).output as ActionAsset;
      expect(j.mediaType).toBe("image/jpeg");
      expect(Array.from(j.bytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
      const cut = decoded(
        (
          await runner.actions.run(ID.crop!, png, {
            x: 8,
            y: 2,
            width: 4,
            height: 3,
          })
        ).output,
      );
      expect([cut.width, cut.height]).toEqual([4, 3]);
      expect(px(cut, 0, 0)).toEqual([220, 30, 40, 255]);
      const inv = await runner.actions.run(ID.adjust!, png, {
        ops: [{ op: "invert" }],
      });
      expect(px(decoded(inv.output), 2, 5)).toEqual([35, 225, 215, 255]);
    });

    it("a refusal is an error in the engine's words, the action first", async () => {
      const { runner } = hosts();
      await expect(
        runner.actions.run(ID.crop!, png, { x: 30 }),
      ).rejects.toThrow(
        "media.paged.image/crop: the rectangle 30,0 -10×10 does not lie inside the 20×10 picture",
      );
      await expect(
        runner.actions.run(ID.adjust!, png, { adjust: { "no.such": 1 } }),
      ).rejects.toThrow(/no adjustment parameter "no.such"/);
    });

    it("chains decode → crop → greyscale → JPEG, cached on the second run", async () => {
      const { runner } = hosts();
      const steps = [
        { action: ID.crop!, params: { aspect: 1 } },
        { action: ID.greyscale!, params: { format: "jpeg" } },
      ];
      const first = await runner.actions.runChain(steps, png);
      expect(first.cached).toBe(false);
      expect((first.output as ActionAsset).mediaType).toBe("image/jpeg");
      expect(decoded(first.output).width).toBe(10);
      const again = await runner.actions.runChain(steps, {
        bytes: png.bytes.slice(),
        mediaType: "image/png",
      });
      expect(again).toMatchObject({ cached: true, key: first.key });
    });

    it("refuses what is not a picture it decodes", async () => {
      const { runner } = hosts();
      await expect(
        runner.actions.run(ID.convert!, {
          bytes: new TextEncoder().encode("RIFF....WEBP"),
          mediaType: "image/webp",
        }),
      ).rejects.toThrow(/not a picture this engine decodes/);
      await expect(runner.actions.run(ID.convert!, "x")).rejects.toThrow(
        /not an asset/,
      );
    });
  },
);
