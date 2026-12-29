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

// What a press on the canvas takes and does (editor ADR 1260): lines and
// objects on the pasteboard, handles, locked objects, drawing off the page,
// a second pointer, a modifier without a move, the wheel and the viewport's
// edge. Driven on a mounted canvas over the real engine (`canvas-dom.tsx`).

import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/client";
import {
  hoverPreselectContribution,
  resizeHandlesContribution,
  rotateHandleContribution,
  snapBypassHeld,
} from "@paged-media/shell";
import { gestureFixture, GESTURE_TARGETS as T } from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";

import { edgePull } from "../../src/ui/viewport-canvas/pointer-sample";
import { wheelZoom } from "../../src/ui/viewport-canvas/wheel";
import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

const targets = async () => {
  c = await mountCanvas(gestureFixture("targets"), {
    overlays: [
      hoverPreselectContribution,
      resizeHandlesContribution,
      rotateHandleContribution,
    ],
  });
  // happy-dom lays nothing out, so nothing fitted the view: set it.
  await c.g.zoom(1).settle();
  return c;
};

const on = (at: readonly [number, number]) => ({
  page: 0,
  at: [at[0], at[1]] as [number, number],
});

const make = async (m: MountedCanvas, mutation: Mutation) => {
  let id: ElementId | null = null;
  await act(async () => {
    const reply = await m.client.mutate(mutation);
    if (reply.kind === "mutationApplied") id = reply.payload.createdId ?? null;
  });
  await m.settle();
  return id!;
};

const selected = (m: MountedCanvas) => m.state.elementSelection;
const readout = (m: MountedCanvas) => {
  const el = m.root().querySelector<HTMLElement>("[data-pointer-readout]")!;
  return el.hidden ? null : el.textContent;
};
const preview = (m: MountedCanvas) =>
  m.state.paged.overlaySignals.toolPreview as { rect?: number[] } | null;

/** A pointer event at a client point. */
const send = (
  m: MountedCanvas,
  type: string,
  [clientX, clientY]: readonly [number, number],
  init: PointerEventInit = {},
) =>
  m.host().dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      pointerId: 1,
      pointerType: "mouse",
      clientX,
      clientY,
      button: type === "pointermove" ? -1 : 0,
      buttons: type === "pointerup" ? 0 : 1,
      ...init,
    }),
  );
const pointer = (...event: Parameters<typeof send>) =>
  act(async () => {
    send(...event);
  });

describe("a thin line", () => {
  /** Where it lies on the page (a move is in its transform). */
  const topOf = async (m: MountedCanvas, id: ElementId) => {
    const [g] = await m.client.elementGeometry([id]);
    return g!.bounds[0] + (g!.itemTransform?.[5] ?? 0);
  };
  const line = async (m: MountedCanvas) =>
    make(m, {
      op: "insertLine",
      args: { pageId: T.pageId, start: [300, 300], end: [500, 300] },
    });

  test("is taken a few pixels beside it, and moved from there", async () => {
    const m = await targets();
    const id = await line(m);
    await m.g
      .tool("paged.tool.select")
      .click(on([400, 303]))
      .settle();
    expect(selected(m)).toEqual([id]);
    await m.g.click(on([400, 306])).settle();
    expect(selected(m)).toEqual([]);
    // Off the selection, and on it.
    for (const beside of [3, 0]) {
      const top = await topOf(m, id);
      await m.g
        .drag({ from: on([400, top + beside]), to: on([400, top + 31]) })
        .settle();
      const moved = (await topOf(m, id)) - top;
      expect(Math.abs(moved - 31 + beside)).toBeLessThan(7);
      expect(selected(m)).toEqual([id]);
    }
  });

  test("has a handle on each end, and an end goes where it is dragged", async () => {
    const m = await targets();
    const id = await line(m);
    await m.g
      .tool("paged.tool.select")
      .click(on([400, 300]))
      .settle();
    const names = [...m.root().querySelectorAll("[data-selection-handle]")].map(
      (h) => h.getAttribute("data-selection-handle"),
    );
    expect(names).toEqual(["northWest", "southEast"]);
    m.pressOn('[data-handle="southEast"]');
    await m.g.drag({ from: on([500, 300]), to: on([530, 260]) }).settle();
    const { anchors, itemTransform } = (await m.client.pathAnchors(id))!;
    const [a, b, c, d, e, f] = itemTransform ?? [1, 0, 0, 1, 0, 0];
    const ends = anchors.map(({ anchor: [x, y] }) => [
      a * x + c * y + e,
      b * x + d * y + f,
    ]);
    // The end that was held stays; the other snaps within a few points.
    expect(ends[0]![0]).toBeCloseTo(300, 3);
    expect(ends[0]![1]).toBeCloseTo(300, 3);
    expect(Math.abs(ends[1]![0]! - 530)).toBeLessThan(7);
    expect(Math.abs(ends[1]![1]! - 260)).toBeLessThan(7);
  });
});

