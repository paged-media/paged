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

// Reflect, the rotate and scale steps and Transform again: one
// `transformItems` over the whole selection (engine ADR 1528), copy
// ordering, a page-space axis point, the session's last transform.

import { describe, expect, test } from "bun:test";

import {
  createCommandRegistry,
  createEditorScope,
  TRANSFORM_MEMORY,
  routeAddress,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  buildReflectCommands,
  PAGED_TRANSFORM_AGAIN,
  PAGED_TRANSFORM_REFLECT_HORIZONTAL,
  PAGED_TRANSFORM_REFLECT_OPTIONS,
  PAGED_TRANSFORM_REFLECT_VERTICAL,
  PAGED_TRANSFORM_ROTATE_90_CCW,
  PAGED_TRANSFORM_ROTATE_90_CW,
  PAGED_TRANSFORM_ROTATE_STEP_CCW,
  PAGED_TRANSFORM_ROTATE_STEP_CW,
  PAGED_TRANSFORM_SCALE_DOWN,
  PAGED_TRANSFORM_SCALE_UP,
  rotationRecord,
  reflectPayloadOf,
  REFLECT_MENU_ITEMS,
  transformRecordOps,
} from "../../../src/commands/reflect-commands";

const near = (got: readonly number[], want: readonly number[]) => {
  expect(got).toHaveLength(want.length);
  got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 6));
};

/** The arguments of a `core.transformItems`. */
const sent = (op: unknown) => {
  const { command, args } = op as {
    command: string;
    args: { items: string[]; change: { matrix: number[] }; about: unknown };
  };
  expect(command).toBe("core.transformItems");
  return args;
};
const matrixOf = (op: unknown) => sent(op).change.matrix;

describe("transformRecordOps: what a reflect sends [editor-shell.transform-reflect]", () => {
  const reflect = (angleDeg: number, copy = false) =>
    ({ kind: "reflect", angleDeg, copy }) as const;

  test("one mirror over all the items, about the centre of their box", () => {
    covers("command:paged.transform.reflectHorizontal");
    covers("command:paged.transform.reflectVertical");
    const items = ["rectangle:a", "group:b"];
    const [across, ...rest] = transformRecordOps(items, reflect(90));
    expect(rest).toEqual([]);
    expect(sent(across)).toMatchObject({ items, about: "CenterAnchor" });
    near(matrixOf(across), [-1, 0, 0, 1, 0, 0]);
    near(
      matrixOf(transformRecordOps(items, reflect(0))[0]),
      [1, 0, 0, -1, 0, 0],
    );
  });

  test("a copy puts ONE duplicateElements first and reflects the sources", () => {
    covers("command:paged.transform.reflectHorizontal");
    const items = ["rectangle:a", "oval:b"];
    const ops = transformRecordOps(items, reflect(90, true));
    expect(ops).toHaveLength(2);
    expect(ops[0]).toEqual({
      op: "invoke",
      command: "core.duplicateElements",
      args: { elementIds: items, offset: [0, 0] },
    });
    expect(sent(ops[1]).items).toEqual(items);
  });

  test("a linear record is its matrix; nothing selected, nothing sent", () => {
    covers("command:paged.transform.again");
    const [op] = transformRecordOps(["rectangle:a"], {
      kind: "linear",
      linear: [-1, 0, 0, -1],
      copy: false,
    });
    near(matrixOf(op), [-1, 0, 0, -1, 0, 0]);
    expect(transformRecordOps([], reflect(90))).toEqual([]);
  });
});

describe("the payload", () => {
  test("is sanitised: finite numbers, a pair, string targets", () => {
    covers("command:paged.transform.reflectHorizontal");
    expect(reflectPayloadOf(undefined)).toEqual({ copy: false });
    expect(
      reflectPayloadOf({
        angleDeg: 45,
        copy: true,
        pivot: [1, 2],
        targets: ["a:1"],
      }),
    ).toEqual({ angleDeg: 45, copy: true, pivot: [1, 2], targets: ["a:1"] });
    expect(
      reflectPayloadOf({
        angleDeg: NaN,
        copy: "yes",
        pivot: [1],
        targets: [1],
      }),
    ).toEqual({ copy: false });
  });
});

