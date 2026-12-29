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

// While a press moves, resizes or turns the selection, its frame, its
// handles and its numbers go with it (editor ADR 1260; `UXI-GST-007`,
// GC-04), and when the press ends nothing goes back to where it was.
// Driven on a mounted canvas over the real engine (`canvas-dom.tsx`).

import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId } from "@paged-media/client";
import {
  resizeHandlesContribution,
  rotateHandleContribution,
  selectionChromeContribution,
} from "@paged-media/shell";
import { gestureFixture, GESTURE_TARGETS as T } from "@paged-media/test-kit";

import { usePagePosition } from "../../src/panels/geometry/page-position";
import { composedBox } from "../../src/panels/geometry/page-box";
import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

/** X, Y, W and H, as the control bar and the Transform panel read them. */
function Numbers() {
  const { box } = usePagePosition();
  return (
    <output data-numbers="">
      {box ? [box.left, box.top, box.right, box.bottom].join(" ") : ""}
    </output>
  );
}

const targets = async () =>
  (c = await mountCanvas(gestureFixture("targets"), {
    integration: Numbers,
    overlays: [
      selectionChromeContribution,
      resizeHandlesContribution,
      rotateHandleContribution,
    ],
  }));

const on = (at: readonly [number, number]) => ({
  page: 0,
  at: [at[0], at[1]] as [number, number],
});

const round = (n: number) => Math.round(n * 100) / 100 + 0;

const pointsOf = (outline: Element | null) =>
  (outline?.getAttribute("points") ?? "")
    .split(" ")
    .map((p) => p.split(",").map(Number).map(round));

/** The corners of the frame drawn around the one selected item. */
const outline = (m: MountedCanvas) =>
  pointsOf(m.root().querySelector("[data-selection-outline]"));

/** Where the handle `name` sits. */
const handle = (m: MountedCanvas, name: string) => {
  const t = m
    .root()
    .querySelector(`[data-selection-handle="${name}"]`)
    ?.getAttribute("transform");
  const [, x, y] = /translate\(([-\d.e]+), ([-\d.e]+)\)/.exec(t ?? "") ?? [];
  return [round(Number(x)), round(Number(y))];
};

const numbers = (m: MountedCanvas) =>
  (m.root().querySelector("[data-numbers]")?.textContent ?? "")
    .split(" ")
    .map(Number)
    .map(round);

/** The next frame has been drawn. */
const drawn = async (m: MountedCanvas) => {
  await m.settle();
  await act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  });
};

/** Where the engine has the item now (page 1's space is the canvas's). */
const inEngine = async (m: MountedCanvas, id: ElementId) => {
  const [g] = await m.client.elementGeometry([id]);
  const b = composedBox(g!.bounds, g!.itemTransform);
  return [b.left, b.top, b.right, b.bottom].map(round);
};

const boxOf = (points: number[][]) => [
  Math.min(...points.map((p) => p[0]!)),
  Math.min(...points.map((p) => p[1]!)),
  Math.max(...points.map((p) => p[0]!)),
  Math.max(...points.map((p) => p[1]!)),
];

/** Everything the frame showed while `run` ran. */
async function framesDuring(m: MountedCanvas, run: () => PromiseLike<unknown>) {
  const seen: string[] = [];
  const note = () => {
    const now = JSON.stringify(outline(m));
    if (seen.at(-1) !== now) seen.push(now);
  };
  const observer = new MutationObserver(note);
  observer.observe(m.root(), {
    attributes: true,
    childList: true,
    subtree: true,
  });
  await run();
  await drawn(m);
  note();
  observer.disconnect();
  return seen;
}

const selected = async (id: ElementId, at: readonly [number, number]) => {
  const m = await targets();
  await m.g.tool("paged.tool.select").click(on(at)).settle();
  expect(m.state.elementSelection).toEqual([id]);
  return m;
};

const [TOP, LEFT, BOTTOM, RIGHT] = T.frame.box;

describe("the selection's frame, handles and numbers go with a gesture", () => {
  test("a move: at every step the frame is where the object is", async () => {
    const m = await selected(T.frame.id, T.frame.at);
    const at = (dx: number, dy: number) =>
      on([T.frame.at[0] + dx, T.frame.at[1] + dy]);
    await m.g.down(at(0, 0)).settle();
    for (const [dx, dy] of [
      [20, 10],
      [55, 41],
    ] as const) {
      await m.g.move(at(dx, dy)).settle();
      await drawn(m);
      const there = await inEngine(m, T.frame.id);
      expect(there).not.toEqual([LEFT, TOP, RIGHT, BOTTOM].map(round));
      expect(boxOf(outline(m))).toEqual(there);
      expect(handle(m, "northWest")).toEqual([there[0], there[1]]);
      expect(numbers(m)).toEqual(there);
    }
    await m.g.up(at(55, 41)).settle();
  });

  test("a resize and a rotation too", async () => {
    for (const [grip, from, to] of [
      ["southEast", [RIGHT, BOTTOM], [RIGHT + 30, BOTTOM + 17]],
      ["rotate", [RIGHT + 12, BOTTOM + 12], [RIGHT - 20, BOTTOM + 40]],
    ] as const) {
      const m = await selected(T.frame.id, T.frame.at);
      const before = boxOf(outline(m));
      m.pressOn(`[data-handle="${grip}"]`);
      await m.g.drag({ from: on(from), to: on(to), release: false }).settle();
      await drawn(m);
      const there = await inEngine(m, T.frame.id);
      expect(there).not.toEqual(before);
      expect(boxOf(outline(m))).toEqual(there);
      expect(numbers(m)).toEqual(there);
      await m.g.up(on(to)).settle();
      m.dispose();
    }
  });

  test("letting go: nothing goes back for a moment", async () => {
    const m = await selected(T.frame.id, T.frame.at);
    const start = JSON.stringify(outline(m));
    const to = on([T.frame.at[0] + 40, T.frame.at[1] + 30]);
    await m.g.drag({ from: on(T.frame.at), to, release: false }).settle();
    await drawn(m);
    const last = JSON.stringify(outline(m));
    expect(last).not.toEqual(start);
    const seen = await framesDuring(m, () => m.g.up(to).settle());
    expect(seen).toEqual([last]);
    expect(boxOf(outline(m))).toEqual(await inEngine(m, T.frame.id));
    expect(numbers(m)).toEqual(await inEngine(m, T.frame.id));
  });

  test("Escape puts frame, handles and numbers back", async () => {
    const m = await selected(T.frame.id, T.frame.at);
    const start = outline(m);
    const box = numbers(m);
    await m.g
      .drag({
        from: on(T.frame.at),
        to: on([T.frame.at[0] + 40, T.frame.at[1] + 30]),
        release: false,
      })
      .settle();
    await drawn(m);
    expect(outline(m)).not.toEqual(start);
    await m.g.cancel().settle();
    await drawn(m);
    expect(outline(m)).toEqual(start);
    expect(numbers(m)).toEqual(box);
  });

  test("a group's numbers move with it", async () => {
    const m = await selected(T.group.id, T.group.at);
    const [left, top, right, bottom] = numbers(m) as [
      number,
      number,
      number,
      number,
    ];
    const to = on([T.group.at[0] + 24, T.group.at[1] + 36]);
    await m.g.drag({ from: on(T.group.at), to, release: false }).settle();
    await drawn(m);
    expect(numbers(m)).toEqual(
      [left + 24, top + 36, right + 24, bottom + 36].map(round),
    );
    await m.g.up(to).settle();
  });
});

