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

// Which element kinds carry a path the engine's path ops act on, in a
// module of its own so the command checks (eligibility.ts) read it
// without the commands that register through command-registry.ts.

import type { ElementId } from "@paged-media/plugin-api";

/** The page items that are paths: what a compound path is made of, and what
 *  the object model edits point by point. */
export const PATH_BEARING: ReadonlySet<string> = new Set([
  "polygon",
  "graphicLine",
  "rectangle",
  "oval",
]);

export const isPath = (id: ElementId): boolean => PATH_BEARING.has(id.kind);

/** Whether `id`'s kind carries an outline the engine's path ops (offset,
 *  outline stroke, simplify) act on: a text frame's too, not an oval's. */
export function supportsPathOps(id: ElementId): boolean {
  return (
    id.kind === "polygon" ||
    id.kind === "rectangle" ||
    id.kind === "textFrame" ||
    id.kind === "graphicLine"
  );
}
