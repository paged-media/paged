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

// Document-space page layout helpers.
//
// Every page sits at its place on the canvas (engine ADR 1011,
// `DocumentHandle.pageOriginsPt`): where somebody put it (an artboard),
// else beside the pages of its spread, the spreads in one column. All coordinates are in points (pt), the IDML unit. The camera
// transform maps these to viewport (CSS) pixels.

import type { Camera } from "@paged-media/client";
// Deep imports: the worker reads this module, and the shell barrel pulls in React.
import {
  boxAround,
  layoutPageRects,
  spreadRectOnCanvas,
  type ShellPageRect,
} from "@paged-media/shell/page-layout";
import { clampScale } from "@paged-media/shell/state/zoom-range";

// The layout itself is the shell's, whose rulers and overlays read it too.
export { layoutPageRects as layoutPages };
export type PageRect = ShellPageRect;

/**
 * Total bounding box of all pages in document space. Used by
 * fit-to-document and to constrain pan bounds.
 */
export function documentBounds(rects: ReadonlyArray<PageRect>): PageRect {
  return boxAround(rects) ?? { x: 0, y: 0, w: 0, h: 0 };
}

/**
 * What a document opens on: its first spread (UX audit F-32, with the page
 * indicator on 1; page 1 alone in a document with facing pages), not the
 * whole document, which on a long document is a strip of slivers at a few
 * percent.
 */
export function openingView(rects: ReadonlyArray<PageRect>): PageRect {
  return spreadRectOnCanvas(rects, 0) ?? { x: 0, y: 0, w: 0, h: 0 };
}

/**
 * Camera that fits `rect` (document space) into a viewport of the
 * given pixel size, with a margin. Centres the rect in the viewport.
 * Used for fit-to-document on load and fit-to-page on navigator click.
 * The scale is held inside the one zoom range (ADR 246, ADR 1201 D-12):
 * a fit that would need less than 5 % stops at 5 %, centred.
 */
export function fitCamera(
  viewportWidthPx: number,
  viewportHeightPx: number,
  rect: PageRect,
  marginPx = 40,
  rotation = 0,
): Camera {
  if (rect.w <= 0 || rect.h <= 0) {
    return { scale: 1, tx: 0, ty: 0, rotation };
  }
  // v77 (editor ADR 287) — in a turned view the rect's turned box fits.
  const c = Math.abs(Math.cos(rotation));
  const s = Math.abs(Math.sin(rotation));
  const w = rect.w * c + rect.h * s;
  const h = rect.w * s + rect.h * c;
  const scaleX = (viewportWidthPx - 2 * marginPx) / w;
  const scaleY = (viewportHeightPx - 2 * marginPx) / h;
  const scale = clampScale(Math.min(scaleX, scaleY));
  // The rect's centre lands on the viewport's.
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const tx = viewportWidthPx / 2 - scale * (cos * cx - sin * cy);
  const ty = viewportHeightPx / 2 - scale * (sin * cx + cos * cy);
  return { scale, tx, ty, rotation };
}

/** The margin around the page a phone opens on, and the least of the
 *  screen's width that page may take when it is shown whole. */
const PHONE_MARGIN_PX = 20;
const PHONE_WHOLE_MIN = 0.4;

/** A text's pages: the margin beside them, and the size of paper on a screen
 *  of 96 pixels to the inch. */
const TEXT_MARGIN_PX = 24;
const TEXT_SCALE = 96 / 72;

/**
 * The camera a document opens with: its first spread whole. On a phone the
 * form and the bars leave the canvas little height, and a tall page shown
 * whole there is a stamp nobody can read or tap: it opens as wide as the
 * screen instead, from its top. One that is read and written from top to
 * bottom (`text`) opens at the top too, as large as it is on paper where the
 * window is wide enough.
 */
export function openingCamera(
  viewportWidthPx: number,
  viewportHeightPx: number,
  rects: ReadonlyArray<PageRect>,
  { phone = false, text = false }: { phone?: boolean; text?: boolean } = {},
): Camera {
  const rect = openingView(rects);
  if (text && !phone && rect.w > 0) {
    const room = (viewportWidthPx - 2 * TEXT_MARGIN_PX) / rect.w;
    const scale = clampScale(Math.min(room, TEXT_SCALE));
    return {
      scale,
      tx: viewportWidthPx / 2 - scale * (rect.x + rect.w / 2),
      ty: TEXT_MARGIN_PX - scale * rect.y,
      rotation: 0,
    };
  }
  if (!phone) return fitCamera(viewportWidthPx, viewportHeightPx, rect);
  const whole = fitCamera(
    viewportWidthPx,
    viewportHeightPx,
    rect,
    PHONE_MARGIN_PX,
  );
  if (rect.w * whole.scale >= viewportWidthPx * PHONE_WHOLE_MIN) return whole;
  const scale = clampScale((viewportWidthPx - 2 * PHONE_MARGIN_PX) / rect.w);
  return {
    scale,
    tx: viewportWidthPx / 2 - scale * (rect.x + rect.w / 2),
    ty: PHONE_MARGIN_PX - scale * rect.y,
    rotation: 0,
  };
}

/**
 * Apply a zoom-to-cursor zoom delta. `factor > 1` zooms in. The result
 * stays inside the one zoom range (ADR 246, ADR 1201 D-12) for every
 * caller, so a zoom that runs into a limit stops there about the cursor
 * rather than being clamped later about the viewport's centre.
 *
 * @param _bounds Ignored. Callers once passed bounds of their own (the
 *   Zoom tool's click passed 0.01 and 64); the one range replaced them,
 *   and the argument goes when the last caller drops it.
 */
export function zoomAt(
  cam: Camera,
  cursorViewportX: number,
  cursorViewportY: number,
  factor: number,
  ..._bounds: number[]
): Camera {
  const newScale = clampScale(cam.scale * factor);
  if (newScale === cam.scale) return cam;
  // Keep the document point under the cursor stationary.
  const docX = (cursorViewportX - cam.tx) / cam.scale;
  const docY = (cursorViewportY - cam.ty) / cam.scale;
  return {
    scale: newScale,
    tx: cursorViewportX - docX * newScale,
    ty: cursorViewportY - docY * newScale,
  };
}
