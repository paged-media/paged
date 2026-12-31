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

// ALONG A PATH: how long an anchor run is, and the point and the direction at
// a length along it.
//
// Page space has y down, so `tangentDeg` is `atan2(dy, dx)` in degrees: 0°
// points right, +90° down the page. A cubic has no closed-form length, so a
// segment is measured by samples; a straight one is a single chord, exact.
//
// The engine measures a path along its curve with `paged_geom::trim`
// (`run_length`, `point_along`). This is that measure's TypeScript twin, for
// the Width tool, whose preview cannot wait for the engine on a drag. One
// engine-written fixture pins them (`paged-vector-fx/tests/it/ts_twins.rs`,
// `test/vector-fx-parity.spec.ts`), to 2e-3 of a run's length.

import type { AnchorTriple, Vec2 } from "./types";

const DEG = 180 / Math.PI;

/** One point of the flattened arc-length table. */
export interface PathStation {
  point: Vec2;
  /** Cumulative arc length from the run's start. */
  s: number;
}

/** A flattened path with its cumulative arc length — build it once,
 *  query it many times. */
export interface PathMetric {
  stations: PathStation[];
  /** Total flattened length. Zero for a degenerate run. */
  length: number;
  closed: boolean;
}

/** A point ON the path plus the direction the path is going there. */
export interface PathPoint {
  point: Vec2;
  /** Degrees, y-down: 0 = right, +90 = DOWN the page. */
  tangentDeg: number;
  /** Arc length from the start. */
  s: number;
  /** `s / length` — 0 at the start, 1 at the end. */
  u: number;
}

const isCollapsed = (a: Vec2, b: Vec2): boolean =>
  a[0] === b[0] && a[1] === b[1];

/**
 * Flatten an anchor run and accumulate its arc length. `close` walks the
 * closing segment from the last anchor back to the first.
 *
 * A run of fewer than two anchors yields a single station and a length
 * of 0 — a caller then gets that one point back for every fraction,
 * which is the honest degenerate answer (no throw).
 */
export function measureAnchorRun(
  anchors: readonly AnchorTriple[],
  options?: { close?: boolean; samplesPerSegment?: number },
): PathMetric {
  const closed = options?.close ?? false;
  const samples = Math.max(1, Math.round(options?.samplesPerSegment ?? 24));
  const n = anchors.length;
  if (n === 0) {
    return { stations: [{ point: [0, 0], s: 0 }], length: 0, closed };
  }
  const stations: PathStation[] = [
    { point: [anchors[0].anchor[0], anchors[0].anchor[1]], s: 0 },
  ];
  let s = 0;
  const push = (p: Vec2) => {
    const prev = stations[stations.length - 1].point;
    s += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    stations.push({ point: [p[0], p[1]], s });
  };
  const segmentCount = closed ? n : n - 1;
  for (let i = 0; i < segmentCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    if (isCollapsed(a.right, a.anchor) && isCollapsed(b.left, b.anchor)) {
      push(b.anchor);
      continue;
    }
    for (let k = 1; k <= samples; k++) {
      const t = k / samples;
      const u = 1 - t;
      const w0 = u * u * u;
      const w1 = 3 * u * u * t;
      const w2 = 3 * u * t * t;
      const w3 = t * t * t;
      push([
        w0 * a.anchor[0] + w1 * a.right[0] + w2 * b.left[0] + w3 * b.anchor[0],
        w0 * a.anchor[1] + w1 * a.right[1] + w2 * b.left[1] + w3 * b.anchor[1],
      ]);
    }
  }
  return { stations, length: s, closed };
}

/** The tangent direction between two stations, in degrees (y-down). */
function tangentBetween(a: Vec2, b: Vec2): number {
  return Math.atan2(b[1] - a[1], b[0] - a[0]) * DEG;
}

