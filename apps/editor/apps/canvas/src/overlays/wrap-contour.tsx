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

// The text wrap contour on the canvas (Direct Layout 18.23): while the
// Text Wrap panel shows a wrapping item it publishes the engine's contour
// (`wrap-contour-state`), and this overlay draws it over the page with the
// item's own bounds, so the offsets are the gap between the two lines. The
// drawing loads with the first contour; with the panel closed it reads
// nothing.

import { lazy, Suspense, useSyncExternalStore } from "react";

import {
  useEditorScope,
  type OverlayContribution,
  type OverlayProps,
} from "@paged-media/shell";

import { wrapContourKey } from "../panels/type/wrap-contour-state";

const Marks = lazy(() =>
  import("./wrap-contour-marks").then((m) => ({
    default: m.WrapContourMarks,
  })),
);

function WrapContourRender(props: OverlayProps) {
  const store = useEditorScope().get(wrapContourKey);
  const outlines = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (outlines.length === 0) return null;
  return (
    <Suspense fallback={null}>
      <Marks {...props} outlines={outlines} />
    </Suspense>
  );
}

export const wrapContourContribution: OverlayContribution = {
  id: "paged.overlay.wrap-contour",
  render: WrapContourRender,
  // Over the frame edges (45) and the typography lines (64), beside the
  // tab ruler (66), under the selection chrome (200).
  z: 65,
};
