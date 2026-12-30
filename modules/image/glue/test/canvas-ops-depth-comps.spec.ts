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

// @feat: image.object-model
//
// The stored stack's canvas operations (src/object-model/canvas-ops.ts)
// at every sample depth, and what they do to layer comps. A layer's pixel
// is 4 bytes at 8 bits, 8 at 16 bits and 16 at 32 bits (float), as the
// engine stores them (image-engine layers_persist.rs); each operation moves a
// whole pixel, so the same channel values land in the same places at
// every depth. A layer comp's recorded positions are pixels at the old
// extent: a canvas operation drops them and keeps the comp's visibility
// and appearance, as the engine's `transform_canvas` does
// (`after_canvas_op`); the comp's entries then read as the engine writes
// an entry without pixels (fixtures/pgil-parity.json, its "Seen" comp).

import { readFileSync } from "node:fs";

import { describe, expect, it } from "bun:test";

import { applyCanvasOp, type CanvasOp } from "../src/object-model/canvas-ops";
import {
  readPgil,
  stackFromImage,
  writePgil,
  type PgilStack,
} from "../src/object-model/pgil";

/** A 3×2 canvas whose pixel (x, y) has red = 10·x + y + 1. */
const W = 3;
const H = 2;
const red = (x: number, y: number) => 10 * x + y + 1;

type Depth = 8 | 16 | 32;
const BPP: Record<Depth, number> = { 8: 4, 16: 8, 32: 16 };

/** `w × h` pixels at `depth`, pixel (x, y) given by `value` (red; green
 *  2, blue 3, alpha 1 or the depth's maximum). */
function pixelsAt(
  depth: Depth,
  w: number,
  h: number,
  value: (x: number, y: number) => number,
): Uint8Array {
  const out = new Uint8Array(w * h * BPP[depth]);
  const view = new DataView(out.buffer);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = (y * w + x) * BPP[depth];
      const px = [value(x, y), 2, 3, depth === 32 ? 1 : 255];
      px.forEach((v, c) => {
        if (depth === 8) out[at + c] = v;
        else if (depth === 16) view.setUint16(at + 2 * c, v * 257, true);
        else view.setFloat32(at + 4 * c, v / 255, true);
      });
    }
  return out;
}

/** The red channel row by row, read back at `depth` (0 where a canvas
 *  resize added area); a buffer of the wrong size throws. */
function reds(depth: Depth, px: Uint8Array, w: number, h: number) {
  expect(px.length).toBe(w * h * BPP[depth]);
  const view = new DataView(px.buffer, px.byteOffset, px.byteLength);
  return Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => {
      const at = (y * w + x) * BPP[depth];
      if (depth === 8) return px[at]!;
      if (depth === 16) return view.getUint16(at, true) / 257;
      return Math.round(view.getFloat32(at, true) * 255);
    }),
  );
}

function stackAt(depth: Depth): PgilStack {
  const s = stackFromImage(W, H, pixelsAt(8, W, H, red));
  s.layers[0]!.depth = depth;
  s.layers[0]!.pixels = pixelsAt(depth, W, H, red);
  return s;
}

/** Each exact operation, the canvas it makes and its reds (the same at
 *  every depth: they are read from the pixels' positions). */
const CASES: [CanvasOp, number, number, number[][]][] = [
  [
    { kind: "rotateCw" },
    2,
    3,
    [
      [2, 1],
      [12, 11],
      [22, 21],
    ],
  ],
  [
    { kind: "rotateCcw" },
    2,
    3,
    [
      [21, 22],
      [11, 12],
      [1, 2],
    ],
  ],
  [
    { kind: "rotate180" },
    3,
    2,
    [
      [22, 12, 2],
      [21, 11, 1],
    ],
  ],
  [
    { kind: "flipHorizontal" },
    3,
    2,
    [
      [21, 11, 1],
      [22, 12, 2],
    ],
  ],
  [
    { kind: "flipVertical" },
    3,
    2,
    [
      [2, 12, 22],
      [1, 11, 21],
    ],
  ],
  [{ kind: "crop", x: 1, y: 1, width: 2, height: 1 }, 2, 1, [[12, 22]]],
  [
    { kind: "canvas", width: 5, height: 2, anchor: "right" },
    5,
    2,
    [
      [0, 0, 1, 11, 21],
      [0, 0, 2, 12, 22],
    ],
  ],
];

