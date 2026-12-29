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

// WP4.4 — Align / Distribute (`paged.align.objects`) names one `alignItems`
// (engine ADR 1528). Where the objects land is the engine's: its tests
// (`paged-canvas` `item_sets`) and `tests/headless/commands-object.test.ts`.

import { describe, expect, test } from "bun:test";

import { createCommandRegistry } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  ALIGN_COMMAND,
  ALIGN_KINDS,
  ALIGN_SCOPES,
  alignItemsArgs,
  alignOps,
} from "../../../src/commands/align-args";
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

describe("paged.align.objects [editor-shell.align-transform-each]", () => {
  test("every kind and scope is one alignItems under the same name", () => {
    covers("command:paged.align.objects");
    for (const kind of ALIGN_KINDS)
      for (const to of ALIGN_SCOPES)
        expect(alignOps({ kind, targets, to })).toEqual([
          {
            op: "invoke",
            command: "core.alignItems",
            args: { items: targets, align: kind, to },
          },
        ]);
    expect(alignOps({ kind: "left", targets: [] })).toEqual([]);
  });

  test("the key counts with the key object scope, while it is selected", () => {
    covers("command:paged.align.objects");
    const args = (to: "keyObject" | "page", key: string) =>
      alignItemsArgs({ kind: "left", targets, to, key }, (a) => a);
    expect(args("keyObject", "group:b")).toHaveProperty("key", "group:b");
    expect(args("keyObject", "oval:gone")).not.toHaveProperty("key");
    expect(args("page", "group:b")).not.toHaveProperty("key");
  });

  test("a fixed spacing goes along; one that is no number does not", () => {
    covers("command:paged.align.objects");
    const args = (spacing: number) =>
      alignItemsArgs({ kind: "spaceH", targets, spacing }, (a) => a);
    expect(args(0)).toHaveProperty("spacing", 0);
    expect(args(Number.NaN)).not.toHaveProperty("spacing");
  });

  test("one batch named after the alignment", async () => {
    covers("command:paged.align.objects");
    const h = harness();
    expect(
      await h.registry.invoke(ALIGN_COMMAND, { kind: "left", targets }),
    ).toEqual({ applied: true, undoSteps: 1 });
    expect(h.batches).toEqual([
      { label: "align left", ops: alignOps({ kind: "left", targets }) },
    ]);
  });

  test("nothing to move is no undo step; no targets, no batch", async () => {
    covers("command:paged.align.objects");
    const h = harness(true);
    const nothing = { applied: true, undoSteps: 0 };
    const run = (over: string[]) =>
      h.registry.invoke(ALIGN_COMMAND, { kind: "left", targets: over });
    expect(await run(targets)).toEqual(nothing);
    expect(h.batches).toHaveLength(1);
    expect(await run([])).toEqual(nothing);
    expect(h.batches).toHaveLength(1);
  });

  test("a payload that does not match the declared args is refused", async () => {
    covers("command:paged.align.objects");
    const h = harness();
    await expect(
      h.registry.invoke(ALIGN_COMMAND, { kind: "diagonal", targets: [] }),
    ).rejects.toThrow(/^invalidValue: paged\.align\.objects/);
    await expect(
      h.registry.invoke(ALIGN_COMMAND, {
        kind: "left",
        targets: [],
        to: "galaxy",
      }),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.registry.invoke(ALIGN_COMMAND, { kind: "left", targets: "a" }),
    ).rejects.toThrow(/must be a list/);
    expect(h.batches).toEqual([]);
  });
});
