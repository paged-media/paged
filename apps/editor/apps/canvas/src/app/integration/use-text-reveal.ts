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

import { useEffect } from "react";
import { useContentSelection } from "@paged-media/shell";
import { CanvasClient, type Camera } from "@paged-media/client";
import { cameraCentredOn } from "../../plugins/plugin-pages";
import type {
  CameraContext,
  DocumentState,
  NavigateCamera,
  PagesService,
} from "./types";

export function useTextReveal({
  client,
  handle,
  camera,
  viewportSize,
  pages,
  setContentSelection,
  navigateCamera,
}: {
  client: CanvasClient;
  handle: DocumentState["handle"];
  camera: Camera;
  viewportSize: CameraContext["viewportSize"];
  pages: PagesService;
  setContentSelection: ReturnType<
    typeof useContentSelection
  >["setContentSelection"];
  navigateCamera: NavigateCamera;
}): void {
  // `host.viewport.revealText`: the camera onto where the range is laid
  // out (its first line, at the current zoom or a readable one), then —
  // unless the plugin asked not to — the range as the text selection. Asked
  // not to move, the view stays as it is.
  useEffect(() => {
    pages.setTextReveal(async (range, select, move) => {
      if (!handle) return false;
      const sel = {
        storyId: range.storyId,
        start: range.start,
        end: range.end,
      };
      let at: { pageId: string; xPt: number; yPt: number } | null = null;
      try {
        if (range.end > range.start) {
          const rects = await client.selectionGeometry(sel);
          const first = rects[0];
          if (first) {
            at = {
              pageId: String(first.pageId),
              xPt: first.leftPt + Math.min(first.widthPt, 120) / 2,
              yPt: first.topPt + first.heightPt / 2,
            };
          }
        }
        if (!at) {
          const caret = await client.caretGeometry(sel);
          if (caret) {
            at = {
              pageId: String(caret.pageId),
              xPt: caret.xPt,
              yPt: caret.topPt + caret.heightPt / 2,
            };
          }
        }
      } catch {
        return false; // unknown story, or a range the engine refuses
      }
      if (!at) return false; // not laid out (overset)
      if (!move) {
        if (select) setContentSelection(sel);
        return true;
      }
      const index = handle.pageIds.indexOf(at.pageId);
      const [vw, vh] = viewportSize;
      // Keep the user's zoom unless it is too small to read text at.
      const scale = Math.max(camera.scale, 0.6);
      const cam = cameraCentredOn(
        handle.pageSizesPt,
        handle.pageOriginsPt,
        index,
        at.xPt,
        at.yPt,
        scale,
        vw,
        vh,
      );
      if (!cam) return false;
      navigateCamera(cam, { strategy: "manual", pageIds: [at.pageId] });
      if (select) setContentSelection(sel);
      return true;
    });
    return () => pages.setTextReveal(null);
  }, [
    navigateCamera,
    pages,
    camera.scale,
    client,
    handle,
    setContentSelection,
    viewportSize,
  ]);
}
