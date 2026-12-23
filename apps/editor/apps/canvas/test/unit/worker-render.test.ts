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

// The worker's CPU render schedule (editor ADR "Performance budgets";
// UXI-PRF-001, PRF-004, PRF-005): one tile per draw, the page nearest the
// viewport's centre first, the neighbours after the visible pages, nothing
// rendered for a page the camera left before its turn, and the tile cache
// held to its byte budget without ever dropping a tile on screen. A page's
// first tile is narrow and quick; the one it keeps is as wide as the page
// shows on screen, drawn once the zoom has held.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { CameraBuffer } from "@paged-media/client";

import {
  MAX_TILE_PIXELS,
  SETTLE_MS,
  tileWidthAt,
  WorkerRenderer,
  type RendererWasm,
} from "../../src/worker/render";

const PAGE: [number, number] = [612, 792];

const realBitmap = (globalThis as { createImageBitmap?: unknown })
  .createImageBitmap;
beforeAll(() => {
  // A tile's decode, as the browser's would answer it: a bitmap the size
  // the renderer asked for (a Letter page at 256 px is 256 × 331).
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async (
    blob: Blob,
  ) => {
    const width = Number((await blob.text()).split(":")[1]);
    return {
      width,
      height: Math.round((width * PAGE[1]) / PAGE[0]),
      close() {},
    };
  };
});
afterAll(() => {
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap =
    realBitmap;
});

function rig(
  pages: number,
  budget?: number,
  failing: string[] = [],
  composed?: Set<number>,
  dpr = 1,
) {
  const rendered: string[] = [];
  /** Each render asked for: the page and the tile's width. */
  const asked: string[] = [];
  /** The renderer's clock: still unless a test moves it. */
  const clock = { t: 0 };
  const wasm: RendererWasm = {
    ...(composed ? { pageComposed: (i: number) => composed.has(i) } : {}),
    pageCount: () => pages,
    pageInfo: (i) => (i < pages ? [`p${i}`, PAGE[0], PAGE[1]] : undefined),
    renderTilePng: (pageId, width) => {
      rendered.push(pageId);
      asked.push(`${pageId}@${width}`);
      if (failing.includes(pageId)) throw new Error("cannot render");
      // Not a PNG: the stub decode above reads the width back.
      return new TextEncoder().encode(`${pageId}:${width}`);
    },
  };
  const ctx = new Proxy(
    {},
    { get: () => () => {}, set: () => true },
  ) as unknown as OffscreenCanvasRenderingContext2D;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
  } as unknown as OffscreenCanvas;
  const camera = CameraBuffer.allocate();
  const r = new WorkerRenderer(canvas, wasm, camera, dpr, 800, 900, {
    tileBudgetBytes: budget,
    now: () => clock.t,
  });
  r.refreshLayout();
  /** Point the camera at page `i`'s centre, at `scale`. */
  const lookAt = (i: number, scale = 1) => {
    // The default stack: pages 24 pt apart, in one column.
    const cx = PAGE[0] / 2;
    const cy = i * (PAGE[1] + 24) + PAGE[1] / 2;
    camera.write({ scale, tx: 400 - cx * scale, ty: 450 - cy * scale });
  };
  /** One draw, then the decode it started. */
  const frame = async () => {
    r.drawNow();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((res) => setTimeout(res, 0));
  };
  return { r, rendered, asked, clock, lookAt, frame };
}

