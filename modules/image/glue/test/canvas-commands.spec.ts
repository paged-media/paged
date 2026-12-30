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

// @feat: image.object-model
//
// What each command that names its target lowers to on `host.objects`: the
// engine says it (image-engine/src/object/commands.rs), so this runs over
// the built wasm. The object model's spec commits them.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "bun:test";
import type {
  ObjectOp,
  ObjectsSurface,
  ObjectWriteResult,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { bootEngine } from "../src/engine";
import { typedCommands } from "../src/object-model/contribute";

const built = existsSync(
  fileURLToPath(new URL("../wasm/image_js_bg.wasm", import.meta.url)),
);
if (process.env.REQUIRE_REAL_WASM === "1" && !built)
  throw new Error(
    "REQUIRE_REAL_WASM=1 but glue/wasm/image_js_bg.wasm is missing",
  );
const lane = built ? describe : describe.skip;

const C = "media.paged.image.command";
const P = "plugin:media.paged.image";
const IMAGE = `${P}/image/urect`;

lane("the typed commands lower to host.objects writes (unit)", () => {
  const untyped = [
    "rotateCw",
    "rotateCcw",
    "rotate180",
    "flipHorizontal",
    "flipVertical",
    "median",
  ].map((s) => ({
    id: `${C}.${s}`,
    title: s,
    handler: () => undefined,
  }));
  /** The commands over a recording `objects`; nothing is open in the
   *  editor. */
  const rig = () => {
    const writes: ObjectOp[][] = [];
    const ok: ObjectWriteResult = { applied: true, undoSteps: 1 } as never;
    const objects = {
      batch: async (ops: readonly ObjectOp[]) => {
        writes.push([...ops]);
        return ok;
      },
      get: async (_a: string, path: string) =>
        path === "nextLayerId"
          ? { kind: "value", value: 7 }
          : { kind: "value", value: 4 },
    } as unknown as ObjectsSurface;
    const commands = typedCommands(untyped, bootEngine, () => false);
    const run = (id: string, args: unknown) =>
      commands.find((c) => c.id === `${C}.${id}`)!.handler({ objects }, args);
    return { writes, run };
  };

  it("rotate and flip on a named image write its transform", async () => {
    covers("command:media.paged.image.command.rotateCw");
    covers("command:media.paged.image.command.rotateCcw");
    covers("command:media.paged.image.command.rotate180");
    covers("command:media.paged.image.command.flipHorizontal");
    covers("command:media.paged.image.command.flipVertical");
    for (const op of [
      "rotateCw",
      "rotateCcw",
      "rotate180",
      "flipHorizontal",
      "flipVertical",
    ]) {
      const r = rig();
      await r.run(op, { image: IMAGE });
      expect(r.writes).toEqual([
        [{ op: "set", address: IMAGE, path: "transform", value: op }],
      ]);
    }
  });

  it("cropImage and canvasSize write the image's crop and canvasSize", async () => {
    covers("command:media.paged.image.command.cropImage");
    covers("command:media.paged.image.command.canvasSize");
    const r = rig();
    await r.run("cropImage", { image: IMAGE, bounds: [0, 1, 2, 3] });
    await r.run("canvasSize", {
      image: IMAGE,
      width: 4,
      height: 2,
      anchor: "top",
    });
    expect(r.writes).toEqual([
      [{ op: "set", address: IMAGE, path: "crop", value: [0, 1, 2, 3] }],
      [
        {
          op: "set",
          address: IMAGE,
          path: "canvasSize",
          value: { width: 4, height: 2, anchor: "top" },
        },
      ],
    ]);
  });

  it("applyAdjustment creates one adjustment layer and names it, in one batch", async () => {
    covers("command:media.paged.image.command.applyAdjustment");
    const r = rig();
    await r.run("applyAdjustment", {
      image: IMAGE,
      name: "Warm",
      params: { "whiteBalance.temp": 0.2 },
    });
    expect(r.writes).toEqual([
      [
        {
          op: "create",
          kind: `${P}/adjustment`,
          within: IMAGE,
          props: { "whiteBalance.temp": 0.2 },
        },
        {
          op: "set",
          address: `${P}/layer/urect/7`,
          path: "name",
          value: "Warm",
        },
      ],
    ]);
    await expect(
      r.run("applyAdjustment", { image: `${P}/layer/urect/1`, params: {} }),
    ).rejects.toThrow(/^invalidValue: /);
  });

  it("an interactive twin with nothing open refuses with a code", async () => {
    const r = rig();
    expect(() => r.run("median", {})).toThrow(/^unmapped: /);
    await expect(r.run("rotateCw", {})).rejects.toThrow(
      /^unmapped: .*name the image to run it headless/,
    );
    expect(r.writes).toEqual([]);
  });
});