describe("the pasteboard", () => {
  /** A frame of page 1 that lies to the right of it. */
  const beside = (m: MountedCanvas) =>
    make(m, {
      op: "insertFrame",
      args: { pageId: T.pageId, bounds: [300, 640, 360, 700] },
    });

  test("an object on it is selected by a click and moved by a drag; an empty spot deselects", async () => {
    const m = await targets();
    const id = await beside(m);
    await m.g
      .tool("paged.tool.select")
      .click(on([670, 330]))
      .settle();
    expect(selected(m)).toEqual([id]);
    await m.g.click(on([760, 330])).settle();
    expect(selected(m)).toEqual([]);
    // Taken and moved in one press.
    await m.g.drag({ from: on([670, 330]), to: on([700, 460]) }).settle();
    expect(selected(m)).toEqual([id]);
    await m.g.click(on([760, 330])).settle();
    await m.g.click(on([700, 460])).settle();
    expect(selected(m)).toEqual([id]);
  });

  test("the pointer outlines it", async () => {
    const m = await targets();
    const id = await beside(m);
    await m.g
      .tool("paged.tool.select")
      .move(on([670, 330]))
      .settle();
    expect(
      m
        .root()
        .querySelector("[data-hover-preselect]")
        ?.getAttribute("data-hover-preselect"),
    ).toBe(`${id.kind}:${id.id as string}`);
    await m.g.move(on([760, 330])).settle();
    expect(m.root().querySelector("[data-hover-preselect]")).toBeNull();
  });

  test("a marquee still starts on it", async () => {
    const m = await targets();
    const [top, , bottom] = T.frame.box;
    await m.g
      .tool("paged.tool.select")
      .drag({ from: on([-20, top - 10]), to: on([240, bottom + 10]) })
      .settle();
    expect(selected(m)).toEqual([T.frame.id]);
  });

  test("a rectangle drawn on it is made there, and selected", async () => {
    const m = await targets();
    await m.g
      .tool("paged.tool.rectangle")
      .drag({ from: on([640, 300]), to: on([700, 360]) })
      .settle();
    expect(selected(m)).toHaveLength(1);
    const [g] = await m.client.elementGeometry([selected(m)[0]!]);
    expect(g!.bounds[3] - g!.bounds[1]).toBeCloseTo(60, 0);
    await m.g
      .tool("paged.tool.select")
      .click(on([760, 500]))
      .settle();
    expect(selected(m)).toEqual([]);
    await m.g.click(on([670, 330])).settle();
    expect(selected(m)).toHaveLength(1);
  });
});

describe("a handle", () => {
  test("clicked, keeps the selection", async () => {
    const m = await targets();
    const [top, left] = T.frame.box;
    await m.g.tool("paged.tool.select").click(on(T.frame.at)).settle();
    for (const [grip, at] of [
      ["northWest", [left - 4, top - 4]],
      ["rotate", [left - 14, top - 14]],
    ] as const) {
      m.pressOn(`[data-handle="${grip}"]`);
      await m.g.click(on(at)).settle();
      expect(selected(m)).toEqual([T.frame.id]);
    }
  });
});

describe("something locked", () => {
  test("dragged while selected, says so and stays", async () => {
    const m = await targets();
    const before = await m.dump();
    await m.g.tool("paged.tool.select").click(on(T.locked.at)).settle();
    expect(selected(m)).toEqual([T.locked.id]);
    const to = on([T.locked.at[0] + 40, T.locked.at[1] + 20]);
    await m.g.down(on(T.locked.at)).settle();
    // Not for a click.
    expect(readout(m)).toBeNull();
    await m.g.move(to).settle();
    expect(readout(m)).toBe("Locked");
    await m.g.up(to).settle();
    expect(readout(m)).toBeNull();
    expect(selected(m)).toEqual([T.locked.id]);
    expect(dumpDiff(before, await m.dump())).toEqual([]);
  });

  test("a quick drag, moving before the engine has refused it, says only that", async () => {
    const m = await targets();
    await m.g.tool("paged.tool.select").click(on(T.locked.at)).settle();
    const box = m.host().getBoundingClientRect();
    const cam = m.client.camera.read();
    const at = (dx: number): [number, number] => [
      box.left + T.locked.at[0] * cam.scale + cam.tx + dx,
      box.top + T.locked.at[1] * cam.scale + cam.ty,
    ];
    // The hand does not wait for the engine: moves come between its answers.
    let before: string | null = null;
    await act(async () => {
      send(m, "pointerdown", at(0));
      for (let i = 1; i <= 200; i++) {
        send(m, "pointermove", at(20 + (i % 10)));
        await Promise.resolve();
        before ??= readout(m);
      }
    });
    expect(before, "a readout stood before the answer").not.toBeNull();
    await m.settle();
    await pointer(m, "pointermove", at(40));
    expect(readout(m)).toBe("Locked");
    await pointer(m, "pointerup", at(40));
    expect(readout(m)).toBeNull();
  });

  test("dragged from while not selected, begins a marquee", async () => {
    const m = await targets();
    await m.g
      .tool("paged.tool.select")
      .drag({
        from: on(T.locked.at),
        to: on([T.frame.at[0] - 90, T.frame.at[1] - 60]),
      })
      .settle();
    // Right to left it takes what it touches: the frame, too.
    expect(selected(m)).toContainEqual(T.frame.id);
  });
});

