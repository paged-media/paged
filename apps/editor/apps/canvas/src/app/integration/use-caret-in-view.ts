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

// The view follows the caret (editor ADR 1262): when a key takes the caret
// out of the window, by typing past its edge, with the arrows, Tab or an undo,
// the page moves just far enough to show it, as in InDesign. A press or a
// scroll on the canvas is the user looking elsewhere: the view stays put until
// the next key.

import { useEffect, useEffectEvent, useRef } from "react";

import {
  docToViewport,
  type Camera,
  type CaretGeometry,
  type SelectionRect,
} from "@paged-media/client";
import {
  isCanvasSurface,
  selectionEnds,
  useContentSelection,
  useEditorKeys,
} from "@paged-media/shell";

import { layoutPages } from "../../ui/layout";
import type { CameraContext, CameraTween, DocumentState } from "./types";

/** How near the caret may come to the window's edge, in px. */
const MARGIN_PX = 32;

/** The camera moved just far enough to show the points in the window of
 *  `size`; `camera` itself when they are in view. Points further apart than
 *  the window show the first. */
export function cameraShowing(
  camera: Camera,
  size: readonly [number, number],
  points: ReadonlyArray<readonly [number, number]>,
): Camera {
  const at = points.map(([x, y]) => docToViewport(camera, x, y));
  const shift = (axis: 0 | 1): number => {
    const room = size[axis];
    const margin = Math.min(MARGIN_PX, room / 4);
    const on = at.map((p) => p[axis]);
    const low = Math.min(...on);
    const high = Math.max(...on);
    if (low < margin) return margin - low;
    if (high > room - margin)
      return Math.max(room - margin - high, margin - low);
    return 0;
  };
  const dx = shift(0);
  const dy = shift(1);
  return dx === 0 && dy === 0
    ? camera
    : { ...camera, tx: camera.tx + dx, ty: camera.ty + dy };
}

export function useCaretInView({
  handle,
  viewportSize,
  setCamera,
  cameraDestination,
}: {
  handle: DocumentState["handle"];
  viewportSize: CameraContext["viewportSize"];
  setCamera: CameraContext["setCamera"];
  cameraDestination: CameraTween["destination"];
}): void {
  const keys = useEditorKeys();
  const { caret, selectionRects, contentSelectionRef } = useContentSelection();

  // Whether the caret's last move was a key's.
  const following = useRef(false);
  useEffect(() => {
    const look = (e: Event) => {
      const target = e.target as Element | null;
      if (isCanvasSurface(target?.closest?.("[data-canvas-surface]") ?? null))
        following.current = false;
    };
    const offs = [
      keys.listen("keydown", () => (following.current = true), true),
      keys.listen("pointerdown", look, true),
      keys.listen("wheel", look, { capture: true, passive: true }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [keys]);

  const follow = useEffectEvent(
    (caretAt: CaretGeometry | null, rects: readonly SelectionRect[]) => {
      const sel = contentSelectionRef.current;
      if (!following.current || !sel || !handle) return;
      const end = movingEnd(
        selectionEnds(sel).focus > sel.start,
        caretAt,
        rects,
      );
      if (!end) return;
      const page = layoutPages(handle.pageSizesPt, handle.pageOriginsPt)[
        handle.pageIds.indexOf(end.pageId)
      ];
      if (!page) return;
      const from = cameraDestination();
      const to = cameraShowing(from, viewportSize, [
        [page.x + end.x, page.y + end.top],
        [page.x + end.x, page.y + end.bottom],
      ]);
      if (to !== from) setCamera(to);
    },
  );
  useEffect(() => {
    follow(caret, selectionRects);
  }, [caret, selectionRects]);
}

/** Where the end of the selection that moves is: the last line's right edge
 *  when it moves forward, else the caret at its start. */
function movingEnd(
  forward: boolean,
  caret: CaretGeometry | null,
  rects: readonly SelectionRect[],
): { pageId: string; x: number; top: number; bottom: number } | null {
  const last = rects[rects.length - 1];
  if (forward && last)
    return {
      pageId: String(last.pageId),
      x: last.leftPt + last.widthPt,
      top: last.topPt,
      bottom: last.topPt + last.heightPt,
    };
  return caret
    ? {
        pageId: String(caret.pageId),
        x: caret.xPt,
        top: caret.topPt,
        bottom: caret.topPt + caret.heightPt,
      }
    : null;
}
