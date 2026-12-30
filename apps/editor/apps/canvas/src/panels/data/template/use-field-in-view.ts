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

// The page follows the form (editor ADR 294, amendment of 2026-12-30): the
// field the filler goes on to is moved into the window, at the zoom they
// have. "Next field" used to open the next page's picture while the canvas
// stayed on this one.

import type { ElementId } from "@paged-media/client";
import {
  useCanvasClient,
  useDocument,
  useOptionalCamera,
} from "@paged-media/shell";

import { settledViewportSize } from "../../../plugins/plugin-pages";
import { selectionRect } from "../../../ui/fit-views";
import { cameraShowing } from "../../../ui/camera-showing";
import { layoutPages } from "../../../ui/layout";

/** Move the view just far enough to show an item's frame; its top left
 *  corner where the frame is larger than the window. */
export function useFieldInView(): (item: ElementId) => Promise<void> {
  const client = useCanvasClient();
  const camera = useOptionalCamera();
  const { handle } = useDocument();
  return async (item) => {
    if (!camera || !handle) return;
    // On a phone the field's own control takes its height from the canvas.
    const size = await settledViewportSize(camera.peekViewportSize);
    const [found] = await client.elementGeometry([item]).catch(() => []);
    if (!found) return;
    const box = selectionRect(
      layoutPages(handle.pageSizesPt, handle.pageOriginsPt),
      handle.pageIds.map(String),
      [
        {
          pageId: found.pageId == null ? null : String(found.pageId),
          bounds: found.bounds,
          itemTransform: found.itemTransform,
        },
      ],
    );
    if (!box) return;
    const from = camera.peekCamera();
    const to = cameraShowing(from, size, [
      [box.x, box.y],
      [box.x + box.w, box.y],
      [box.x, box.y + box.h],
      [box.x + box.w, box.y + box.h],
    ]);
    if (to !== from) camera.setCamera(to);
  };
}