describe("the worker's CPU render schedule", () => {
  test("one page per draw, the one at the viewport's centre first, then outwards", async () => {
    const { rendered, lookAt, frame } = rig(10);
    // At 30 % five pages fit the height: 2..6 around page 4.
    lookAt(4, 0.3);
    await frame();
    expect(rendered).toEqual(["p4"]);
    await frame();
    await frame();
    expect(rendered.slice(1).sort()).toEqual(["p3", "p5"]);
    await frame();
    await frame();
    await frame();
    // The visible ones done, the neighbours come next.
    expect(rendered.slice(0, 5).sort()).toEqual(["p2", "p3", "p4", "p5", "p6"]);
    expect(["p1", "p7"]).toContain(rendered[5]);
  });

  test("a page the camera left before its turn is never rendered", async () => {
    const { rendered, lookAt, frame } = rig(30);
    lookAt(2, 0.3);
    await frame();
    // Jump far away before the rest of the first screen was drawn.
    lookAt(25, 0.3);
    for (let i = 0; i < 4; i++) await frame();
    expect(rendered[0]).toBe("p2");
    expect(rendered.slice(1, 4)).toContain("p25");
    expect(rendered.slice(1)).not.toContain("p1");
    expect(rendered.slice(1)).not.toContain("p3");
  });

  test("the tile cache keeps to its budget, never dropping a tile on screen", async () => {
    // One Letter tile at 256 px is 256 × 331 × 4 = 338,944 bytes: room for 3.
    const { r, rendered, lookAt, frame } = rig(20, 3 * 338_944);
    for (const page of [0, 5, 10, 15]) {
      lookAt(page, 1);
      await frame();
      await frame();
    }
    expect(r.tileBytes()).toBeLessThanOrEqual(3 * 338_944);
    // The page on screen kept its tile: no render on the next draw.
    const before = rendered.length;
    await frame();
    expect(rendered.slice(before)).not.toContain("p15");
    // The oldest went first: coming back to page 0 renders it again.
    lookAt(0, 1);
    await frame();
    expect(rendered.at(-1)).toBe("p0");
  });

  test("a page the engine cannot render is not asked again every draw, and the others go on", async () => {
    const { rendered, lookAt, frame } = rig(10, undefined, ["p4"]);
    lookAt(4, 0.3);
    for (let i = 0; i < 8; i++) await frame();
    expect(rendered.filter((p) => p === "p4")).toHaveLength(1);
    expect(rendered).toContain("p3");
    expect(rendered).toContain("p5");
  });

  test("v82: a page a progressive load has not composed is outlined, never rendered; the pages in view come first", async () => {
    // Engine ADR 1314: only page 4 is composed so far.
    const composed = new Set([4]);
    const { r, rendered, lookAt, frame } = rig(10, undefined, [], composed);
    lookAt(4, 0.3);
    for (let i = 0; i < 6; i++) await frame();
    expect(rendered).toEqual(["p4"]);
    // The composition's order: the pages in view, the centre's first.
    expect(r.priorityPages()[0]).toBe(4);
    expect(r.priorityPages().slice(1).sort()).toEqual([2, 3, 5, 6]);
    // A step composes page 5: its tile is rendered on the next draws.
    composed.add(5);
    r.markDirty(["p5" as never]);
    for (let i = 0; i < 2; i++) await frame();
    expect(rendered).toContain("p5");
  });
});

describe("the width of a page's tile", () => {
  test("a √2 ladder from the first tile's width, to the step that covers the page", () => {
    expect(tileWidthAt(100, 256, 2048)).toBe(256);
    expect(tileWidthAt(300, 256, 2048)).toBe(362);
    expect(tileWidthAt(990, 256, 2048)).toBe(1024);
    expect(tileWidthAt(1224, 256, 2048)).toBe(1448);
    // Never past the cap, never under the first width.
    expect(tileWidthAt(9792, 256, 2048)).toBe(2048);
    expect(tileWidthAt(9792, 256, 2000)).toBe(1448);
    expect(tileWidthAt(5000, 256, 100)).toBe(256);
    // A Letter page's cap is 2048 px: 24 MB decoded.
    const cap = Math.floor(Math.sqrt((MAX_TILE_PIXELS * PAGE[0]) / PAGE[1]));
    expect(tileWidthAt(Infinity, 256, cap)).toBe(2048);
  });

  test("the first tile is quick; the one a page keeps is as wide as it shows, once the zoom has held", async () => {
    const { asked, clock, lookAt, frame } = rig(10);
    // At 100 % page 4 fills the view, with the edges of 3 and 5.
    lookAt(4, 1);
    for (let i = 0; i < 3; i++) await frame();
    expect(asked.slice(0, 3).sort()).toEqual(["p3@256", "p4@256", "p5@256"]);
    // Nothing wider while the scale has not held.
    for (let i = 0; i < 4; i++) await frame();
    expect(asked.filter((a) => !a.endsWith("@256"))).toEqual([]);
    // Held: 612 pt at 1 px a pt are drawn 724 px across, the centre first.
    clock.t += SETTLE_MS;
    for (let i = 0; i < 3; i++) await frame();
    const sharp = asked.filter((a) => a.endsWith("@724"));
    expect(sharp[0]).toBe("p4@724");
    expect(sharp.slice(1).sort()).toEqual(["p3@724", "p5@724"]);
    // Kept: nothing on screen is drawn again.
    for (let i = 0; i < 6; i++) await frame();
    expect(asked.filter((a) => /^p[345]@/.test(a))).toHaveLength(6);
  });

  test("on a 2× screen the tile is twice as wide", async () => {
    const { asked, clock, lookAt, frame } = rig(1, undefined, [], undefined, 2);
    lookAt(0, 1);
    await frame();
    clock.t += SETTLE_MS;
    await frame();
    expect(asked).toEqual(["p0@256", "p0@1448"]);
  });

  test("a zoom shows the tile there is until the scale holds, then the sharper one replaces it", async () => {
    const { r, asked, clock, lookAt, frame } = rig(1);
    lookAt(0, 0.3);
    await frame();
    expect(asked).toEqual(["p0@256"]);
    clock.t += 1000;
    // A pinch: the scale moves on each draw, and nothing is rendered.
    for (const scale of [0.5, 0.7, 0.9, 1]) {
      lookAt(0, scale);
      clock.t += SETTLE_MS / 2;
      await frame();
    }
    expect(asked).toEqual(["p0@256"]);
    // The scale has stood at 100 % since the last of those draws.
    clock.t += SETTLE_MS / 2;
    await frame();
    expect(asked).toEqual(["p0@256"]);
    clock.t += SETTLE_MS / 2;
    await frame();
    expect(asked).toEqual(["p0@256", "p0@724"]);
    // The narrow tile went when the sharp one came.
    expect(r.tileCount()).toBe(1);
    expect(r.tileBytes()).toBe(724 * Math.round((724 * 792) / 612) * 4);
  });
});

