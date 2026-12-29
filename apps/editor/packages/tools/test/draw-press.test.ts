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

// What the drawing tools share (editor ADR 1260): both points snap, a press
// on the pasteboard draws for the nearest page, Space carries the shape
// (DR-04), and its size is beside the pointer.

import { describe, expect, it } from "bun:test";

import type { SnapPointResult } from "@paged-media/plugin-api";

import { createEllipseHandler } from "../src/handlers/ellipse-tool";
import { createLineHandler } from "../src/handlers/line-tool";
import { createPolygonHandler } from "../src/handlers/polygon-tool";
import { createRectangleHandler } from "../src/handlers/rectangle-tool";
import { harness, lastPreview, leaves, onCanvas } from "./support";

type Query = { point: [number, number]; pageId: string };

/** An engine with one vertical guide: within 6 pt a point goes onto it. */
const guideAt =
  (x: number) =>
  ({ point }: Query): SnapPointResult => {
    const on = Math.abs(point[0] - x) <= 6;
    return {
      point: on ? [x, point[1]] : point,
      snapped: on,
      lines: on ? [{ axis: "vertical", position: x, pageId: "page-1" }] : [],
      tolerancePt: 6,
    } as unknown as SnapPointResult;
  };

const snapping = (answer: (q: Query) => SnapPointResult) => {
  const asked: Query[] = [];
  const h = harness({
    reply: (m) => {
      if (m.kind !== ("requestSnapPoint" as never)) return undefined;
      const { query } = (m as unknown as { payload: { query: Query } }).payload;
      asked.push(query);
      return { kind: "snapPoint", payload: { result: answer(query) } };
    },
  });
  return { ...h, asked };
};

/** The bounds or the points of the first thing made. */
const made = (fake: Parameters<typeof leaves>[0]) =>
  leaves(fake)[0]?.args as unknown as Record<string, unknown> | undefined;

describe("drawing snaps (UXI-SNP-001)", () => {
  it("both corners land on the guides, while drawing and in what is made", async () => {
    for (const [create, key, box] of [
      [createRectangleHandler, "bounds", [100, 200, 160, 300]],
      [createEllipseHandler, "bounds", [100, 200, 160, 300]],
    ] as const) {
      const { fake, g } = snapping((q) =>
        guideAt(q.point[0] < 250 ? 200 : 300)(q),
      );
      await g
        .tool(() => create({ frame: true }))
        .drag({ from: [203, 100], to: [297, 160], release: false })
        .settle();
      if (create === createRectangleHandler)
        expect(lastPreview(fake)).toEqual({ pageId: "page-1", rect: box });
      await g.up([296, 160]).settle();
      expect(made(fake)?.[key]).toEqual(box);
    }
  });

  it("a line's ends too", async () => {
    const { fake, g } = snapping(guideAt(200));
    await g
      .tool(() => createLineHandler())
      .drag({ from: [100, 100], to: [203, 140] })
      .settle();
    expect(made(fake)).toMatchObject({ start: [100, 100], end: [200, 140] });
  });

  it("not while the bypass is held, nor a square held by Shift", async () => {
    const { fake, g } = snapping(guideAt(200));
    await g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [100, 100], to: [203, 140], mods: ["ctrl", "cmd"] })
      .settle();
    expect(made(fake)?.bounds).toEqual([100, 100, 140, 203]);
    const square = snapping(guideAt(200));
    await square.g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [100, 100], to: [203, 140], mods: ["shift"] })
      .settle();
    expect(made(square.fake)?.bounds).toEqual([100, 100, 203, 203]);
  });

  it("the shape follows the pointer without waiting for the engine", async () => {
    // An engine that never answers: the drag still draws and commits.
    const { fake, g } = harness();
    await g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [72, 72], to: [216, 144], release: false });
    expect(lastPreview(fake)).toEqual({
      pageId: "page-1",
      rect: [72, 72, 144, 216],
    });
  });
});

describe("a press on the pasteboard", () => {
  it("draws for the nearest page, and may end on it", async () => {
    for (const create of [
      createRectangleHandler,
      createEllipseHandler,
      createPolygonHandler,
    ]) {
      const { fake, g } = harness();
      await g
        .tool(() => onCanvas(create({ frame: true })))
        .drag({ from: [640, 100], to: [600, 200] })
        .settle();
      expect(fake.mutations()).toHaveLength(1);
      expect(made(fake)?.pageId).toBe("page-1");
    }
    const { fake, g } = harness();
    await g
      .tool(() => onCanvas(createLineHandler()))
      .drag({ from: [-20, 100], to: [50, 200] })
      .settle();
    expect(made(fake)).toMatchObject({ start: [-20, 100], end: [50, 200] });
  });
});

describe("Space while drawing (DR-04)", () => {
  it("carries the shape, its size kept; let go, the drag sizes it again", async () => {
    const { fake, g } = harness();
    await g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [100, 100], to: [200, 150], release: false })
      .key(" ")
      .move([230, 190])
      .settle();
    expect(lastPreview(fake)).toEqual({
      pageId: "page-1",
      rect: [140, 130, 190, 230],
    });
    globalThis.dispatchEvent(
      Object.assign(new Event("keyup"), { key: " " }) as Event,
    );
    await g.move([300, 200]).settle();
    expect(lastPreview(fake)).toEqual({
      pageId: "page-1",
      rect: [140, 130, 200, 300],
    });
    await g.up([300, 200]).settle();
    expect(made(fake)?.bounds).toEqual([140, 130, 200, 300]);
  });

  it("let go of the pointer while it is held: made where it was carried to", async () => {
    const { fake, g } = harness();
    await g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [100, 100], to: [200, 150], release: false })
      .key(" ")
      .move([230, 190])
      .up([230, 190])
      .settle();
    expect(made(fake)?.bounds).toEqual([140, 130, 190, 230]);
  });
});

describe("the size beside the pointer", () => {
  const readout = (fake: Parameters<typeof leaves>[0]) =>
    fake
      .ofChannel("overlay")
      .filter((e) => /OverlayLayer/.test(e.method))
      .at(-1) as { method: string; args?: unknown[] } | undefined;

  it("width and height while drawing, gone after", async () => {
    const { fake, g } = harness();
    await g
      .tool(() => createRectangleHandler({ frame: true }))
      .drag({ from: [72, 72], to: [216, 144], release: false })
      .settle();
    expect(JSON.stringify(readout(fake))).toContain("W 144 pt  H 72 pt");
    await g.up([216, 144]).settle();
    expect(readout(fake)?.method).toBe("removeOverlayLayer");
  });
});
