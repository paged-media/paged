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

// The two halves of a view surface (engine ADR 1584) over a real port: which
// frame shows, and what a lost device does.

import { expect, test } from "bun:test";

import { CanvasClient, type AttachView } from "@paged-media/client";

import {
  serveView,
  type EngineView,
  type ServedView,
  type ViewEngine,
} from "../../../src/worker/view-surface";

/** An engine whose device can be taken away. Its canvases share one tally. */
function fakeEngine(adapters: { granted: boolean }, pictures = noPictures) {
  const shown: number[] = [];
  const sizes: number[][] = [];
  let lost = false;
  const engine = {
    shown,
    sizes,
    views: 0,
    lose: () => (lost = true),
    newView(): EngineView {
      engine.views += 1;
      return {
        ...pictures,
        init: async () => true,
        resize: (w, h) => sizes.push([w, h]),
        present: (of, scene) => {
          expect(of).toBe(engine);
          if (scene[0] === 255) throw new Error("no scene");
          if (!lost) shown.push(scene[0]!);
          return !lost;
        },
        lostReason: () => (lost ? "destroyed" : undefined),
        recover: async () => {
          if (adapters.granted) lost = false;
          return adapters.granted;
        },
        paint: (_, scene, width, height) => {
          shown.push(scene[0]!);
          return new Uint8ClampedArray(width * height * 4).fill(scene[0]!);
        },
        simulateLoss: () => (lost = true),
        free: () => void (engine.views -= 1),
      };
    },
  };
  return engine;
}

const noPictures: Pick<
  EngineView,
  "setPicture" | "picturesWanted" | "forgetPictures"
> = {
  setPicture: () => false,
  picturesWanted: () => [],
  forgetPictures: () => {},
};

function open(
  engine: ViewEngine | null,
  options: {
    adapter?: boolean;
    cpu?: boolean | "only";
    canvas?: OffscreenCanvas;
    onLost?: (why: string) => void;
    picture?: (key: string) => Uint8Array | null;
  } = {},
) {
  let served: Promise<ServedView | null> = Promise.resolve(null);
  const threw: unknown[] = [];
  let drawn = 0;
  // The worker, without one: the message arrives with its port.
  const worker = {
    postMessage: (attach: AttachView) => {
      served = serveView(attach, {
        engine: () => engine,
        adapter: async () => options.adapter ?? true,
        threw: (err) => threw.push(err),
        drawn: () => drawn++,
      });
    },
  };
  const openView = CanvasClient.prototype.openView;
  const surface = openView.call(
    { core: { worker } } as never,
    options.canvas ?? ({} as OffscreenCanvas),
    { width: 800, height: 600, onLost: () => {}, ...options },
  );
  return { surface, threw, served: () => served, drawn: () => drawn };
}

const frame = (n: number, width = 800) => ({
  scene: new Uint8Array([n]),
  width,
  height: 600,
  zoom: 1,
  dpr: 2,
});

test("a frame shows, and of those that wait only the newest", async () => {
  const engine = fakeEngine({ granted: true });
  const { surface, drawn } = open(engine);
  expect(await surface.opened).toBe("ready");
  const results = await Promise.all(
    [1, 2, 3, 4].map((n) => surface.draw(frame(n))),
  );
  expect(results).toEqual([true, false, false, true]);
  expect(engine.shown).toEqual([1, 4]);
  expect(drawn()).toBe(2);
  surface.dispose();
});

test("a frame of another size resizes the surface once", async () => {
  const engine = fakeEngine({ granted: true });
  const { surface } = open(engine);
  await surface.draw(frame(1));
  await surface.draw(frame(2, 1000));
  await surface.draw(frame(3, 1000));
  expect(engine.sizes).toEqual([[1000, 600]]);
  surface.dispose();
});

test("a face that arrives draws the last frame again", async () => {
  const engine = fakeEngine({ granted: true });
  const { surface, served } = open(engine);
  await surface.draw(frame(7));
  (await served())!.redraw();
  expect(engine.shown).toEqual([7, 7]);
  surface.dispose();
});

