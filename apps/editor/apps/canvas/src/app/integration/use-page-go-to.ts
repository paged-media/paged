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

import { useEffect, useEffectEvent } from "react";
import { CanvasClient } from "@paged-media/client";
import { cameraForPage, settledViewportSize } from "../../plugins/plugin-pages";
import type {
  CameraContext,
  DocumentState,
  NavigateCamera,
  PagesService,
} from "./types";

export function usePageGoTo({
  client,
  peekViewportSize,
  handle,
  pages,
  navigateCamera,
}: {
  client: CanvasClient;
  peekViewportSize: CameraContext["peekViewportSize"];
  handle: DocumentState["handle"];
  pages: PagesService;
  navigateCamera: NavigateCamera;
}): void {
  // v70 — `host.viewport.goToPage`: the page by id, fitted whole or by
  // width, with the navigator's animation.
  //
  // A plugin calls this straight after the mutation that made or moved the
  // page, before React has re-rendered with the new handle. The closure's
  // handle then holds the page at its OLD index (paged.slide's new slide
  // sat after its template page, not where it was moved), and the camera
  // went to whatever page now occupies that slot. So the order is taken
  // from the engine, and the camera waits for the handle that agrees.
  const currentPageHandle = useEffectEvent(() => handle);
  useEffect(() => {
    pages.setPageGoTo(async (pageId, fit) => {
      let order: string[];
      try {
        order = (await client.collection<{ selfId: string }>("pages")).map(
          (p) => p.selfId,
        );
      } catch {
        return false;
      }
      if (!order.includes(pageId)) return false;
      const settled = () => {
        const h = currentPageHandle();
        return h &&
          // Another document on screen may have the same pages (two copies
          // of one template).
          h.docId === client.openDocument &&
          h.pageIds.length === order.length &&
          h.pageIds.every((id, i) => id === order[i])
          ? h
          : null;
      };
      let h = settled();
      for (let waited = 0; !h && waited < 2000; waited += 16) {
        await new Promise((r) => setTimeout(r, 16));
        h = settled();
      }
      if (!h) return false;
      // Fitted to the viewport as it is once its layout holds still, not
      // to the size this closure was made with: paged.slide calls this as
      // its show ends, while the chrome comes back and the canvas shrinks
      // from the whole window (a slide show's Esc left the editor at 5 %,
      // on the wrong slide).
      const [vw, vh] = await settledViewportSize(peekViewportSize);
      h = settled() ?? h;
      const cam = cameraForPage(
        h.pageSizesPt,
        h.pageOriginsPt,
        h.pageIds.indexOf(pageId),
        fit,
        vw,
        vh,
      );
      if (!cam) return false;
      navigateCamera(cam, {
        strategy: fit === "page" ? "fitPage" : "manual",
        pageIds: [pageId],
      });
      return true;
    });
    return () => pages.setPageGoTo(null);
  }, [navigateCamera, client, pages, peekViewportSize]);
}
