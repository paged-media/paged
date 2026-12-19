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

// The crop sheet's maths (the brief's 14.04; engine ADR 1399): a picture
// placed in its frame by a zoom and an offset. The zoom is the picture's
// scale against the scale at which it just covers the frame (100 %), the
// engine's measure for the template's bounds; the offset moves it from the
// centre of the frame, in points of the frame's own space. Upright
// placements only, as a template's picture is placed. Pure.

/** `[a, b, c, d, e, f]`: the picture's pixels into the frame's space. */
export type Matrix = readonly [number, number, number, number, number, number];

export interface CropGeometry {
  /** The frame in its own space: `[top, left, bottom, right]`. */
  readonly frame: readonly [number, number, number, number];
  /** The picture's size in pixels. */
  readonly pixels: readonly [number, number];
}

export interface CropDraft {
  /** Percent of the scale that covers the frame. */
  readonly zoom: number;
  /** From the centre, in points. */
  readonly dx: number;
  readonly dy: number;
}

export interface ZoomBounds {
  readonly min: number;
  readonly max: number;
}

/** What a template that sets no bounds allows. */
export const DEFAULT_ZOOM: ZoomBounds = { min: 100, max: 400 };

const size = (g: CropGeometry) => ({
  w: g.frame[3] - g.frame[1],
  h: g.frame[2] - g.frame[0],
});

/** The scale at which the picture just covers the frame. */
export function fillScale(g: CropGeometry): number {
  const { w, h } = size(g);
  const [pw, ph] = g.pixels;
  if (pw <= 0 || ph <= 0) return 1;
  return Math.max(w / pw, h / ph);
}

/** The transform that places the picture at `d`. */
export function transformOf(g: CropGeometry, d: CropDraft): Matrix {
  const { w, h } = size(g);
  const s = (fillScale(g) * d.zoom) / 100;
  const pw = g.pixels[0] * s;
  const ph = g.pixels[1] * s;
  return [
    s,
    0,
    0,
    s,
    g.frame[1] + (w - pw) / 2 + d.dx,
    g.frame[0] + (h - ph) / 2 + d.dy,
  ];
}

/** Where the transform `m` places the picture. */
export function draftOf(g: CropGeometry, m: Matrix | null): CropDraft {
  if (!m) return { zoom: 100, dx: 0, dy: 0 };
  const { w, h } = size(g);
  const s = Math.hypot(m[0], m[1]) || fillScale(g);
  const pw = g.pixels[0] * s;
  const ph = g.pixels[1] * s;
  return {
    zoom: (100 * s) / fillScale(g),
    dx: m[4] - (g.frame[1] + (w - pw) / 2),
    dy: m[5] - (g.frame[0] + (h - ph) / 2),
  };
}

/** `d` within the bounds, and moved no further than keeps the frame
 *  covered (when the picture is at least as large as the frame). */
export function clampDraft(
  g: CropGeometry,
  d: CropDraft,
  bounds: ZoomBounds = DEFAULT_ZOOM,
): CropDraft {
  const zoom = Math.min(bounds.max, Math.max(bounds.min, d.zoom));
  const { w, h } = size(g);
  const s = (fillScale(g) * zoom) / 100;
  const slackX = Math.max(0, (g.pixels[0] * s - w) / 2);
  const slackY = Math.max(0, (g.pixels[1] * s - h) / 2);
  const clamp = (v: number, slack: number) =>
    Math.min(slack, Math.max(-slack, v));
  return { zoom, dx: clamp(d.dx, slackX), dy: clamp(d.dy, slackY) };
}

export type Direction = "left" | "right" | "up" | "down";

/** `d` moved one step: a hundredth of the frame, a tenth with `big`. */
export function nudge(
  g: CropGeometry,
  d: CropDraft,
  direction: Direction,
  big: boolean,
  bounds: ZoomBounds = DEFAULT_ZOOM,
): CropDraft {
  const { w, h } = size(g);
  const k = big ? 0.1 : 0.01;
  const step = {
    left: [-w * k, 0],
    right: [w * k, 0],
    up: [0, -h * k],
    down: [0, h * k],
  }[direction];
  return clampDraft(
    g,
    { zoom: d.zoom, dx: d.dx + step[0]!, dy: d.dy + step[1]! },
    bounds,
  );
}

/** The resolution the picture prints at with `d`, from what it prints at
 *  now (`ppi` at `zoom`). */
export function ppiAt(
  current: { ppi: number; zoom: number },
  d: CropDraft,
): number {
  return d.zoom > 0 ? (current.ppi * current.zoom) / d.zoom : current.ppi;
}

export const sameDraft = (a: CropDraft, b: CropDraft) =>
  Math.abs(a.zoom - b.zoom) < 0.01 &&
  Math.abs(a.dx - b.dx) < 0.01 &&
  Math.abs(a.dy - b.dy) < 0.01;
