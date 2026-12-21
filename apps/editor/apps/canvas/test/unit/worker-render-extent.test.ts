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

// The CPU lane's compositing (engine ADR 1306): the paper over the trim,
// the tile at the page's screen extent (its bleed and pasteboard artwork
// drawn past the trim, as the GPU lane draws them), and the page edge only
// outside a proof (editor ADR 1212).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { CameraBuffer } from "@paged-media/client";

import {
  WorkerRenderer,
  type PageInfo,
  type RendererWasm,
} from "../../src/worker/render";

type Call = [string, ...unknown[]];

function fakeCanvas() {
  const calls: Call[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      return (...args: unknown[]) => {
        calls.push([String(prop), ...args]);
      };
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  });
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
  } as unknown as OffscreenCanvas;
  return { canvas, calls };
}

/** One 100 × 80 pt page whose artwork bleeds 10 pt past the top-left. */
function wasm(extent: number[] | undefined): RendererWasm {
  return {
    pageCount: () => 1,
    pageInfo: () => ["p1", 100, 80, 0, 0],
    renderTilePng: () => new Uint8Array([1, 2, 3]),
    screenExtent: () => extent,
  };
}

const camera = { scale: 1, tx: 0, ty: 0, rotation: 0 };

/** The tiles are asked for at 2 px per pt, unless a test says otherwise. */
const TILE_PX = 200;
/** As the engine makes a tile: its extent, rounded up to whole pixels. */
const bitmapOf = (wPt: number, hPt: number, perPt = TILE_PX / 100) => ({
  width: Math.ceil(wPt * perPt),
  height: Math.ceil(hPt * perPt),
});

let bitmap = bitmapOf(100, 80);
let restore: typeof globalThis.createImageBitmap | undefined;
beforeEach(() => {
  restore = globalThis.createImageBitmap;
  // A closed bitmap has no size left, as a browser's.
  globalThis.createImageBitmap = (async () => ({
    ...bitmap,
    close() {
      Object.assign(this, { width: 0, height: 0 });
    },
  })) as unknown as typeof globalThis.createImageBitmap;
});
afterEach(() => {
  globalThis.createImageBitmap = restore!;
});

async function rendered(extent: number[] | undefined, tilePx = TILE_PX) {
  bitmap = bitmapOf(extent?.[2] ?? 100, extent?.[3] ?? 80, tilePx / 100);
  const { canvas, calls } = fakeCanvas();
  const r = new WorkerRenderer(
    canvas,
    wasm(extent),
    CameraBuffer.allocate(),
    1,
    400,
    300,
    { snapshotWidthPx: tilePx },
  );
  r.refreshLayout();
  const internals = r as unknown as {
    draw(c: typeof camera): void;
    loadTile(pageId: string, widthPx: number): Promise<void>;
  };
  await internals.loadTile("p1", tilePx);
  calls.length = 0;
  return { r, calls, draw: () => internals.draw(camera) };
}

describe("the CPU lane's page", () => {
  test("the tile goes at the page's screen extent, over the paper of the trim", async () => {
    const { calls, draw } = await rendered([-10, -10, 110, 90]);
    draw();
    const fills = calls.filter((c) => c[0] === "fillRect");
    // The background, then the paper over the trim.
    expect(fills[fills.length - 1]).toEqual(["fillRect", 0, 0, 100, 80]);
    const image = calls.find((c) => c[0] === "drawImage");
    expect(image?.slice(2)).toEqual([-10, -10, 110, 90]);
    expect(calls.some((c) => c[0] === "strokeRect")).toBe(true);
  });

  test("a tile rounded up to whole pixels is not squeezed into its extent", async () => {
    // 256 px across the trim: 110 × 90 pt are 281.6 × 230.4 px, so the tile
    // is 282 × 231, and one of its pixels stays 100/256 pt.
    const { calls, draw } = await rendered([-10, -10, 110, 90], 256);
    draw();
    const [x, y, w, h] = calls
      .find((c) => c[0] === "drawImage")!
      .slice(2) as number[];
    expect([x, y]).toEqual([-10, -10]);
    expect(w).toBeCloseTo((282 * 100) / 256, 9);
    expect(h).toBeCloseTo((231 * 100) / 256, 9);
  });

  test("an engine that reports no extent draws its tile over the trim", async () => {
    const { calls, draw } = await rendered(undefined);
    draw();
    const image = calls.find((c) => c[0] === "drawImage");
    expect(image?.slice(2)).toEqual([0, 0, 100, 80]);
  });

  test("a proof draws the page without its edge, and leaving it draws it again", async () => {
    const { r, calls, draw } = await rendered([0, 0, 100, 80]);
    r.setViewSettings({ mode: "preview", proof: true }, false);
    draw();
    expect(calls.some((c) => c[0] === "strokeRect")).toBe(false);
    r.setViewSettings({ mode: "preview" }, false);
    calls.length = 0;
    draw();
    expect(calls.some((c) => c[0] === "strokeRect")).toBe(true);
  });
});

