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
// The pixels a trace reads (draw ADR 377): the part of the picture the frame
// shows, decoded at the resolution the budget allows THAT part, and only what
// lies inside the frame's outline. Pure.

import type { BundleHost } from "@paged-media/plugin-api";
import {
  applyAffine,
  flattenAnchorPath,
  invertAffine,
  type Affine,
} from "@paged-media/vector-geometry";

import { decodeSizeFor } from "../io/raster-decode";
import type { TraceLimits } from "../trace-engine";
import {
  imagePlacementOf,
  visibleRasterRect,
  type LinkRow,
} from "./image-trace";

type PathAnchors = NonNullable<
  Awaited<ReturnType<BundleHost["document"]["pathAnchors"]>>
>;

/** The largest picture decoded whole for the sake of a crop: 64 megapixels,
 *  256 MB of RGBA. A larger one is sampled down to it. */
export const WHOLE_DECODE_PIXELS = 64 * 1024 * 1024;

/**
 * The longest side to decode the whole picture at, so that the part the frame
 * shows fills `budget` and no more. Undefined when the size is unknown.
 */
export function decodeSideFor(args: {
  bounds: readonly [number, number, number, number];
  links: readonly LinkRow[];
  selfId: string;
  width: number;
  height: number;
  budget: TraceLimits;
}): number | undefined {
  const { width, height, budget } = args;
  if (!(width > 0 && height > 0)) return undefined;
  const placement = imagePlacementOf(args.links, args.selfId, width, height);
  const natural = Math.max(width, height);
  const whole = Math.sqrt(WHOLE_DECODE_PIXELS / (width * height));
  // The sizes the engine decodes to for a longest side of `side`.
  const shown = (side: number) => {
    const k = side / natural;
    return visibleRasterRect(
      args.bounds,
      placement,
      Math.max(1, Math.round(width * k)),
      Math.max(1, Math.round(height * k)),
    );
  };
  const full = shown(natural);
  if (!full) return Math.min(natural, budget.maxDimension);
  const fits = (side: number) => {
    const r = shown(side);
    return (
      !r ||
      (r[2] <= budget.maxDimension &&
        r[3] <= budget.maxDimension &&
        r[2] * r[3] <= budget.maxPixels)
    );
  };
  let side = Math.floor(
    natural * Math.min(1, whole, decodeSizeFor(full[2], full[3], budget).scale),
  );
  // Whole pixels are rounded outward: step down until they fit too.
  while (side > 1 && !fits(side)) side -= 1;
  return Math.max(1, side);
}

/** Is `outline` the frame's own box, which a crop already keeps to? */
function isBox(
  outline: PathAnchors,
  [top, left, bottom, right]: readonly [number, number, number, number],
): boolean {
  if (outline.anchors.length !== 4) return false;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  return outline.anchors.every((a) => {
    const [x, y] = a.anchor;
    return (
      (near(x, left) || near(x, right)) &&
      (near(y, top) || near(y, bottom)) &&
      [a.left, a.right].every((h) => near(h[0], x) && near(h[1], y))
    );
  });
}

/**
 * Make every pixel whose centre lies outside the frame's outline transparent:
 * a rotated picture's box, or a frame that is no rectangle, holds pixels the
 * page does not show. `pixelToFrame` maps the raster's pixels to the outline's
 * space. Answers the same array when there is nothing to clip.
 */
export function clipToOutline(args: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  outline: PathAnchors | null;
  bounds: readonly [number, number, number, number];
  pixelToFrame: Affine;
}): Uint8ClampedArray {
  const { data, width, height, outline, pixelToFrame: m } = args;
  if (!outline || outline.anchors.length === 0) return data;
  if (m[1] === 0 && m[2] === 0 && isBox(outline, args.bounds)) return data;
  const back = invertAffine(m);
  if (!back) return data;
  const { rings } = flattenAnchorPath(
    outline.anchors.map((a) => ({
      anchor: [a.anchor[0], a.anchor[1]],
      left: [a.left[0], a.left[1]],
      right: [a.right[0], a.right[1]],
    })),
    outline.subpathStarts ?? [],
  );
  const inPixels = rings
    .filter((ring) => ring.length > 1)
    .map((ring) => ring.map(([x, y]) => applyAffine(back, x, y)));
  if (inPixels.length === 0) return data;
  const out = new Uint8ClampedArray(data);
  for (let row = 0; row < height; row++) {
    const y = row + 0.5;
    const crossings: number[] = [];
    for (const ring of inPixels)
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i]!;
        const [bx, by] = ring[(i + 1) % ring.length]!;
        if (ay > y !== by > y)
          crossings.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    crossings.sort((a, b) => a - b);
    let inside = false;
    let next = 0;
    for (let x = 0; x < width; x++) {
      while (next < crossings.length && crossings[next]! <= x + 0.5) {
        inside = !inside;
        next += 1;
      }
      if (!inside) out[(row * width + x) * 4 + 3] = 0;
    }
  }
  return out;
}