test("the pictures a frame lacks are asked for once, and it shows again with them", async () => {
  const given = new Map<string, number>();
  const engine = fakeEngine(
    { granted: true },
    {
      ...noPictures,
      setPicture(key, bytes) {
        given.set(key, bytes.length);
        return key !== "no picture";
      },
      picturesWanted: () =>
        ["logo", "gone", "broken", "no picture"].filter((k) => !given.has(k)),
    },
  );
  const asked: string[] = [];
  const { surface, drawn } = open(engine, {
    picture(key) {
      asked.push(key);
      if (key === "broken") throw new Error("the workbook is gone");
      return key === "gone" ? null : new Uint8Array(9);
    },
  });
  await surface.draw(frame(1));
  for (let i = 0; drawn() < 2 && i < 50; i += 1)
    await new Promise((r) => setTimeout(r, 2));
  expect(asked).toEqual(["logo", "gone", "broken", "no picture"]);
  expect([...given]).toEqual([
    ["logo", 9],
    ["no picture", 9],
  ]);
  expect(engine.shown).toEqual([1, 1]);
  surface.dispose();
});

test("a frame with more pictures than the budget stops asking for them", async () => {
  const given = new Set<string>();
  const engine = fakeEngine(
    { granted: true },
    {
      setPicture: (key) => !!given.add(key),
      picturesWanted: () => ["left", "right"].filter((k) => !given.has(k)),
      forgetPictures: () => given.clear(),
    },
  );
  const asked: string[] = [];
  // A port that hands its messages over as they are: of a picture of
  // 130 MiB only the length is needed.
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    close() {},
    postMessage(message: { kind: string; keys?: string[] }) {
      if (message.kind !== "pictures") return;
      asked.push(...message.keys!);
      if (asked.length > 20) return;
      queueMicrotask(() => {
        for (const key of message.keys!)
          port.onmessage!({
            data: {
              kind: "picture",
              key,
              bytes: { length: 130 * 1024 * 1024 },
            },
          });
      });
    },
  };
  let drawn = 0;
  await serveView(
    { port, canvas: {}, width: 800, height: 600 } as unknown as AttachView,
    {
      engine: () => engine,
      adapter: async () => true,
      threw: () => {},
      drawn: () => drawn++,
    },
  );
  for (const id of [1, 2]) {
    port.onmessage!({ data: { kind: "frame", id, frame: frame(id) } });
    await new Promise((r) => setTimeout(r, 10));
    expect([...given].sort()).toEqual(["left", "right"]);
  }
  expect(asked).toEqual(["left", "right", "left"]);
  expect(drawn).toBe(4);
  port.onmessage!({ data: { kind: "close" } });
});

test("a lost device is replaced without the module noticing", async () => {
  const engine = fakeEngine({ granted: true });
  const lost: string[] = [];
  const { surface } = open(engine, { onLost: (why) => lost.push(why) });
  await surface.draw(frame(1));
  surface.loseDevice(false);
  expect(await surface.draw(frame(2))).toBe(true);
  expect(engine.shown.at(-1)).toBe(2);
  expect(lost).toEqual([]);
  surface.dispose();
});

test("a device lost while nothing is drawn is replaced, or missed, at once", async () => {
  const adapters = { granted: true };
  const engine = fakeEngine(adapters);
  const lost: string[] = [];
  const { surface } = open(engine, { onLost: (why) => lost.push(why) });
  await surface.draw(frame(1));
  const until = async (seen: () => boolean) => {
    for (let i = 0; !seen() && i < 100; i += 1)
      await new Promise((r) => setTimeout(r, 20));
  };
  engine.lose();
  await until(() => engine.shown.length > 1);
  expect(engine.shown).toEqual([1, 1]);
  adapters.granted = false;
  engine.lose();
  await until(() => lost.length > 0);
  expect(lost).toEqual(["destroyed"]);
  surface.dispose();
});

