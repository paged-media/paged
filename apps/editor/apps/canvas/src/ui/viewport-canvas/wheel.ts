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

// The wheel over the canvas (editor ADR 1260): what one event
// zooms by, and that the browser does nothing else with it.

import { useEffect } from "react";

import { FRAME_SURFACE_ATTR } from "@paged-media/shell";

/** One wheel "line" (DOM_DELTA_LINE) in CSS pixels — Firefox's mouse
 *  wheel reports lines; the others report pixels. */
const WHEEL_LINE_PX = 16;

/** A wheel event's unit in px: a line, a page (the viewport's height), or
 *  the pixel itself. */
export const wheelUnit = (deltaMode: number, pageHeight: number): number =>
  deltaMode === 1 ? WHEEL_LINE_PX : deltaMode === 2 ? pageHeight : 1;

/** What a click with the Zoom tool, and one notch of a mouse wheel, zoom
 *  by. */
export const ZOOM_STEP = 1.25;
const ZOOM_PER_PX = 0.005;

/** The factor a zooming wheel event of `deltaY` px zooms by. A pinch comes
 *  as many small deltas and zooms with the fingers; a mouse wheel's notch is
 *  one large one and zooms by a single step. */
export const wheelZoom = (deltaY: number): number =>
  Math.min(ZOOM_STEP, Math.max(1 / ZOOM_STEP, Math.exp(-deltaY * ZOOM_PER_PX)));

/** Keep a wheel or a pinch over the canvas from the browser, which would
 *  zoom the whole page or go back in its history. React listens passively,
 *  so this is the canvas's own listener. A surface inside a frame scrolls
 *  itself; its pinch is still not the browser's. */
export function useWheelOwned(
  wrapperRef: React.RefObject<HTMLDivElement | null>,
): void {
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const own = (e: WheelEvent) => {
      const surface =
        e.target instanceof Element &&
        e.target.closest(`[${FRAME_SURFACE_ATTR}]`);
      if (!surface || e.ctrlKey) e.preventDefault();
    };
    wrapper.addEventListener("wheel", own, { passive: false });
    return () => wrapper.removeEventListener("wheel", own);
  }, [wrapperRef]);
}
