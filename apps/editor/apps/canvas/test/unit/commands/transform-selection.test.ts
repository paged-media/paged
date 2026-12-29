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

// Editor ADR 1240, amendment 1 — `paged.object.transformSelection`, what a
// recorded canvas gesture replays through: the same move, copy, resize,
// scale or turn on whatever selection a replay hands it, as one operation
// (engine ADR 1528).

import { describe, expect, test } from "bun:test";

import { createCommandRegistry, TRANSFORM_ANCHORS } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { HANDLE_ANCHOR } from "../../../src/commands/box-anchors";
import {
  TRANSFORM_SELECTION_COMMAND,
  transformSelectionOps,
  transformSelectionRefusal,
  type TransformSelectionArgs,
} from "../../../src/commands/transform-selection-args";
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

const targets = ["rectangle:a", "group:b"];
const op = (args: Omit<TransformSelectionArgs, "targets">) => {
  const ops = transformSelectionOps({ targets, ...args });
  expect(ops).toHaveLength(1);
  const { command, args: sent } = ops[0] as { command: string; args: unknown };
  return [command, sent];
};

describe("Transform the selection: the operation [editor-shell.panels.actions]", () => {
  test("a move, a copy, a turn, a scale and a resize", () => {
    covers("command:paged.object.transformSelection");
    expect(op({ transform: "move", dx: 24, dy: -6 })).toEqual([
      "core.transformItems",
      { items: targets, change: { translate: [24, -6] } },
    ]);
    expect(op({ transform: "duplicate", dx: 30 })).toEqual([
      "core.duplicateElements",
      { elementIds: targets, offset: [30, 0] },
    ]);
    // A recorded turn is clockwise on the page, the engine's the other way.
    expect(op({ transform: "rotate", angle: 90 })).toEqual([
      "core.transformItems",
      { items: targets, change: { rotate: -90 }, about: "CenterAnchor" },
    ]);
    // A side left out keeps its size.
    expect(op({ transform: "scale", width: 60, anchor: "southEast" })).toEqual([
      "core.transformItems",
      {
        items: targets,
        change: { size: [60, null] },
        about: "BottomRightAnchor",
      },
    ]);
    expect(op({ transform: "resize", height: 40, anchor: "north" })).toEqual([
      "core.resizeItems",
      { items: targets, height: 40, anchor: "TopCenterAnchor" },
    ]);
  });

  test("every handle names its point, the centre when none is given", () => {
    covers("command:paged.object.transformSelection");
    expect(Object.keys(HANDLE_ANCHOR).sort()).toEqual(
      [...TRANSFORM_ANCHORS].sort(),
    );
    expect(op({ transform: "resize", width: 5 })[1]).toMatchObject({
      anchor: "CenterAnchor",
    });
  });

  test("args a transform cannot do are refused by name; no targets is no op", () => {
    covers("command:paged.object.transformSelection");
    const refusal = (args: Omit<TransformSelectionArgs, "targets">) =>
      transformSelectionRefusal({ targets, ...args });
    expect(refusal({ transform: "move" })).toMatch(/needs dx or dy/);
    expect(refusal({ transform: "resize", width: -1 })).toMatch(/positive/);
    expect(refusal({ transform: "rotate" })).toMatch(/angle/);
    expect(refusal({ transform: "move", dx: 5 })).toBeNull();
    expect(
      transformSelectionOps({ targets: [], transform: "move", dx: 5 }),
    ).toEqual([]);
  });
});

describe("paged.object.transformSelection through the registry [editor-shell.panels.actions]", () => {
  test("the selection's transform in ONE batch", async () => {
    covers("command:paged.object.transformSelection");
    const h = harness();
    const args = { targets, transform: "resize" as const, height: 40 };
    expect(await h.registry.invoke(TRANSFORM_SELECTION_COMMAND, args)).toEqual({
      applied: true,
      undoSteps: 1,
    });
    expect(h.batches).toEqual([
      {
        label: "transform selection resize",
        ops: transformSelectionOps(args),
      },
    ]);
  });

  test("a payload that does not conform is refused before anything runs", async () => {
    covers("command:paged.object.transformSelection");
    const h = harness();
    const run = (transform: string) =>
      h.registry.invoke(TRANSFORM_SELECTION_COMMAND, { targets, transform });
    await expect(run("shear")).rejects.toThrow(/invalidValue/);
    await expect(run("rotate")).rejects.toThrow(/rotate needs an angle/);
    expect(h.batches).toEqual([]);
  });
});
