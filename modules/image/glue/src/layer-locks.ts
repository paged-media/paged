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

// What a layer's locks refuse, in words: the Move tool on a position-locked
// layer, and a pixel tool on a locked one (Direct Layout 10.16). The tool
// says the reason and asks the engine for nothing.

import { defineMessages, t } from "@paged-media/strings";

import type { LayerStackInfo } from "./engine";

const LOCKS = defineMessages("image.layerOps", {
  positionLocked: "Layer “{name}” has its position locked.",
  pixelsLocked:
    "Layer “{name}” is locked: unlock it in Layers to change its pixels.",
});

/** What the active layer's locks keep from `edit`, or null. */
export function lockReason(
  layers: LayerStackInfo,
  edit: "position" | "pixels",
): string | null {
  const row = layers.layers[layers.active];
  if (!row) return null;
  const locked =
    edit === "position"
      ? row.locks.position || row.locks.all
      : row.locked || row.locks.all;
  if (!locked) return null;
  return t(edit === "position" ? LOCKS.positionLocked : LOCKS.pixelsLocked, {
    name: row.name,
  });
}
