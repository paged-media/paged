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

// REVERSE PATH DIRECTION: the engine's `reversePath` (engine ADR 1550) turns
// every contour of the selected paths round, in one undo step. Direction is
// what an arrowhead's end, a type path's start and a blend's matching read.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";

import { registerCommand } from "../command-registry";
import { draw } from "./drawing";
import { supportsPathOps } from "./path-ops";
import { defineMessages } from "@paged-media/strings";
import { hostHere } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.reversePath", {
  title: "Path: Reverse path direction",
});

export const REVERSE_PATH_COMMAND_ID =
  "media.paged.draw.command.reversePathDirection";

export const REVERSE_PATH_COMMAND_CATEGORY = "Path";

/** Every reverse-path command id (the activate / manifest assertions). */
export const REVERSE_PATH_COMMAND_IDS = [REVERSE_PATH_COMMAND_ID];

/** Turn the selected paths round; the ids of the selected paths. */
export async function applyReversePath(host: BundleHost): Promise<ElementId[]> {
  host = hostHere(host);
  const items = host.selection.get().filter(supportsPathOps);
  if (items.length === 0) {
    host.log.debug(`${REVERSE_PATH_COMMAND_ID}: no path is selected — no-op`);
    return [];
  }
  const r = await draw(host, { op: "reversePath", args: { items } });
  if (!r.done) {
    host.log.info(`${REVERSE_PATH_COMMAND_ID}: ${r.why}`);
    return [];
  }
  return items;
}

export function contributeReversePathCommands(host: BundleHost): Disposable {
  const sub = registerCommand(host, {
    id: REVERSE_PATH_COMMAND_ID,
    title: M.title,
    category: REVERSE_PATH_COMMAND_CATEGORY,
    handler: () => applyReversePath(host),
  });
  return { dispose: () => sub.dispose() };
}