test("with no other device it says so once, and a retry shows the newest frame", async () => {
  const adapters = { granted: false };
  const engine = fakeEngine(adapters);
  const lost: string[] = [];
  const { surface } = open(engine, { onLost: (why) => lost.push(why) });
  await surface.draw(frame(1));
  engine.lose();
  expect(await surface.draw(frame(2))).toBe(false);
  expect(await surface.draw(frame(3))).toBe(false);
  expect(lost).toEqual(["destroyed"]);
  expect(await surface.retry()).toBe(false);
  adapters.granted = true;
  expect(await surface.retry()).toBe(true);
  expect(engine.shown).toEqual([1, 3]);
  surface.dispose();
});

test("several show at once, and each lets its own canvas go", async () => {
  const engine = fakeEngine({ granted: true });
  const [grid, sheet] = [open(engine).surface, open(engine).surface];
  await grid.draw(frame(1));
  expect(await sheet.draw(frame(2))).toBe(true);
  expect(await grid.draw(frame(3))).toBe(true);
  expect(engine.shown).toEqual([1, 2, 3]);
  grid.dispose();
  expect(await sheet.draw(frame(4))).toBe(true);
  expect(engine.views).toBe(1);
  sheet.dispose();
  for (let i = 0; engine.views > 0 && i < 50; i += 1)
    await new Promise((r) => setTimeout(r, 2));
  expect(engine.views).toBe(0);
});

test("it says why there is no surface", async () => {
  const engine = fakeEngine({ granted: true });
  const none = open(engine, { adapter: false }).surface;
  expect(await none.opened).toBe("unsupported");
  expect(engine.views).toBe(0);
  expect(await none.draw(frame(1))).toBe(false);
  expect(await open({}).surface.opened).toBe("engine");
  expect(await open(null).surface.opened).toBe("engine");
});

/** A canvas whose 2D context keeps what it was given. */
function pixelCanvas() {
  const put: ImageData[] = [];
  const context = { putImageData: (image: ImageData) => put.push(image) };
  const canvas = { width: 0, height: 0, getContext: () => context };
  return { put, canvas: canvas as unknown as OffscreenCanvas };
}

test("without a GPU the engine paints the frame, where the owner wants that", async () => {
  const before = globalThis.ImageData;
  globalThis.ImageData = class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  } as unknown as typeof ImageData;
  try {
    for (const how of [
      { adapter: false, cpu: true },
      { adapter: true, cpu: "only" },
    ] as const) {
      const { put, canvas } = pixelCanvas();
      const engine = fakeEngine({ granted: true });
      const { surface } = open(engine, { ...how, canvas });
      expect(await surface.opened).toBe("ready");
      expect(await surface.draw({ ...frame(7, 20), height: 10 })).toBe(true);
      expect([put[0]!.width, put[0]!.height]).toEqual([20, 10]);
      expect(put[0]!.data[0]).toBe(7);
      expect([canvas.width, canvas.height]).toEqual([20, 10]);
      surface.dispose();
    }
    // A canvas that was a lost device's takes no pixels.
    const gone = { getContext: () => null } as unknown as OffscreenCanvas;
    const { surface } = open(fakeEngine({ granted: true }), {
      cpu: "only",
      canvas: gone,
    });
    expect(await surface.opened).toBe("unsupported");
  } finally {
    globalThis.ImageData = before;
  }
});

test("a frame the engine cannot draw is said, and a retry shows the newest one", async () => {
  const engine = fakeEngine({ granted: true });
  const lost: string[] = [];
  const { surface, threw } = open(engine, { onLost: (why) => lost.push(why) });
  expect(await surface.draw(frame(255))).toBe(false);
  expect(threw).toHaveLength(1);
  expect(lost).toEqual(["no scene"]);
  // The same frame again: still not there, and said again.
  expect(await surface.retry()).toBe(false);
  expect(lost).toEqual(["no scene", "no scene"]);
  expect(await surface.draw(frame(1))).toBe(false);
  expect(await surface.retry()).toBe(true);
  expect(engine.shown).toEqual([1]);
  surface.dispose();
  expect(await surface.draw(frame(2))).toBe(false);
});
