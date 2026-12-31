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

// The repeat tool's math: a drag from the source's centre in, the steered
// settings out. What the copies then look like is the engine's to say.

import type { Vec2 } from "@paged-media/vector-geometry";

/** Which repeat the drag is steering. */
export type RepeatSteerKind = "radial" | "grid" | "mirror";

/** The parameter patch a drag implies. Every field is optional because
 *  each kind steers a different pair; the caller merges what it gets. */
export interface RepeatSteer {
  /** radial — the ring radius, pt. */
  radiusPt?: number;
  /** radial — where the SOURCE sits on the ring, degrees. */
  startDeg?: number;
  /** grid — the gutter added to the source size, pt `[x, y]`
   *  (negative = a real geometric overlap). */
  spacing?: [number, number];
  /** mirror — the axis direction, degrees. */
  angleDeg?: number;
  /** mirror — how far off the source centre the axis sits, pt. */
  offsetPt?: number;
}

/** Modifier state the drag honours. `constrain` is the Shift key: it
 *  snaps the two ANGULAR parameters (radial start, mirror axis) to
 *  {@link CONSTRAIN_STEP_DEG}. There is nothing sensible to snap on the
 *  grid's spacing, so the flag is ignored there rather than pretending. */
export interface RepeatSteerModifiers {
  constrain?: boolean;
}

/** The Shift snap, degrees — InDesign/Illustrator's 45° increment. */
export const CONSTRAIN_STEP_DEG = 45;

/** Below this the drag is treated as "no radius yet" rather than
 *  producing a degenerate ring the size of the pointer jitter. */
export const MIN_RADIUS_PT = 1;

const angleOf = (from: Vec2, to: Vec2): number =>
  (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;

/** Snap an ANGLE to {@link CONSTRAIN_STEP_DEG}. Deliberately NOT
 *  vector-geometry's `constrainAngle`, which snaps a POINT around an
 *  origin and preserves its distance — here the distance is a separate
 *  steered parameter and must not move when Shift goes down. */
export function snapAngleDeg(deg: number, on: boolean | undefined): number {
  if (!on) return deg;
  return Math.round(deg / CONSTRAIN_STEP_DEG) * CONSTRAIN_STEP_DEG;
}

const snap = snapAngleDeg;

/**
 * The parameter patch a drag from `origin` (the SOURCE's centre) to
 * `point` implies.
 *
 *   · **radial** — the pointer places the ring CENTRE. The radius is
 *     the distance and `startDeg` is the direction from that centre
 *     back to the source, so the artwork the user drew never moves.
 *   · **grid** — the pointer places the NEXT cell's centre. The step is
 *     the delta; `spacing` is that step minus the source `size`, so a
 *     drag inside the source's own footprint yields a NEGATIVE spacing,
 *     which is a real overlap.
 *   · **mirror** — the pointer places a point ON the axis, and the axis
 *     runs PERPENDICULAR to the drag: dragging right puts a vertical
 *     axis to the right, which is the handle Illustrator shows.
 */
export function repeatSteer(
  kind: RepeatSteerKind,
  origin: Vec2,
  point: Vec2,
  size: Vec2,
  mods: RepeatSteerModifiers = {},
): RepeatSteer {
  const dx = point[0] - origin[0];
  const dy = point[1] - origin[1];
  const len = Math.hypot(dx, dy);
  if (kind === "radial") {
    if (len < MIN_RADIUS_PT) return { radiusPt: 0 };
    // The pointer is the ring centre; the source sits on the ring at
    // the angle FROM that centre TO the source.
    return {
      radiusPt: len,
      startDeg: snap(angleOf(point, origin), mods.constrain),
    };
  }
  if (kind === "grid") {
    return { spacing: [dx - size[0], dy - size[1]] };
  }
  const axis = snap(angleOf(origin, point) + 90, mods.constrain);
  return { angleDeg: axis, offsetPt: len };
}
