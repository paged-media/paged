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

// The zoom of a sheet that has no page to zoom with: full screen and a
// worksheet. Steps as Excel's, 10 to 400 %.

import { useEffect, useSyncExternalStore, type RefObject } from "react";

export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** The next zoom step from `z` in direction `dir` (+1 in, -1 out). */
export function stepZoom(z: number, dir: 1 | -1): number {
  if (dir > 0)
    return ZOOM_STEPS.find((s) => s > z + 1e-6) ?? ZOOM_STEPS.at(-1)!;
  return [...ZOOM_STEPS].reverse().find((s) => s < z - 1e-6) ?? ZOOM_STEPS[0]!;
}

export interface SheetZoom {
  /** 1 is 100 %. */
  get(): number;
  set(zoom: number): void;
  step(dir: 1 | -1): void;
  subscribe(listener: () => void): () => void;
}

export function sheetZoom(): SheetZoom {
  let zoom = 1;
  const listeners = new Set<() => void>();
  const api: SheetZoom = {
    get: () => zoom,
    set(to) {
      const next = Math.min(4, Math.max(0.1, to));
      if (next === zoom) return;
      zoom = next;
      for (const listener of listeners) listener();
    },
    step: (dir) => api.set(stepZoom(zoom, dir)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return api;
}

export const useZoom = (zoom: SheetZoom): number =>
  useSyncExternalStore(zoom.subscribe, zoom.get);

/** Ctrl or Cmd with the wheel, and a pinch, zoom the sheet and not the page
 *  behind it. A native listener: React's wheel listeners are passive and
 *  cannot prevent. */
export function useWheelZoom(
  ref: RefObject<HTMLElement | null>,
  zoom: SheetZoom,
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      zoom.set(zoom.get() * Math.exp(-e.deltaY / 300));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [ref, zoom]);
}