/** Engine ADR 1011, amendment 2 — two facing 100 × 80 pt pages that touch
 *  at x = 100: the right one is shorter and starts 10 pt down. */
function facing(): RendererWasm {
  const info = [
    ["left", 100, 80, 0, 0, 0, 0, 10, 70],
    ["right", 100, 60, 100, 10, 0, 60, 0, 0],
  ] as const;
  return {
    pageCount: () => 2,
    pageInfo: (i) => [...info[i]!] as unknown as PageInfo,
    renderTilePng: () => new Uint8Array([1]),
    // What crosses the spine: 24 pt past the shared edge on both pages (an
    // engine before amendment 3 cut neither at the trim).
    screenExtent: (id) => (id === "left" ? [0, 0, 124, 80] : [-24, 0, 124, 60]),
  };
}

describe("two pages that meet at the spine", () => {
  test("the later page lies over the earlier one, never over a page of another spread", () => {
    // Before them, a page alone in the spread above, right of the spine.
    const info = [
      ["first", 100, 80, 100, -200, 0, 0, 0, 0],
      ["left", 100, 80, 0, 0, 0, 0, 10, 70],
      ["right", 100, 60, 100, 10, 0, 60, 0, 0],
    ] as const;
    const { canvas } = fakeCanvas();
    const r = new WorkerRenderer(
      canvas,
      {
        ...facing(),
        pageCount: () => 3,
        pageInfo: (i) => [...info[i]!] as unknown as PageInfo,
      },
      CameraBuffer.allocate(),
      1,
      900,
      300,
    );
    r.refreshLayout();
    const pages = (
      r as unknown as {
        pages: { pageId: string; left: unknown; right: unknown }[];
      }
    ).pages;
    const joins = Object.fromEntries(
      pages.map((p) => [p.pageId, [p.left, p.right]]),
    );
    // The page before the left one stands right of it, but a spread up.
    expect(joins.left).toEqual([null, { from: 10, to: 70, over: false }]);
    expect(joins.right).toEqual([{ from: 0, to: 60, over: true }, null]);
    expect(joins.first).toEqual([null, null]);
  });

  async function spread(scale: number, tx = 0) {
    const { canvas, calls } = fakeCanvas();
    const r = new WorkerRenderer(
      canvas,
      facing(),
      CameraBuffer.allocate(),
      1,
      900,
      300,
      { snapshotWidthPx: TILE_PX },
    );
    r.refreshLayout();
    const internals = r as unknown as {
      draw(c: typeof camera): void;
      loadTile(pageId: string, widthPx: number): Promise<void>;
    };
    bitmap = bitmapOf(124, 80);
    await internals.loadTile("left", TILE_PX);
    bitmap = bitmapOf(124, 60);
    await internals.loadTile("right", TILE_PX);
    calls.length = 0;
    internals.draw({ scale, tx, ty: 0, rotation: 0 });
    return calls;
  }

  test("the second page lays its paper and artwork over the first as one picture, cut at the spine", async () => {
    // Engine ADR 1011, amendment 3: no whole-pixel snap. The spine at
    // 100 pt falls at 133.5 px, inside a pixel; the second page's picture
    // meets the first page's run-on there, in one antialiased column.
    const scale = 1.33;
    const made: Call[] = [];
    const restoreCanvas = globalThis.OffscreenCanvas;
    globalThis.OffscreenCanvas = class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {
        made.push(["canvas", width, height]);
      }
      getContext() {
        return new Proxy(
          {},
          {
            get: (_, prop) =>
              prop === "fillStyle"
                ? "#ffffff"
                : (...args: unknown[]) => made.push([String(prop), ...args]),
            set: () => true,
          },
        );
      }
      transferToImageBitmap() {
        return { width: this.width, height: this.height, close() {} };
      }
    } as unknown as typeof OffscreenCanvas;
    let calls: Call[];
    try {
      calls = await spread(scale, 0.5);
    } finally {
      globalThis.OffscreenCanvas = restoreCanvas;
    }
    // The right page's tile reaches 24 pt past its trim (an engine before
    // amendment 3): its picture starts at the spine, 48 px in, with the
    // paper over the trim under the artwork.
    expect(made).toEqual([
      ["canvas", 200, 120],
      ["fillRect", 0, 0, 200, 120],
      ["drawImage", expect.anything(), -48, 0],
    ]);
    const [left, right] = calls.filter((c) => c[0] === "drawImage");
    // The first page runs on under the second with its whole tile.
    expect(left!.slice(2)).toEqual([0, 0, 124, 80]);
    // The second page: its picture whole, from the spine, no cut.
    expect(right!.slice(2)).toEqual([100, 10, 100, 60]);
    // Paper: the first page's trim and its run-on under the shared part of
    // the edge, a device pixel past the spine; none of the second's own.
    const papers = calls.filter((c) => c[0] === "fillRect").slice(1);
    expect(papers).toHaveLength(2);
    expect(papers[0]!.slice(1)).toEqual([0, 0, 100, 80]);
    const [x, y, w, h] = papers[1]!.slice(1) as number[];
    expect([x, y, h]).toEqual([50, 10, 60]);
    expect(x! + w!).toBeCloseTo(100 + 1 / scale, 9);
  });

  test("without an OffscreenCanvas the second page draws its paper and its tile", async () => {
    const calls = await spread(1);
    const papers = calls.filter((c) => c[0] === "fillRect").slice(1);
    expect(papers.map((c) => c.slice(1))).toContainEqual([100, 10, 100, 60]);
    const [, right] = calls.filter((c) => c[0] === "drawImage");
    expect(right!.slice(2)).toEqual([76, 10, 124, 60]);
  });

  test("a page that moved without the reply saying so is drawn where it stands now", () => {
    // Bound on the right, the first page stands right of the spine.
    const { canvas, calls } = fakeCanvas();
    const book = facing();
    const r = new WorkerRenderer(
      canvas,
      book,
      CameraBuffer.allocate(),
      1,
      900,
      300,
    );
    r.refreshLayout();
    const { draw } = r as unknown as { draw(c: typeof camera): void };
    const papers = () => {
      calls.length = 0;
      draw.call(r, camera);
      return calls.filter((c) => c[0] === "strokeRect" || c[0] === "moveTo");
    };
    const before = papers();
    r.followLayout();
    expect(papers()).toEqual(before);
    const info = book.pageInfo;
    book.pageInfo = (i) => {
      const [id, w, h, , y] = info(i)!;
      return [id, w, h, i === 0 ? 500 : 300, y];
    };
    r.followLayout();
    expect(papers().map((c) => c.slice(1))).toEqual([
      [500, 0, 100, 80],
      [300, 10, 100, 60],
    ]);
  });

  test("no edge is drawn between them; what sticks out keeps its own", async () => {
    const calls = await spread(1);
    expect(calls.some((c) => c[0] === "strokeRect")).toBe(false);
    const lines = calls
      .filter((c) => c[0] === "moveTo" || c[0] === "lineTo")
      .map((c) => c.slice(1) as [number, number]);
    const segments = lines.flatMap((p, i) =>
      i % 2 === 0 ? [[p, lines[i + 1]!] as const] : [],
    );
    const atSpine = segments
      .filter(([a, b]) => a[0] === 100 && b[0] === 100)
      .map(([a, b]) => [a[1], b[1]]);
    // The left page above and below the shorter right page; nothing of the
    // right page's own left side.
    expect(atSpine).toEqual([
      [0, 10],
      [70, 80],
    ]);
  });
});
