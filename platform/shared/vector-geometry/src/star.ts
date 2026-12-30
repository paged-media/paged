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

// STAR and POLYGON — the parametric geometry, one implementation
// (PM-0017) of the engine's live polygon (`paged_model::live_shape`) for
// TypeScript: the host Polygon tool and live-shape widgets, the host's
// Insert star, the Shaper and the image module's vector shapes all draw
// their points here. Pure; page-space pt, angles in DEGREES from +x toward
// +y (y down), what the tools and the typed commands speak.
//
// A STAR is Illustrator's: `points` tips on Radius 1, `points` valleys on
// Radius 2 between them, the first tip straight UP from the centre at
// rotation 0. Either radius may be the larger one — Illustrator lets the
// user drag Radius 2 past Radius 1 — so neither is called "outer".

import type { AnchorTable, AnchorTriple, Vec2, Vec2Mut } from "./types";

const corner = (x: number, y: number): AnchorTriple => ({
  anchor: [x, y],
  left: [x, y],
  right: [x, y],
});

/** `count` points evenly round `(cx, cy)`, the first at `baseRad`, each on
 *  the radius `radiusAt(i)`: every star and polygon here is one of these. */
function radialPoints(
  cx: number,
  cy: number,
  count: number,
  baseRad: number,
  radiusAt: (i: number) => number,
): Vec2Mut[] {
  const out: Vec2Mut[] = [];
  for (let i = 0; i < count; i++) {
    const a = baseRad + (i * 2 * Math.PI) / count;
    const r = radiusAt(i);
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

const closed = (points: readonly Vec2[]): AnchorTable => ({
  anchors: points.map(([x, y]) => corner(x, y)),
  subpathStarts: [0],
  subpathOpen: [false],
});

/** The engine's live polygon on the unit circle
 *  (`paged_model::live_shape::unit_polygon`): `sides` points, the first at
 *  twelve o'clock, clockwise on a y-down page; with `starInset` > 0 (percent)
 *  a star's inner points at `1 - inset / 100` between them. The caller
 *  clamps `sides` and `starInset` as the engine does. */
export function unitLivePolygon(sides: number, starInset: number): Vec2Mut[] {
  const star = starInset > 0;
  const inner = 1 - starInset / 100;
  return radialPoints(0, 0, star ? sides * 2 : sides, -Math.PI / 2, (i) =>
    star && i % 2 === 1 ? inner : 1,
  );
}

/** Illustrator's star point count range. */
export const STAR_MIN_POINTS = 3;
export const STAR_MAX_POINTS = 1000;

export interface StarSpec {
  cx: number;
  cy: number;
  /** pt — the tips. */
  radius1: number;
  /** pt — the valleys between them. */
  radius2: number;
  /** Tips, clamped to 3…1000. */
  points: number;
  /** Degrees; 0 = the first tip straight up. */
  rotationDeg?: number;
}

/** The star's corners, tip first (2·points); none for degenerate input (a
 *  non-finite value, both radii 0). */
export function starAnchors(spec: StarSpec): AnchorTriple[] {
  const { cx, cy } = spec;
  const r1 = Math.abs(spec.radius1);
  const r2 = Math.abs(spec.radius2);
  const finite = [cx, cy, r1, r2, spec.points].every(Number.isFinite);
  if (!finite || (r1 === 0 && r2 === 0)) return [];
  const n = Math.round(
    Math.min(STAR_MAX_POINTS, Math.max(STAR_MIN_POINTS, spec.points)),
  );
  const base = ((spec.rotationDeg ?? 0) - 90) * (Math.PI / 180);
  return radialPoints(cx, cy, 2 * n, base, (i) => (i % 2 === 0 ? r1 : r2)).map(
    ([x, y]) => corner(x, y),
  );
}

/** The star as one CLOSED contour of 2·points corners, tip first.
 *  Degenerate input (a non-finite value, both radii 0) is an empty
 *  table. */
export function starPath(spec: StarSpec): AnchorTable {
  const anchors = starAnchors(spec);
  return anchors.length === 0
    ? { anchors: [], subpathStarts: [], subpathOpen: [] }
    : { anchors, subpathStarts: [0], subpathOpen: [false] };
}

/** The corners of a regular polygon (`sides` on `radius`, first corner up
 *  at rotation 0). */
export function polygonAnchors(
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  rotationDeg = 0,
): AnchorTriple[] {
  const n = Math.max(3, Math.round(sides));
  const base = (rotationDeg - 90) * (Math.PI / 180);
  return radialPoints(cx, cy, n, base, () => radius).map(([x, y]) =>
    corner(x, y),
  );
}

/** A regular polygon (`sides` corners on `radius`, first corner up) —
 *  the Shaper's polygon and a star whose radii are equal halved. */
export function regularPolygonPath(
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  rotationDeg = 0,
): AnchorTable {
  return closed(
    polygonAnchors(cx, cy, radius, sides, rotationDeg).map((a) => a.anchor),
  );
}

// ---------------------------------------------------------- star insert
//
// THE STAR INSERT — Illustrator's Star (Radius 1, Radius 2, points,
// rotation) as the wire an insert writes; the editor's `paged.insert.star`
// builds through it. A star the engine can draw itself is written LIVE
// (engine ADR 1047): the plain polygon on Radius 1, then its
// `frameShapeSides` and `frameShapeStarInset`, so the Transform panel's
// Shape section and the on-canvas widgets edit it later. That needs an
// UPRIGHT star (the engine's points start at twelve o'clock) whose Radius 2
// is the smaller one (its inset is `1 - Radius 2 / Radius 1`, at most
// 99 %). Anything else (turned, Radius 2 larger, an inset past the ceiling)
// is the plain closed path of 2 x points corners.

/** The engine's star-inset ceiling (engine ADR 1047, percent). */
export const MAX_LIVE_STAR_INSET = 99;

/** Complete star parameters (an insert's payload, read). */
export interface StarParams extends StarSpec {
  rotationDeg: number;
}

/** One corner anchor (handles collapsed onto the point). */
export type StarAnchor = AnchorTriple;

/** Illustrator's Star dialog defaults (Radius 1 50 pt, Radius 2 25 pt, 5
 *  points) at the page's top-left third. */
export const STAR_DEFAULTS: StarParams = {
  cx: 200,
  cy: 200,
  radius1: 50,
  radius2: 25,
  points: 5,
  rotationDeg: 0,
};

const num = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

/** A payload as complete star parameters: unreadable fields are the
 *  defaults, radii are magnitudes, the point count is whole and in range. */
export function starParamsFrom(
  payload?: Record<string, unknown> | null,
  defaults: StarParams = STAR_DEFAULTS,
): StarParams {
  return {
    cx: num(payload?.cx, defaults.cx),
    cy: num(payload?.cy, defaults.cy),
    radius1: Math.abs(num(payload?.radius1, defaults.radius1)),
    radius2: Math.abs(num(payload?.radius2, defaults.radius2)),
    points: Math.min(
      STAR_MAX_POINTS,
      Math.max(
        STAR_MIN_POINTS,
        Math.round(num(payload?.points, defaults.points)),
      ),
    ),
    rotationDeg: num(payload?.rotationDeg, defaults.rotationDeg),
  };
}

/** The star-inset (percent, two decimals) of a live star, or null when the
 *  engine's live star cannot be this one. */
export function liveStarInset(p: StarParams): number | null {
  const turned = ((p.rotationDeg % 360) + 360) % 360 !== 0;
  if (turned || !(p.radius1 > 0) || !(p.radius2 < p.radius1)) return null;
  const inset = Math.round((1 - p.radius2 / p.radius1) * 1e4) / 100;
  return inset > MAX_LIVE_STAR_INSET ? null : inset;
}

const insertPath = (pageId: string, anchors: readonly StarAnchor[]) => ({
  op: "insertPath" as const,
  args: { pageId, anchors, open: false },
});

/**
 * The LIVE star, or null when the engine's live star cannot be this one
 * (`liveStarInset`): the engine's polygon on Radius 1, its points and its
 * inset (`insertPolygon`, engine ADR 1529).
 */
export function liveStarMutationFor(pageId: string, p: StarParams) {
  const inset = liveStarInset(p);
  if (inset === null) return null;
  const { cx, cy, radius1: r, points } = p;
  const bounds: [number, number, number, number] = [
    cy - r,
    cx - r,
    cy + r,
    cx + r,
  ];
  return {
    op: "insertPolygon" as const,
    args: { pageId, bounds, sides: points, starInset: inset },
  };
}

/** The star as the mutation an insert sends: live where the engine draws
 *  it, else the plain closed path; null for a degenerate star. */
export function starMutationFor(pageId: string, p: StarParams) {
  const live = liveStarMutationFor(pageId, p);
  if (live) return live;
  const anchors = starAnchors(p);
  return anchors.length < 3 ? null : insertPath(pageId, anchors);
}
