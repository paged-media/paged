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

// Engine ADR 1391 — the separations plates the canvas shows, per editor.
// The Separations panel sets it; `ViewSettingsSync` hands it to the engine
// with the rest of the view settings (`setViewSettings.plates`), and the
// screen then draws those plates as the press prints them. Null: the
// composite, as always. Session state: a new editor starts on the
// composite.

import { createValueStore, scoped, type ValueStore } from "./editor-scope";

/** How the chosen plates show: each in its ink, or as grey. */
export type PlateViewMode = "color" | "gray";

export interface PlateView {
  /** `cyan`, `magenta`, `yellow`, `black` or a spot swatch's id, in the
   *  order the plates are listed. Empty: paper, nothing printed. */
  plates: readonly string[];
  mode: PlateViewMode;
}

/** This editor's plate view (null: the composite). */
export const PLATE_VIEW = scoped<ValueStore<PlateView | null>>(
  "plateView",
  () => createValueStore<PlateView | null>(null),
);