/** One page whose picture is `art.now` when its tile is rendered, with
 *  decodes the test ends itself, in any order. */
function slowDecodes() {
  const art = { now: "" };
  const shown: string[] = [];
  const decodes: Array<{ art: string; end: () => Promise<void> }> = [];
  const decode = globalThis as { createImageBitmap?: unknown };
  const stub = decode.createImageBitmap;
  decode.createImageBitmap = async (blob: Blob) => {
    const what = await blob.text();
    await new Promise<void>((done) =>
      decodes.push({
        art: what,
        end: async () => {
          done();
          await new Promise((res) => setTimeout(res, 0));
        },
      }),
    );
    return { art: what, width: 256, height: 331, close() {} };
  };
  const wasm: RendererWasm = {
    pageCount: () => 1,
    pageInfo: (i) => (i === 0 ? ["p0", PAGE[0], PAGE[1]] : undefined),
    renderTilePng: () => new TextEncoder().encode(art.now),
  };
  const ctx = new Proxy(
    {},
    {
      get: (_t, name) =>
        name === "drawImage"
          ? (tile: { art: string }) => void shown.push(tile.art)
          : () => {},
      set: () => true,
    },
  ) as unknown as OffscreenCanvasRenderingContext2D;
  const camera = CameraBuffer.allocate();
  camera.write({ scale: 1, tx: 94, ty: 54 });
  const r = new WorkerRenderer(
    {
      width: 0,
      height: 0,
      getContext: () => ctx,
    } as unknown as OffscreenCanvas,
    wasm,
    camera,
    1,
    800,
    900,
    { now: () => 0 },
  );
  r.refreshLayout();
  const draw = async () => {
    r.drawNow();
    await new Promise((res) => setTimeout(res, 0));
  };
  return {
    r,
    art,
    decodes,
    draw,
    /** What the page shows on the next draw. */
    onScreen: async () => {
      shown.length = 0;
      await draw();
      return shown.at(-1) ?? null;
    },
    restore: () => void (decode.createImageBitmap = stub),
  };
}

describe("a page that changes while its tile still decodes", () => {
  for (const [order, ends] of [
    ["the older decode ends first", [0, 1]],
    ["the newer decode ends first", [1, 0]],
  ] as const)
    test(`two edits close together show the second one: ${order}`, async () => {
      const s = slowDecodes();
      try {
        s.art.now = "first edit";
        await s.draw();
        s.art.now = "second edit";
        s.r.markDirty(["p0"]);
        await s.draw();
        expect(s.decodes.map((d) => d.art)).toEqual([
          "first edit",
          "second edit",
        ]);
        for (const i of ends) await s.decodes[i].end();
        expect(await s.onScreen()).toBe("second edit");
        expect(s.r.tileCount()).toBe(1);
      } finally {
        s.restore();
      }
    });

  test("an edit keeps the page's picture on screen until the new one is decoded", async () => {
    const s = slowDecodes();
    try {
      s.art.now = "before";
      await s.draw();
      await s.decodes[0]!.end();
      expect(await s.onScreen()).toBe("before");
      s.art.now = "after";
      s.r.markDirty(["p0"]);
      // Rendered again at once (an edit does not wait for the zoom), and
      // the old picture stays meanwhile: the page never shows blank.
      expect(await s.onScreen()).toBe("before");
      expect(s.decodes.map((d) => d.art)).toEqual(["before", "after"]);
      await s.decodes[1]!.end();
      expect(await s.onScreen()).toBe("after");
      expect(s.r.tileCount()).toBe(1);
    } finally {
      s.restore();
    }
  });

  test("a view mode chosen meanwhile is the one shown", async () => {
    const s = slowDecodes();
    try {
      s.art.now = "preview";
      await s.draw();
      s.art.now = "outline";
      s.r.setViewMode("outline");
      await s.decodes[0].end();
      await s.draw();
      await s.decodes[1]?.end();
      expect(await s.onScreen()).toBe("outline");
    } finally {
      s.restore();
    }
  });
});