describe("the press", () => {
  // The engine holds the click's gesture until its answer is here; the hand
  // does not wait for that. `turns` is the pause between the two presses, one
  // at least: every pointer event is a task of its own.
  describe.each([1, 2, 4, 8, 16])("a drag %i turns after a click", (turns) => {
    const clickThenDrag = (
      m: MountedCanvas,
      from: readonly [number, number],
      by: number,
    ) =>
      act(async () => {
        send(m, "pointerdown", from);
        send(m, "pointerup", from);
        for (let i = 0; i < turns; i++) await Promise.resolve();
        send(m, "pointerdown", from);
        for (let i = 1; i <= 6; i++)
          send(m, "pointermove", [from[0] + (by * i) / 6, from[1]]);
        send(m, "pointerup", [from[0] + by, from[1]]);
      });
    const frame = async (m: MountedCanvas) => {
      const [g] = await m.client.elementGeometry([T.frame.id as ElementId]);
      const [, left, , right] = g!.bounds;
      return { left: left + (g!.itemTransform?.[4] ?? 0), w: right - left };
    };

    test("moves the object", async () => {
      const m = await targets();
      await m.g.tool("paged.tool.select").settle();
      const box = m.host().getBoundingClientRect();
      const cam = m.client.camera.read();
      const before = await frame(m);
      await clickThenDrag(
        m,
        [
          box.left + T.frame.at[0] * cam.scale + cam.tx,
          box.top + T.frame.at[1] * cam.scale + cam.ty,
        ],
        30,
      );
      await m.settle();
      const after = await frame(m);
      expect(after.left - before.left).toBeGreaterThan(5);
      expect(selected(m)).toEqual([T.frame.id]);
    });
  });

  test("Escape takes back the Type tool's frame, and nothing is made", async () => {
    const m = await targets();
    const before = await m.dump();
    await m.g
      .tool("paged.tool.type")
      .drag({ from: on([300, 300]), to: on([420, 380]), release: false })
      .settle();
    expect(preview(m)).not.toBeNull();
    await m.g.cancel().settle();
    expect(preview(m)).toBeNull();
    await m.g
      .move(on([440, 390]))
      .up(on([440, 390]))
      .settle();
    expect(preview(m)).toBeNull();
    expect(dumpDiff(before, await m.dump())).toEqual([]);
  });

  test("leaving the window takes it back too", async () => {
    const m = await targets();
    const before = await m.dump();
    await m.g
      .tool("paged.tool.type")
      .drag({ from: on([300, 300]), to: on([420, 380]), release: false })
      .settle();
    await act(async () => {
      window.dispatchEvent(new Event("blur"));
    });
    await m.settle();
    expect(preview(m)).toBeNull();
    expect(dumpDiff(before, await m.dump())).toEqual([]);
  });

  test("another pointer neither moves nor ends it", async () => {
    const m = await targets();
    await m.g.tool("paged.tool.select").click(on(T.frame.at)).settle();
    const [top, left] = await m.bounds(T.frame.id);
    const to = on([T.frame.at[0] + 40, T.frame.at[1] + 30]);
    await m.g
      .drag({ from: on(T.frame.at), to, release: false, steps: 2 })
      .settle();
    for (const type of ["pointerdown", "pointermove", "pointerup"])
      await pointer(m, type, [500, 500], { pointerId: 99, pointerType: "pen" });
    await m.settle();
    await m.g.up(to).settle();
    expect((await m.bounds(T.frame.id)).slice(0, 2)).toEqual([
      top + 30,
      left + 40,
    ]);
    expect(selected(m)).toEqual([T.frame.id]);
  });

  test("Shift takes effect when it is pressed, not at the next move", async () => {
    const m = await targets();
    await m.g
      .tool("paged.tool.rectangle")
      .drag({
        from: on([300, 300]),
        to: on([380, 340]),
        mods: ["cmd", "ctrl"],
        release: false,
      })
      .settle();
    expect(preview(m)?.rect).toEqual([300, 300, 340, 380]);
    const press = (type: string, shiftKey: boolean) =>
      act(async () => {
        window.dispatchEvent(
          new KeyboardEvent(type, { key: "Shift", shiftKey }),
        );
      });
    await press("keydown", true);
    expect(preview(m)?.rect).toEqual([300, 300, 380, 380]);
    await press("keyup", false);
    expect(preview(m)?.rect?.slice(0, 2)).toEqual([300, 300]);
    expect(preview(m)?.rect?.[2]).toBeLessThan(350);
    await m.g.cancel().settle();
  });
});

