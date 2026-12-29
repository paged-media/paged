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

// Editor-ops — the Ellipse tool's gesture handler (W2.6).
//
// Drag → a live ellipse-outline rubber-band (sampled as a closed
// polyline, since the tool-preview overlay draws rects and polylines
// but has no ellipse primitive) → ONE `insertOval { pageId, bounds }`
// Mutation on pointer-up (the engine creates an Oval inscribed in the
// bounds). The press is every drawing tool's (`./draw-press`): both corners
// in the START page's space, snapped, a single mutation on release,
// mutateAndSelect, Escape cancels mid-drag, a spring-load suspend keeps
// the gesture.
//
// Modifiers (gestures.md DR-02/DR-03, shared with the Polygon tool):
//   Shift → constrain bounds to a circle (square bounds, DR-02)
//   Alt   → draw from the centre (start point is the centre, DR-03)
// resolved per sample by `drawBoundsFor` (no latched constraint).
//
// As the Ellipse FRAME tool (Direct Layout 09.29) the drag keeps the frame
// options' ratio, and the oval carries their fitting rule
// (`./frame-options`).

import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
} from "@paged-media/shell";

import {
  createDrawPress,
  drawnBox,
  sizeOf,
  type DrawSample,
} from "./draw-press";
import { frameFitting, withFrameFitting } from "./frame-options";
import {
  mutateAndSelect,
  mutateGraphicAndSelect,
  type Bounds,
  type DrawHandlerOptions,
} from "./shared";

const MIN_SIZE_PT = 1;
/** Vertices in the ellipse-outline preview. 48 reads as a smooth curve
 *  at any practical drag size without flooding the overlay SVG. */
const PREVIEW_SAMPLES = 48;

/** Sample the ellipse inscribed in `[top,left,bottom,right]` as a ring
 *  of page-local points (closed by the overlay's `close` flag). */
function ellipsePreviewPoints(bounds: Bounds): [number, number][] {
  const [top, left, bottom, right] = bounds;
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const rx = (right - left) / 2;
  const ry = (bottom - top) / 2;
  const points: [number, number][] = [];
  for (let i = 0; i < PREVIEW_SAMPLES; i++) {
    const t = (i / PREVIEW_SAMPLES) * Math.PI * 2;
    points.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return points;
}

export function createEllipseHandler(
  options: DrawHandlerOptions = {},
): GestureHandler {
  const commit = options.frame ? mutateAndSelect : mutateGraphicAndSelect;
  let paged: PagedEditor | null = null;

  const boxOf = (sample: DrawSample): Bounds =>
    drawnBox(sample, options.frame ? paged : null);
  const press = createDrawPress({
    paged: () => paged,
    shape: (sample) => ({
      pageId: sample.pageId,
      points: ellipsePreviewPoints(boxOf(sample)),
      close: true,
    }),
    size: (sample) => sizeOf(boxOf(sample)),
  });

  return {
    onActivate(p) {
      paged = p;
    },
    onDeactivate(reason) {
      if (reason === "suspend") press.hide();
      else press.cancel();
    },
    onPointerDown: (e: CanvasPointerEvent) => void press.down(e),
    onPointerMove: (e: CanvasPointerEvent) => press.move(e),
    async onPointerUp(e: CanvasPointerEvent) {
      const fitting =
        options.frame && paged ? frameFitting(paged.toolSettings) : null;
      const sample = await press.up(e);
      // A click (no real drag) creates nothing — InDesign opens an
      // options dialog there; that's a follow-up (matches Rectangle).
      if (!sample || !paged) return;
      const bounds = boxOf(sample);
      const [top, left, bottom, right] = bounds;
      if (bottom - top < MIN_SIZE_PT || right - left < MIN_SIZE_PT) return;
      void commit(
        paged,
        withFrameFitting(
          [{ op: "insertOval", args: { pageId: sample.pageId, bounds } }],
          fitting,
          "oval",
        ),
        "insertOval",
      );
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") press.cancel();
      else press.key(e);
    },
  };
}