/**
 * The point (and tangent) at ABSOLUTE arc length `s`. `s` is clamped to
 * `[0, length]` — a caller that wants "past the end" dropped must test
 * for it, because silently wrapping would be a different feature.
 *
 * A degenerate metric (length 0) answers its single point with a 0°
 * tangent.
 *
 * THE TANGENT IS NEVER TAKEN FROM A ZERO-LENGTH SEGMENT. A repeated
 * point (a doubled anchor, or a closed path whose last anchor sits on
 * its first) flattens to a segment with no direction — `atan2(0, 0)` is
 * 0°, which is a direction, and the wrong one. The search below already
 * walks PAST such a segment everywhere except at the very end of the
 * path, where there is nothing after it to walk to; there it steps BACK
 * to the last segment that has length. So the tangent at the end of a
 * path is the direction the path ARRIVES in, as the tangent at the start
 * is the direction it LEAVES in.
 */
export function pointAtLength(metric: PathMetric, s: number): PathPoint {
  const stations = metric.stations;
  if (stations.length < 2 || !(metric.length > 0)) {
    return { point: [...stations[0].point] as Vec2, tangentDeg: 0, s: 0, u: 0 };
  }
  const want = Math.min(metric.length, Math.max(0, Number.isFinite(s) ? s : 0));
  // Binary search for the segment containing `want`: the LAST station
  // at or before it, and the one after.
  let lo = 0;
  let hi = stations.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (stations[mid].s <= want) lo = mid;
    else hi = mid;
  }
  // Only at `want === length` can that segment be empty (every station
  // from `lo` on is at the end). Step back to one with length; there is
  // one, because the path has length.
  while (lo > 0 && !(stations[hi].s - stations[lo].s > 0)) {
    lo--;
    hi--;
  }
  const a = stations[lo];
  const b = stations[hi];
  const span = b.s - a.s;
  const t = span > 0 ? (want - a.s) / span : 0;
  return {
    // At the far station the point is that station, not `a + (b − a)`,
    // which need not round back to `b`: the end of a path is exact.
    point:
      t === 1
        ? [b.point[0], b.point[1]]
        : [
            a.point[0] + (b.point[0] - a.point[0]) * t,
            a.point[1] + (b.point[1] - a.point[1]) * t,
          ],
    tangentDeg: tangentBetween(a.point, b.point),
    s: want,
    u: want / metric.length,
  };
}

/** The point at FRACTION `u` of the total length. */
export function pointAtFraction(metric: PathMetric, u: number): PathPoint {
  return pointAtLength(metric, (Number.isFinite(u) ? u : 0) * metric.length);
}

/** Handles and neighbours nearer than this give no direction. */
const STILL = 1e-9;

/**
 * The stroke's tangent angle (radians) at anchor `index` of a committed
 * run. A smooth (Catmull-Rom-fitted) anchor carries its true tangent in
 * the handles — the `left → right` chord; a corner anchor (collapsed
 * handles) falls back to the neighbor central difference (wrapping when
 * `closed`, one-sided at open endpoints). A degenerate run answers 0.
 */
export function anchorTangentAngle(
  anchors: readonly AnchorTriple[],
  index: number,
  closed = false,
): number {
  const a = anchors[index];
  if (!a) return 0;
  const hx = a.right[0] - a.left[0];
  const hy = a.right[1] - a.left[1];
  if (Math.hypot(hx, hy) > STILL) return Math.atan2(hy, hx);
  const n = anchors.length;
  if (n < 2) return 0;
  const prev =
    index > 0 ? anchors[index - 1] : closed ? anchors[n - 1] : anchors[index];
  const next =
    index < n - 1 ? anchors[index + 1] : closed ? anchors[0] : anchors[index];
  const dx = next.anchor[0] - prev.anchor[0];
  const dy = next.anchor[1] - prev.anchor[1];
  if (Math.hypot(dx, dy) <= STILL) return 0;
  return Math.atan2(dy, dx);
}