describe("canvas operations at every sample depth", () => {
  for (const depth of [8, 16, 32] as const)
    for (const [op, w, h, want] of CASES)
      it(`${depth}-bit: ${op.kind}`, () => {
        const s = stackAt(depth);
        applyCanvasOp(s, op);
        expect([s.width, s.height]).toEqual([w, h]);
        const l = s.layers[0]!;
        expect(l.depth).toBe(depth);
        expect(reds(depth, l.pixels, w, h)).toEqual(want);
        // A whole pixel moves: the other channels come along.
        const view = new DataView(l.pixels.buffer, l.pixels.byteOffset);
        const green =
          depth === 8
            ? l.pixels[(w * h - 1) * 4 + 1]
            : depth === 16
              ? view.getUint16((w * h - 1) * 8 + 2, true) / 257
              : Math.round(view.getFloat32((w * h - 1) * 16 + 4, true) * 255);
        expect(green).toBe(2);
        // And the stack still writes and reads back the same pixels.
        const [manifest, ...buffers] = writePgil(s);
        const back = readPgil(manifest!, buffers);
        expect(Array.from(back.layers[0]!.pixels)).toEqual(
          Array.from(l.pixels),
        );
      });

  for (const depth of [8, 16, 32] as const)
    it(`${depth}-bit: a bounded layer is placed on the canvas first`, () => {
      const s = stackAt(depth);
      // The right two columns only, stored as a 2×2 rectangle at (1, 0).
      s.layers[0]!.rect = { x: 1, y: 0, w: 2, h: 2 };
      s.layers[0]!.pixels = pixelsAt(depth, 2, 2, (x, y) => red(x + 1, y));
      applyCanvasOp(s, { kind: "rotateCw" });
      const l = s.layers[0]!;
      expect(l.rect).toBeNull();
      expect(reds(depth, l.pixels, 2, 3)).toEqual([
        [0, 0],
        [12, 11],
        [22, 21],
      ]);
    });
});

/** The engine's fixture with two comps on a 3×2 canvas: "All" records
 *  visibility, position (each layer's pixels) and appearance, "Seen" only
 *  visibility. */
function documentFixture(): PgilStack {
  const file = JSON.parse(
    readFileSync(
      new URL("./fixtures/pgil-parity.json", import.meta.url),
      "utf8",
    ),
  ) as {
    fixtures: { name: string; manifest: string; buffers: string[] }[];
  };
  const f = file.fixtures.find((x) => x.name === "document")!;
  const bytes = (h: string) =>
    Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
  return readPgil(bytes(f.manifest), f.buffers.map(bytes));
}

describe("layer comps follow a canvas operation", () => {
  for (const [op] of CASES)
    it(`${op.kind} drops the recorded positions, keeps visibility and appearance`, () => {
      const s = documentFixture();
      const [all, seen] = s.comps;
      expect(all!.entries.every((e) => e.pixels !== null)).toBe(true);
      const before = structuredClone(s.comps);
      applyCanvasOp(s, op);
      expect(s.comps).toHaveLength(2);
      // "All": the same comp, its entries without pixels (as the engine
      // writes an entry that records none: depth 8, no rectangle).
      expect(s.comps[0]).toEqual({
        ...before[0]!,
        entries: before[0]!.entries.map((e) => ({
          ...e,
          pixels: null,
          depth: 8,
          rect: null,
        })),
      });
      expect(all!.flags).toBe(7);
      // "Seen" recorded no positions: unchanged.
      expect(seen).toEqual(before[1]!);
      // The stack writes and reads back with the comps as they are now.
      const [manifest, ...buffers] = writePgil(s);
      expect(readPgil(manifest!, buffers).comps).toEqual(s.comps);
    });

  it("a 32-bit comp entry's recorded pixels are dropped too", () => {
    const s = stackAt(32);
    s.comps = [
      {
        id: 2,
        name: "Float",
        flags: 3,
        entries: [
          {
            id: 1,
            visible: false,
            pixels: pixelsAt(32, W, H, red),
            depth: 32,
            rect: null,
            appearance: null,
          },
        ],
      },
    ];
    applyCanvasOp(s, { kind: "rotateCw" });
    expect(s.comps[0]!.entries).toEqual([
      {
        id: 1,
        visible: false,
        pixels: null,
        depth: 8,
        rect: null,
        appearance: null,
      },
    ]);
  });
});
