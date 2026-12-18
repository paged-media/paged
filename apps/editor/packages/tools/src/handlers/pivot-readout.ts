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

// Direct Layout 10.04 (editor ADR 1255): the readout at the pivot while
// Rotate, Scale or Shear drags — the angle, the size or the skew before the
// drag and after it, shown where the selection turns about. Pure: the
// arithmetic is the engine's own for each arm (`rotate_about_pivot`,
// `scale_about_pivot`, `shear_about_pivot` in paged-canvas, and the
// decomposition `frameRotationAngle` reads), applied to the first target's
// page-space matrix, so what the readout says is what the release makes.

import { compose, type Linear } from "@paged-media/helpers";

export type PivotKind = "rotate" | "scale" | "shear";

type Vec = readonly [number, number];

/** What a drag reads its readout from, fixed at the press. */
export interface PivotSession {
  kind: PivotKind;
  /** The point the selection turns about, page pt. */
  pivot: Vec;
  /** The press, page pt (the engine's anchor). */
  anchor: Vec;
  /** The first target's page-space linear part (identity when it has
   *  none). */
  linear: Linear;
  /** The size before: the one target's in its own axes, or the box the
   *  selection covers on the page. */
  size: Vec;
  /** One target: Scale works along its own axes (else the page's). */
  single: boolean;
}

/** The decomposition the engine reads `frameRotationAngle` from: the angle
 *  of the first basis vector (the mirror folded into x), the scales and
 *  the shear factor. */
export function decomposeLinear(l: Linear): {
  angleDeg: number;
  scaleX: number;
  scaleY: number;
  shear: number;
} {
  const [a, b, c, d] = l;
  const det = a * d - b * c;
  const sign = det < 0 ? -1 : 1;
  const a2 = sign * a;
  const b2 = sign * b;
  const scaleX = Math.hypot(a2, b2);
  if (scaleX === 0) return { angleDeg: 0, scaleX: 0, scaleY: 0, shear: 0 };
  let angleDeg = (Math.atan2(b2, a2) * 180) / Math.PI;
  // A mirror that reads as a vertical flip turns 180° less (engine ADR 192).
  if (sign < 0 && Math.abs(angleDeg) > 90 + 1e-3)
    angleDeg += angleDeg > 0 ? -180 : 180;
  return {
    angleDeg,
    scaleX,
    scaleY: (sign * det) / scaleX,
    shear: (a2 * c + b2 * d) / (scaleX * scaleX),
  };
}

/** `m ∘ n` of two linear parts (`n` first): helpers' compose, with no
 *  translation. */
function composeLinear(m: Linear, n: Linear): Linear {
  const [a, b, c, d] = compose([...m, 0, 0], [...n, 0, 0]);
  return [a, b, c, d];
}

const STEP = Math.PI / 12; // Shift's 15°

/** The angle a rotate drag turns by, radians (the engine's: between the
 *  rays from the pivot to the press and to the pointer). */
export function rotateBy(s: PivotSession, delta: Vec, shift: boolean): number {
  const now: Vec = [s.anchor[0] + delta[0], s.anchor[1] + delta[1]];
  let theta =
    Math.atan2(now[1] - s.pivot[1], now[0] - s.pivot[0]) -
    Math.atan2(s.anchor[1] - s.pivot[1], s.anchor[0] - s.pivot[0]);
  if (shift) theta = Math.round(theta / STEP) * STEP;
  return theta;
}

/** The per-axis factors a scale drag scales by (the engine's: the
 *  pointer's offset from the pivot over the press's, in the target's own
 *  axes when there is one target; Shift drives both by the dominant). */
export function scaleBy(
  s: PivotSession,
  delta: Vec,
  shift: boolean,
): [number, number] {
  const [fa, fb, fc, fd] = s.single ? s.linear : ([1, 0, 0, 1] as const);
  const det = fa * fd - fb * fc;
  const into = (x: number, y: number): [number, number] =>
    Math.abs(det) < 1e-9
      ? [x, y]
      : [(fd * x - fc * y) / det, (fa * y - fb * x) / det];
  const held = into(s.anchor[0] - s.pivot[0], s.anchor[1] - s.pivot[1]);
  const now = into(
    s.anchor[0] + delta[0] - s.pivot[0],
    s.anchor[1] + delta[1] - s.pivot[1],
  );
  const reach = Math.hypot(held[0], held[1]);
  const ratio = (n: number, h: number) =>
    Math.abs(h) <= 1e-3 * reach ? 1 : n / h;
  const sx = ratio(now[0], held[0]);
  const sy = ratio(now[1], held[1]);
  if (!shift) return [sx, sy];
  const dom = Math.abs(Math.abs(sx) - 1) > Math.abs(Math.abs(sy) - 1) ? sx : sy;
  return [dom, dom];
}

/** The shear factor a shear drag slants by (the engine's, along x: the
 *  pointer's x travel over the press's height above the pivot). */
export function shearBy(s: PivotSession, delta: Vec, shift: boolean): number {
  const lever = s.anchor[1] - s.pivot[1];
  if (Math.abs(lever) < 1e-3) return 0;
  let k = delta[0] / lever;
  if (shift) k = Math.tan(Math.round(Math.atan(k) / STEP) * STEP);
  return k;
}

/** Degrees, to one decimal, in (−180, 180]. */
function degrees(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  const r = Math.round(d * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

/** The before and after of a drag at `delta`: degrees for a rotate or a
 *  shear, a width and height for a scale. */
export function pivotChange(
  s: PivotSession,
  delta: Vec,
  shift: boolean,
):
  | { kind: "rotate" | "shear"; before: number; after: number }
  | { kind: "scale"; before: Vec; after: Vec } {
  switch (s.kind) {
    case "rotate": {
      const t = rotateBy(s, delta, shift);
      const r: Linear = [Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t)];
      return {
        kind: "rotate",
        before: degrees(decomposeLinear(s.linear).angleDeg),
        after: degrees(decomposeLinear(composeLinear(r, s.linear)).angleDeg),
      };
    }
    case "shear": {
      const k = shearBy(s, delta, shift);
      const skew = (l: Linear) =>
        degrees((Math.atan(decomposeLinear(l).shear) * 180) / Math.PI);
      return {
        kind: "shear",
        before: skew(s.linear),
        after: skew(composeLinear([1, 0, k, 1], s.linear)),
      };
    }
    case "scale": {
      const [sx, sy] = scaleBy(s, delta, shift);
      return {
        kind: "scale",
        before: s.size,
        after: [s.size[0] * Math.abs(sx), s.size[1] * Math.abs(sy)],
      };
    }
  }
}