describe("the readout beside the pointer", () => {
  const readout = (m: MountedCanvas) => {
    const el = m.root().querySelector<HTMLElement>("[data-pointer-readout]")!;
    return el.hidden ? null : (el.textContent ?? "").replace(/\s+/g, " ");
  };
  /** The number after `name` in the readout. */
  const read = (m: MountedCanvas, name: string) =>
    Number(new RegExp(`${name} (-?[\\d.]+)`).exec(readout(m) ?? "")?.[1]);

  test("X and Y while moving, W and H while resizing, nothing at rest", async () => {
    const m = await selected(T.frame.id, T.frame.at);
    expect(readout(m)).toBeNull();
    const to = on([T.frame.at[0] + 55, T.frame.at[1] + 41]);
    await m.g.drag({ from: on(T.frame.at), to, release: false }).settle();
    await drawn(m);
    const [x, y] = await inEngine(m, T.frame.id);
    expect(readout(m)).not.toContain("W");
    expect(read(m, "X")).toBeCloseTo(x!, 1);
    expect(read(m, "Y")).toBeCloseTo(y!, 1);
    await m.g.up(to).settle();
    expect(readout(m)).toBeNull();

    const [, , right, bottom] = await inEngine(m, T.frame.id);
    m.pressOn('[data-handle="southEast"]');
    await m.g
      .drag({
        from: on([right!, bottom!]),
        to: on([right! + 33, bottom! + 21]),
        release: false,
      })
      .settle();
    await drawn(m);
    const [l, t, r, b] = await inEngine(m, T.frame.id);
    expect(readout(m)).not.toContain("X");
    expect(read(m, "W")).toBeCloseTo(r! - l!, 1);
    expect(read(m, "H")).toBeCloseTo(b! - t!, 1);
    await m.g.cancel().settle();
    expect(readout(m)).toBeNull();
  });
});

describe("an Alt-drag", () => {
  test("the frame goes with the copy, and the copy is selected after", async () => {
    const m = await selected(T.frame.id, T.frame.at);
    const rest = await inEngine(m, T.frame.id);
    const to = on([T.frame.at[0] + 150, T.frame.at[1] + 20]);
    await m.g
      .drag({ from: on(T.frame.at), to, mods: ["alt"], release: false })
      .settle();
    await drawn(m);
    expect(await inEngine(m, T.frame.id)).toEqual(rest);
    const live = boxOf(outline(m));
    // About 150 right and 20 down: the move snaps.
    expect(Math.abs(live[0]! - rest[0]! - 150)).toBeLessThan(6);
    expect(Math.abs(live[1]! - rest[1]! - 20)).toBeLessThan(6);
    const seen = await framesDuring(m, () =>
      m.g.up(to, { mods: ["alt"] }).settle(),
    );
    // Never the original's frame again.
    expect(seen).toHaveLength(1);
    const [copy] = m.state.elementSelection;
    expect(m.state.elementSelection).toHaveLength(1);
    expect(copy).not.toEqual(T.frame.id);
    expect(await inEngine(m, copy!)).toEqual(live);
    // The next arrow key moves the copy, not the original.
    await m.g.key("ArrowRight").settle();
    expect(await inEngine(m, T.frame.id)).toEqual(rest);
  });

  test("a group's copy is a group, and several items' copies are all selected", async () => {
    const m = await selected(T.group.id, T.group.at);
    await m.g.click(on(T.frame.at), { mods: ["shift"] }).settle();
    const originals = [...m.state.elementSelection];
    expect(originals).toHaveLength(2);
    await m.g
      .drag({
        from: on(T.frame.at),
        to: on([T.frame.at[0] + 60, T.frame.at[1] + 60]),
        mods: ["alt"],
      })
      .settle();
    const copies = m.state.elementSelection;
    expect(copies.map((e) => e.kind)).toEqual(originals.map((e) => e.kind));
    for (const o of originals) expect(copies).not.toContainEqual(o);
  });
});