describe("the commands through the registry [editor-shell.transform-reflect]", () => {
  function harness(opts: { refuse?: boolean } = {}) {
    const batches: Array<{ ops: unknown[]; label?: string }> = [];
    const opened: Array<readonly string[]> = [];
    let selection: string[] = ["rectangle:a"];
    const client = {
      async elementGeometry(ids: { kind: string; id: unknown }[]) {
        // The first sits on the pasteboard, the others on a recto.
        return ids.map((id, i) => ({
          id,
          bounds: [0, 0, 10, 10],
          pageOrigin: i === 0 ? null : [400, 20],
        }));
      },
    };
    const scope = createEditorScope();
    const memory = scope.get(TRANSFORM_MEMORY);
    const registry = createCommandRegistry(() => ({ client, scope }));
    for (const c of buildReflectCommands({
      objects: {
        async batch(ops, o) {
          batches.push({ ops: [...ops], label: o?.label });
          return opts.refuse
            ? { applied: false, undoSteps: 0, reason: "refused" }
            : { applied: true, undoSteps: 1 };
        },
      },
      selectionOf: () => selection,
      elementIdOf: (address) => {
        const [kind, id] = address.split(":");
        return { kind, id } as never;
      },
      openOptions: (_p, addresses) => opened.push(addresses),
    }))
      registry.register(c);
    return {
      registry,
      memory,
      batches,
      opened,
      select(...next: string[]) {
        selection = next;
      },
    };
  }

  test("Reflect horizontally is ONE batch, one undo step, and is remembered", async () => {
    covers("command:paged.transform.reflectHorizontal");
    const h = harness();
    const r = await h.registry.invoke(PAGED_TRANSFORM_REFLECT_HORIZONTAL);
    expect(r).toEqual({ applied: true, undoSteps: 1 });
    expect(h.batches).toHaveLength(1);
    expect(h.batches[0]!.label).toBe("reflect");
    near(matrixOf(h.batches[0]!.ops[0]), [-1, 0, 0, 1, 0, 0]);
    expect(h.memory.last()).toEqual({
      kind: "reflect",
      angleDeg: 90,
      copy: false,
    });
  });

  test("Reflect vertically mirrors top and bottom; a payload overrides the axis", async () => {
    covers("command:paged.transform.reflectVertical");
    const h = harness();
    await h.registry.invoke(PAGED_TRANSFORM_REFLECT_VERTICAL);
    near(matrixOf(h.batches[0]!.ops[0]), [1, 0, 0, -1, 0, 0]);
    await h.registry.invoke(PAGED_TRANSFORM_REFLECT_VERTICAL, {
      angleDeg: 90,
      copy: true,
    });
    expect(h.batches[1]!.ops[0]).toMatchObject({
      command: "core.duplicateElements",
    });
    expect(h.memory.last()).toMatchObject({ angleDeg: 90, copy: true });
  });

  test("an engine refusal is not remembered; an empty selection writes nothing", async () => {
    covers("command:paged.transform.reflectHorizontal");
    const refused = harness({ refuse: true });
    expect(
      await refused.registry.invoke(PAGED_TRANSFORM_REFLECT_HORIZONTAL),
    ).toMatchObject({ applied: false });
    expect(refused.memory.last()).toBeNull();
    const h = harness();
    h.select();
    expect(await h.registry.invoke(PAGED_TRANSFORM_REFLECT_HORIZONTAL)).toEqual(
      { applied: false, undoSteps: 0 },
    );
    expect(h.batches).toEqual([]);
  });

  test("a PAGE-space axis point is taken to the spread by its page's origin", async () => {
    covers("command:paged.transform.reflectHorizontal");
    const h = harness();
    const about = async (...items: string[]) => {
      h.select(...items);
      await h.registry.invoke(PAGED_TRANSFORM_REFLECT_HORIZONTAL, {
        pivot: [100, 5],
      });
      return sent(h.batches.at(-1)!.ops[0]).about;
    };
    expect(await about("rectangle:a", "oval:b")).toEqual([500, 25]);
    expect(await about("rectangle:a")).toEqual([100, 5]);
  });

  test("Transform again repeats the last reflect on the NEW selection", async () => {
    covers("command:paged.transform.again");
    const h = harness();
    await h.registry.invoke(PAGED_TRANSFORM_REFLECT_HORIZONTAL);
    h.select("oval:b");
    const r = await h.registry.invoke(PAGED_TRANSFORM_AGAIN);
    expect(r).toEqual({ applied: true, undoSteps: 1 });
    expect(sent(h.batches[1]!.ops[0])).toEqual({
      ...sent(h.batches[0]!.ops[0]),
      items: ["oval:b"],
    });
  });

  test("Transform again repeats a Rotate / Scale / Shear tool's linear part", async () => {
    covers("command:paged.transform.again");
    const h = harness();
    h.memory.remember({ kind: "linear", linear: [2, 0, 0, 2], copy: false });
    await h.registry.invoke(PAGED_TRANSFORM_AGAIN);
    near(matrixOf(h.batches[0]!.ops[0]), [2, 0, 0, 2, 0, 0]);
    expect(h.batches[0]!.label).toBe("transform again");
  });

  test("Transform again with nothing remembered is a no-op", async () => {
    covers("command:paged.transform.again");
    const h = harness();
    expect(await h.registry.invoke(PAGED_TRANSFORM_AGAIN)).toEqual({
      applied: false,
      undoSteps: 0,
    });
    expect(h.batches).toEqual([]);
  });

  test("Reflect… opens the dialog over the selection", async () => {
    covers("command:paged.transform.reflectOptions");
    const h = harness();
    await h.registry.invoke(PAGED_TRANSFORM_REFLECT_OPTIONS);
    expect(h.opened).toEqual([["rectangle:a"]]);
    h.select();
    await h.registry.invoke(PAGED_TRANSFORM_REFLECT_OPTIONS);
    expect(h.opened).toHaveLength(1);
  });

  test("the four commands sit in Object > Transform [editor-shell.transform-reflect]", () => {
    covers("menu:Object/Transform/Reflect horizontally");
    covers("menu:Object/Transform/Reflect vertically");
    covers("menu:Object/Transform/Reflect…");
    covers("menu:Object/Transform/Transform again");
    expect(REFLECT_MENU_ITEMS.map((m) => [routeAddress(m), m.command])).toEqual(
      [
        [
          "Object/Transform/Reflect horizontally",
          PAGED_TRANSFORM_REFLECT_HORIZONTAL,
        ],
        [
          "Object/Transform/Reflect vertically",
          PAGED_TRANSFORM_REFLECT_VERTICAL,
        ],
        ["Object/Transform/Reflect…", PAGED_TRANSFORM_REFLECT_OPTIONS],
        ["Object/Transform/Transform again", PAGED_TRANSFORM_AGAIN],
        ["Object/Transform/Rotate 90° clockwise", PAGED_TRANSFORM_ROTATE_90_CW],
        [
          "Object/Transform/Rotate 90° counterclockwise",
          PAGED_TRANSFORM_ROTATE_90_CCW,
        ],
        [
          "Object/Transform/Rotate 15° clockwise",
          PAGED_TRANSFORM_ROTATE_STEP_CW,
        ],
        [
          "Object/Transform/Rotate 15° counterclockwise",
          PAGED_TRANSFORM_ROTATE_STEP_CCW,
        ],
        ["Object/Transform/Scale up 10%", PAGED_TRANSFORM_SCALE_UP],
        ["Object/Transform/Scale down 10%", PAGED_TRANSFORM_SCALE_DOWN],
      ],
    );
  });

  // Editor ADR "An accessible object tree" (UXI-A11Y-006): the keyboard's
  // turn and size, about the selection's centre, one batch each.
  test("Rotate 90° clockwise turns about the selection's centre, one batch named rotate, remembered", async () => {
    covers("command:paged.transform.rotate90Clockwise");
    const h = harness();
    const r = await h.registry.invoke(PAGED_TRANSFORM_ROTATE_90_CW);
    expect(r).toEqual({ applied: true, undoSteps: 1 });
    expect(h.batches).toHaveLength(1);
    expect(h.batches[0]!.label).toBe("rotate");
    // +x turns toward +y (clockwise on screen).
    near(matrixOf(h.batches[0]!.ops[0]), [0, 1, -1, 0, 0, 0]);
    expect(sent(h.batches[0]!.ops[0]).about).toBe("CenterAnchor");
    expect(h.memory.last()).toEqual(rotationRecord(90));
  });

  test("the rotate steps and quarter turns undo each other; the scale steps scale about the centre", async () => {
    covers("command:paged.transform.rotate90Counterclockwise");
    covers("command:paged.transform.rotateStepClockwise");
    covers("command:paged.transform.rotateStepCounterclockwise");
    covers("command:paged.transform.scaleUp");
    covers("command:paged.transform.scaleDown");
    const h = harness();
    await h.registry.invoke(PAGED_TRANSFORM_ROTATE_90_CCW);
    near(matrixOf(h.batches[0]!.ops[0]), [0, -1, 1, 0, 0, 0]);
    await h.registry.invoke(PAGED_TRANSFORM_ROTATE_STEP_CW);
    await h.registry.invoke(PAGED_TRANSFORM_ROTATE_STEP_CCW);
    const cw = matrixOf(h.batches[1]!.ops[0]);
    const ccw = matrixOf(h.batches[2]!.ops[0]);
    near(cw.slice(0, 4), [
      Math.cos(Math.PI / 12),
      Math.sin(Math.PI / 12),
      -Math.sin(Math.PI / 12),
      Math.cos(Math.PI / 12),
    ]);
    near(ccw.slice(0, 4), [cw[0]!, -cw[1]!, -cw[2]!, cw[3]!]);
    await h.registry.invoke(PAGED_TRANSFORM_SCALE_UP);
    near(matrixOf(h.batches[3]!.ops[0]), [1.1, 0, 0, 1.1, 0, 0]);
    expect(h.batches[3]!.label).toBe("scale");
    await h.registry.invoke(PAGED_TRANSFORM_SCALE_DOWN);
    near(matrixOf(h.batches[4]!.ops[0]), [0.9, 0, 0, 0.9, 0, 0]);
    // Nothing selected: nothing written.
    h.select();
    await h.registry.invoke(PAGED_TRANSFORM_SCALE_UP);
    expect(h.batches).toHaveLength(5);
  });
});
