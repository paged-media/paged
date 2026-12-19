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

// A real PNG for the tests that place a picture: the engine decodes what
// it is given, and a fit or a template field needs the picture's size.

import { deflateSync } from "node:zlib";
import { crc32 } from "@paged-media/helpers";

const pngChunk = (type: string, data: Uint8Array) => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

/** A real grey PNG, `width` × `height` (the engine decodes what it is
 *  given, and a fit needs the picture's pixel size). */
export function greyPng(width: number, height: number): Uint8Array {
  const raw = new Uint8Array((width + 1) * height);
  // Each row: its filter byte (0, None), then the row's grey samples.
  for (let y = 0; y < height; y++)
    raw.fill(128, y * (width + 1) + 1, (y + 1) * (width + 1));
  return png(width, height, 0, raw);
}

/** A real RGB PNG, `width` × `height`: the left half `left`, the right
 *  half `right`, so a move or a crop shows in the pixels. */
export function twoColourPng(
  width: number,
  height: number,
  left: readonly [number, number, number] = [200, 0, 0],
  right: readonly [number, number, number] = [0, 0, 200],
): Uint8Array {
  const stride = width * 3 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      raw.set(x < width / 2 ? left : right, y * stride + 1 + x * 3);
  return png(width, height, 2, raw);
}

/** The PNG of filtered scanlines `raw` (8 bits, colour type `colour`). */
function png(
  width: number,
  height: number,
  colour: number,
  raw: Uint8Array,
): Uint8Array {
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head.set([8, colour, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", head),
    pngChunk("IDAT", new Uint8Array(deflateSync(raw))),
    pngChunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
