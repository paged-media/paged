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

// The tab ruler on the canvas (Direct Layout 17.14): while the Tabs panel
// shows a paragraph's stops it publishes the column they are measured
// from (`tab-ruler-state`), and this overlay draws a ruler above that
// column with a marker per stop. It draws in document space, so a zoom
// changes where it lands on screen and never the distances it shows. The
// drawing loads with the first ruler; with the panel closed it reads
// nothing.

import { lazy, Suspense, useSyncExternalStore } from "react";

import {
  useEditorScope,
  type OverlayContribution,
  type OverlayProps,
} from "@paged-media/shell";

import { tabRulerKey } from "../panels/type/tab-ruler-state";

const Marks = lazy(() =>
  import("./tab-ruler-marks").then((m) => ({ default: m.TabRulerMarks })),
);

function TabRulerRender(props: OverlayProps) {
  const store = useEditorScope().get(tabRulerKey);
  const ruler = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!ruler) return null;
  return (
    <Suspense fallback={null}>
      <Marks {...props} ruler={ruler} />
    </Suspense>
  );
}

export const tabRulerContribution: OverlayContribution = {
  id: "paged.overlay.tab-ruler",
  render: TabRulerRender,
  // Over the frame edges (45) and the typography lines (64), under the
  // selection chrome (200) and the caret (600).
  z: 66,
};
