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

// COLOUR HARMONY: the colour wheel and the variations of a colour, for the
// panels that draw them (Illustrator §18). sRGB 0..255 in and out. The wheel is
// HSB: a harmony rule is a set of hue angles, a drag is a hue rotation,
// saturation is the radius. What Recolor Artwork makes of the colours of a
// drawing is the engine's (`paged_color::harmony`, engine ADR 1558).

import {
  hsbToRgb,
  hueDelta,
  labToRgb,
  rgbToHsb,
  rgbToLab,
  wrapHue,
} from "@paged-media/helpers";

import type { Rgb } from "./svg-color";

export {
  HARMONY_RULES,
  deltaE,
  harmonyOf,
  hsbToRgb,
  hueDelta,
  labToRgb,
  rgbToHsb,
  rgbToLab,
  rotateHues,
  sameRgb,
  wrapHue,
  type HarmonyRule,
  type Hsb,
  type Lab,
} from "@paged-media/helpers";

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

/** Where a colour sits on the HSB wheel: angle = hue (0° at 3 o'clock,
 *  counter-clockwise in a y-up frame, so `y` is NEGATED for screen
 *  coordinates by the caller), radius = saturation. Unit disc. */
export function wheelPoint(c: Rgb): [number, number] {
  const hsb = rgbToHsb(c);
  const a = (hsb.h * Math.PI) / 180;
  return [Math.cos(a) * hsb.s, Math.sin(a) * hsb.s];
}

/** The colour at a unit-disc point of the wheel at `brightness`. */
export function wheelColor(x: number, y: number, brightness: number): Rgb {
  const s = clamp(Math.hypot(x, y), 0, 1);
  const h = wrapHue((Math.atan2(y, x) * 180) / Math.PI);
  return hsbToRgb({ h, s, b: brightness });
}

/** The hue rotation a drag on the wheel from `from` to `to` (unit-disc
 *  points, same frame as {@link wheelPoint}) asks for, -180..180. */
export function wheelDragDelta(
  from: readonly [number, number],
  to: readonly [number, number],
): number {
  const a = (Math.atan2(from[1], from[0]) * 180) / Math.PI;
  const b = (Math.atan2(to[1], to[0]) * 180) / Math.PI;
  return hueDelta(a, b);
}

// ------------------------------------------------- the Color Guide variations

/** The three variation rows of Illustrator's Color Guide. */
export type VariationKind = "tintsShades" | "warmCool" | "vividMuted";

export const VARIATION_KINDS: readonly VariationKind[] = [
  "tintsShades",
  "warmCool",
  "vividMuted",
];

const WARM_HUE = 30;
const COOL_HUE = 220;

/**
 * `steps` variations of `base` (an odd count puts `base` itself in the
 * middle), from the first pole to the second: SHADES → TINTS (toward
 * black, then toward white, in Lab lightness so the steps look even),
 * WARM → COOL (the hue pulled toward orange, then toward blue), VIVID →
 * MUTED (saturation up, then down).
 */
export function variationsOf(base: Rgb, kind: VariationKind, steps = 7): Rgb[] {
  const n = Math.max(1, Math.floor(steps));
  const mid = (n - 1) / 2;
  const out: Rgb[] = [];
  const lab = rgbToLab(base);
  const hsb = rgbToHsb(base);
  for (let i = 0; i < n; i++) {
    // -1 (first pole) .. 0 (base) .. 1 (second pole)
    const f = mid === 0 ? 0 : (i - mid) / mid;
    if (f === 0) {
      out.push([base[0], base[1], base[2]]);
      continue;
    }
    const amount = Math.abs(f) * 0.8;
    if (kind === "tintsShades") {
      const target = f < 0 ? 0 : 100;
      out.push(labToRgb({ ...lab, l: lab.l + (target - lab.l) * amount }));
    } else if (kind === "warmCool") {
      if (hsb.s === 0) {
        // A grey has no hue: warm/cool tint it slightly instead.
        out.push(
          hsbToRgb({
            h: f < 0 ? WARM_HUE : COOL_HUE,
            s: 0.25 * amount,
            b: hsb.b,
          }),
        );
        continue;
      }
      const pole = f < 0 ? WARM_HUE : COOL_HUE;
      out.push(
        hsbToRgb({ ...hsb, h: hsb.h + hueDelta(hsb.h, pole) * amount * 0.6 }),
      );
    } else {
      const s = f < 0 ? hsb.s + (1 - hsb.s) * amount : hsb.s * (1 - amount);
      out.push(hsbToRgb({ ...hsb, s }));
    }
  }
  return out;
}
