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

// Where the Pages module takes the camera: a page or a spread fitted
// whole, as an explicit navigation (the place it leaves is the editor's
// Back entry, `useAnimatedCamera`), and Previous view, which goes back
// through the editor's location trail exactly as Layout ▸ Go back does.

import {
  useCamera,
  useDocument,
  useNavigationHistoryState,
  type ZoomStrategy,
} from "@paged-media/shell";

import { fitCamera, layoutPages, type PageRect } from "../../../ui/layout";
import { useAnimatedCamera } from "../../../ui/useAnimatedCamera";

/** The rect around `rects` (every edge of every page in it). */
export function unionRect(rects: readonly PageRect[]): PageRect | null {
  if (rects.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export interface PageCamera {
  /** Fit the pages `ids` whole (one page, or a spread's), recorded as a
   *  navigation. False when nothing can be fitted (no viewport yet). */
  fit(ids: readonly string[], strategy: ZoomStrategy): boolean;
  /** Go back to the place the last navigation left. False without one. */
  previousView(): boolean;
  /** Whether Previous view has a place to go back to. */
  canGoBack: boolean;
}

export function usePageCamera(): PageCamera {
  const { handle } = useDocument();
  const { camera, setCamera, peekCamera, peekViewportSize, navigation } =
    useCamera();
  const animate = useAnimatedCamera(camera, setCamera);
  const history = useNavigationHistoryState();
  return {
    fit(ids, strategy) {
      if (!handle) return false;
      const [vw, vh] = peekViewportSize();
      if (vw < 10 || vh < 10) return false;
      const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
      const order = handle.pageIds.map(String);
      const box = unionRect(
        ids
          .map((id) => rects[order.indexOf(id)])
          .filter((r): r is PageRect => r !== undefined),
      );
      if (!box) return false;
      animate(fitCamera(vw, vh, box, 40, peekCamera().rotation ?? 0), {
        arrival: { strategy, pageIds: [...ids] },
      });
      return true;
    },
    previousView() {
      if (navigation.attached()) return navigation.travel(-1) !== null;
      const to = navigation.back(peekCamera());
      if (!to) return false;
      animate(to, { record: false });
      return true;
    },
    canGoBack: history.back > 0,
  };
}
