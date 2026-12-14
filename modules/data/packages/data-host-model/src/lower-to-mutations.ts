/*
 * This file is part of paged (https://paged.media).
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

// The binding envelope a lowering stamps onto the content it writes. The
// table translators that used to live here left with PM-0023 D9: a lowered
// table goes to the engine's one table writer (`paged_merge::table`) through
// `doc.dataApply({ lowered: { kind: "table" } })`, the writer `paged data
// apply` uses.

import type { ElementId, Mutation } from "@paged-media/plugin-api";

import { BINDING_KEY } from "./binding";

/** Stamp the binding envelope onto an existing element (the variable path: at
 *  M0 there is no tagged-placeholder content model — BREAKAGE D-01 — so a
 *  variable binding records its envelope on its anchor element; in-run text
 *  replacement lands with D-01). */
export function bindingMetadata(
  element: ElementId,
  bindingJson: string,
): Mutation {
  return {
    op: "setPluginMetadata",
    args: { elementId: element, key: BINDING_KEY, value: bindingJson },
  };
}
