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

// WP4.4 — Transform Each (`paged.object.transformEach`) names one
// `transformItems` with `each` (engine ADR 1528): every object about its own
// reference point, scale → rotate → move, reflect, a seeded random.

import { describe, expect, test } from "bun:test";

import { createCommandRegistry } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  REFERENCE_ANCHOR,
  REFERENCE_POINTS,
} from "../../../src/commands/box-anchors";
import {
  TRANSFORM_EACH_COMMAND,
  transformEachOps,
  type TransformEachArgs,
} from "../../../src/commands/transform-each-args";
import { buildTransformCommands } from "../../../src/commands/transform-commands";

/** The commands, with what they commit; `still`: the engine changes nothing. */
function harness(still = false) {
  const batches: Array<{ ops: unknown[]; label?: string }> = [];
  const registry = createCommandRegistry(() => ({}));
  for (const c of buildTransformCommands({
    async batch(ops, opts) {
      batches.push({ ops: [...ops], label: opts?.label });
      return { applied: true, undoSteps: still ? 0 : 1 };
    },
  }))
    registry.register(c);
  return { registry, batches };
}

const targets = ["rectangle:a", "oval:b"];
const argsOf = (p: Partial<TransformEachArgs>) =>
  (transformEachOps({ targets, ...p })[0] as { args: Record<string, unknown> })
    .args;

describe("Transform Each [editor-shell.align-transform-each]", () => {
  test("nothing given: every amount neutral, each about its own centre", () => {
    covers("command:paged.object.transformEach");
    expect(transformEachOps({ targets })).toEqual([
      {
        op: "invoke",
        command: "core.transformItems",
        args: {
          items: targets,
          change: { scale: [1, 1], rotate: 0, translate: [0, 0] },
          about: "CenterAnchor",
          each: true,
        },
      },
    ]);
    expect(transformEachOps({ targets: [] })).toEqual([]);
  });

  test("percent to factor, points and degrees as given", () => {
    covers("command:paged.object.transformEach");
    expect(
      argsOf({ scaleH: 200, scaleV: 50, angle: 30, moveH: 5, moveV: -7 }),
    ).toMatchObject({
      change: { scale: [2, 0.5], rotate: 30, translate: [5, -7] },
    });
  });

  test("the nine reference points, row by row", () => {
    covers("command:paged.object.transformEach");
    expect(REFERENCE_POINTS.map((reference) => argsOf({ reference }).about))
      // prettier-ignore
      .toEqual([
        "TopLeftAnchor",
        "TopCenterAnchor",
        "TopRightAnchor",
        "LeftCenterAnchor",
        "CenterAnchor",
        "RightCenterAnchor",
        "BottomLeftAnchor",
        "BottomCenterAnchor",
        "BottomRightAnchor",
      ]);
    expect(Object.keys(REFERENCE_ANCHOR)).toEqual([...REFERENCE_POINTS]);
  });

  test("reflect X flips top and bottom, reflect Y left and right; the turn is made before the mirror", () => {
    covers("command:paged.object.transformEach");
    const change = (p: Partial<TransformEachArgs>) =>
      argsOf({ angle: 30, ...p }).change;
    expect(change({ reflectX: true })).toMatchObject({
      reflect: "vertical",
      rotate: -30,
    });
    expect(change({ reflectY: true })).toMatchObject({
      reflect: "horizontal",
      rotate: -30,
    });
    // Both mirrors are a half turn, which any turn passes through unchanged.
    expect(change({ reflectX: true, reflectY: true })).toMatchObject({
      reflect: "both",
      rotate: 30,
    });
  });

  test("random goes along as its seed", () => {
    covers("command:paged.object.transformEach");
    expect(argsOf({ random: true, seed: 7 })).toHaveProperty("random", 7);
    expect(argsOf({ random: false, seed: 7 })).not.toHaveProperty("random");
  });
});

describe("paged.object.transformEach through the registry [editor-shell.align-transform-each]", () => {
  test("the whole selection in ONE batch", async () => {
    covers("command:paged.object.transformEach");
    const h = harness();
    const args = { targets, scaleH: 50, reference: "topLeft" as const };
    expect(await h.registry.invoke(TRANSFORM_EACH_COMMAND, args)).toEqual({
      applied: true,
      undoSteps: 1,
    });
    expect(h.batches).toEqual([
      { label: "transform each", ops: transformEachOps(args) },
    ]);
  });

  test("nothing to change: zero undo steps; bad args refused", async () => {
    covers("command:paged.object.transformEach");
    const h = harness(true);
    expect(
      await h.registry.invoke(TRANSFORM_EACH_COMMAND, { targets }),
    ).toEqual({ applied: true, undoSteps: 0 });
    await expect(
      h.registry.invoke(TRANSFORM_EACH_COMMAND, {
        targets,
        reference: "nowhere",
      }),
    ).rejects.toThrow(/invalidValue/);
    expect(h.batches).toHaveLength(1);
  });
});