describe("the wheel", () => {
  test("over the canvas is never the browser's", async () => {
    const m = await targets();
    for (const ctrlKey of [true, false]) {
      const wheel = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaY: 4,
        ctrlKey,
      });
      await act(async () => {
        m.host().dispatchEvent(wheel);
      });
      expect(wheel.defaultPrevented).toBe(true);
    }
  });

  test("one notch zooms by one step; a pinch goes with the fingers", () => {
    expect(wheelZoom(-100)).toBeCloseTo(1.25);
    expect(wheelZoom(120)).toBeCloseTo(1 / 1.25);
    // Ten small deltas zoom as far as their sum.
    expect(wheelZoom(-4) ** 10).toBeCloseTo(Math.exp(0.2));
  });
});

describe("a drag at the edge of the viewport", () => {
  test("pulls the harder the further out it is, and not in the middle", () => {
    const box = { left: 100, top: 50, right: 900, bottom: 650 };
    expect(edgePull(box, 500, 300)).toBeNull();
    expect(edgePull(box, 121, 300)).toBeNull();
    const [near] = edgePull(box, 110, 300)!;
    const [at] = edgePull(box, 100, 300)!;
    const [beyond] = edgePull(box, 60, 300)!;
    expect(near).toBeLessThan(0);
    expect(at).toBeLessThan(near);
    expect(beyond).toBeLessThan(at);
    expect(edgePull(box, 500, 648)![1]).toBeGreaterThan(0);
  });

  test("scrolls the view, and the object goes along", async () => {
    const m = await targets();
    await m.g.tool("paged.tool.select").settle();
    m.host().getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 400,
        bottom: 400,
        width: 400,
        height: 400,
      }) as DOMRect;
    // (Its first size fits the document; the test's view comes after.)
    await m.g.click(on(T.empty.at)).settle();
    await act(async () => {
      m.state.setCamera({ scale: 1, tx: 0, ty: 0, rotation: 0 });
    });
    await m.g.click(on(T.frame.at)).settle();
    const [x, y] = T.frame.at;
    const placed = async () => {
      const [g] = await m.client.elementGeometry([T.frame.id]);
      return g!.bounds[1] + (g!.itemTransform?.[4] ?? 0);
    };
    const left = await placed();
    // Cmd or Ctrl, the platform's own: nothing snaps.
    const free = snapBypassHeld({ ctrl: true })
      ? { ctrlKey: true }
      : { metaKey: true };
    // The frames by hand: `act` waits until nothing is left to render, and
    // a view that scrolls renders at every frame.
    const asked: FrameRequestCallback[] = [];
    const real = {
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
    };
    Object.assign(globalThis, {
      requestAnimationFrame: (run: FrameRequestCallback) => asked.push(run),
      cancelAnimationFrame: () => {},
    });
    const frames = async (n: number) => {
      const from = performance.now();
      for (let i = 1; i <= n; i++)
        await act(async () => {
          for (const run of asked.splice(0)) run(from + i * 16);
        });
    };
    try {
      await pointer(m, "pointerdown", [x, y]);
      await pointer(m, "pointermove", [x + 100, y], free);
      // In the middle nothing scrolls.
      await frames(3);
      expect(m.state.camera.tx).toBe(0);
      await pointer(m, "pointermove", [396, y], free);
      await frames(6);
      expect(m.state.camera.tx).toBeLessThan(-20);
      // Back from the edge the view stands still.
      await pointer(m, "pointermove", [300, y], free);
      await frames(3);
    } finally {
      Object.assign(globalThis, real);
    }
    const { tx } = m.state.camera;
    await pointer(m, "pointerup", [300, y], free);
    await m.settle();
    // As far as the pointer went over the page.
    expect((await placed()) - left).toBeCloseTo(300 - x - tx, 0);
  });
});
