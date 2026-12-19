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

// The tab ruler the Tabs panel puts on the canvas (Direct Layout 17.14):
// what the panel shares with its overlay. The panel publishes the column
// its paragraph is set in, the stops and the selected one; the overlay
// draws them above that column. Small on purpose: the overlay's door sits
// in the main bundle, the panel and the drawing load when used.

import { createValueStore, documentScoped } from "@paged-media/shell";
import type { TabStopSpec } from "@paged-media/client";

/** The text column the stops are measured from, page-local pt. */
export interface TabColumn {
  pageId: string;
  frameId: string;
  /** Which column (1-based) of how many. */
  index: number;
  count: number;
  /** The column's left edge: the stops' origin. */
  left: number;
  width: number;
  /** The column's top (inside the frame's inset). */
  top: number;
}

export interface TabRuler {
  column: TabColumn;
  stops: readonly TabStopSpec[];
  /** The stop the arrow keys move; null with none picked. */
  selected: number | null;
}

/** This editor's ruler; null while no Tabs panel shows one. */
export const tabRulerKey = documentScoped("paged.tabs.ruler", () =>
  createValueStore<TabRuler | null>(null),
);
