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
import { pagesRect, setCockpitPageNavigator } from "@paged-media/shell";
import { fitCamera, layoutPages } from "../../ui/layout";
import type { EditorInstance } from "../instance";
import type {
  CameraContext,
  CameraTween,
  DocumentState,
  NavigateCamera,
} from "./types";

export function usePageNavigator({
  instance,
  handle,
  viewportSize,
  cameraDestination,
  navigateCamera,
}: {
  instance: EditorInstance;
  handle: DocumentState["handle"];
  viewportSize: CameraContext["viewportSize"];
  cameraDestination: CameraTween["destination"];
  navigateCamera: NavigateCamera;
}): void {
  // Cockpit — the thumbnail filmstrip / document map navigate by
  // page indices; the camera-fit math (page layout convention) is
  // app-side, registered with the shell's navigation hand-off.
  useEffect(() => {
    setCockpitPageNavigator(instance.scope, (pageIndices) => {
      const pageSizes = handle?.pageSizesPt ?? [];
      if (pageSizes.length === 0 || pageIndices.length === 0) return;
      const rects = layoutPages(pageSizes, handle?.pageOriginsPt);
      // A page, or a spread whole: its pages sit side by side (engine ADR
      // 1011, amendment 2).
      const target = pagesRect(rects, pageIndices);
      if (!target) return;
      const [vw, vh] = viewportSize;
      navigateCamera(
        fitCamera(vw, vh, target, 40, cameraDestination().rotation ?? 0),
        {
          strategy: pageIndices.length > 1 ? "fitSpread" : "fitPage",
          pageIds: pageIndices
            .map((i) => handle?.pageIds[i])
            .filter((id): id is NonNullable<typeof id> => id != null)
            .map(String),
        },
      );
    });
    return () => setCockpitPageNavigator(instance.scope, null);
  }, [navigateCamera, cameraDestination, handle, instance.scope, viewportSize]);
}
