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

// COMPOUND PATHS: the engine's `makeCompoundPath` and `releaseCompoundPath`
// (engine ADR 1550), one undo step each.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";
import { draw } from "./drawing";
import { isPath } from "./path-kinds";
import { pathsAmong } from "./path-ops";

import { registerCommand } from "../command-registry";
import { defineMessages } from "@paged-media/strings";
import { hostHere } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.compoundPath", {
  make: "Path: Make compound path",
  release: "Path: Release compound path",
});
export const COMPOUND_PATH_COMMAND_CATEGORY = "Path";

export const MAKE_COMPOUND_PATH_COMMAND_ID =
  "media.paged.draw.command.makeCompoundPath";
export const RELEASE_COMPOUND_PATH_COMMAND_ID =
  "media.paged.draw.command.releaseCompoundPath";

/** The contributed command ids, in registration order. */
export const COMPOUND_PATH_COMMAND_IDS = [
  MAKE_COMPOUND_PATH_COMMAND_ID,
  RELEASE_COMPOUND_PATH_COMMAND_ID,
];

/** Make one compound path of the selected paths: the first selected stays,
 *  with its look, and the others go into it. How many contours it has, or
 *  null when none was made. */
export async function applyMakeCompoundPath(
  host: BundleHost,
): Promise<number | null> {
  host = hostHere(host);
  const label = MAKE_COMPOUND_PATH_COMMAND_ID;
  const items = pathsAmong(host, label, host.selection.get(), isPath);
  if (items.length === 0) return null;
  const r = await draw(host, { op: "makeCompoundPath", args: { items } });
  if (!r.done) {
    host.log.info(`${label}: ${r.why}`);
    return null;
  }
  await host.selection.set([items[0]!]);
  const made = await host.document.pathAnchors(items[0]!);
  return made?.subpathStarts.length ?? null;
}

/** Make each contour of the selected compound paths a path of its own; the
 *  made ones, which are selected with the paths they came off. */
export async function applyReleaseCompoundPath(
  host: BundleHost,
): Promise<ElementId[]> {
  host = hostHere(host);
  const label = RELEASE_COMPOUND_PATH_COMMAND_ID;
  const items = pathsAmong(host, label, host.selection.get(), isPath);
  if (items.length === 0) return [];
  const r = await draw(host, { op: "releaseCompoundPath", args: { items } });
  if (!r.done) {
    host.log.info(`${label}: ${r.why}`);
    return [];
  }
  await host.selection.set([...host.selection.get(), ...r.made]);
  return r.made;
}

/** Register Make / Release compound path (the dash-command pattern). */
export function contributeCompoundPathCommands(host: BundleHost): Disposable {
  const disposers = [
    registerCommand(host, {
      id: MAKE_COMPOUND_PATH_COMMAND_ID,
      title: M.make,
      category: COMPOUND_PATH_COMMAND_CATEGORY,
      handler: () => applyMakeCompoundPath(host).then(() => undefined),
    }),
    registerCommand(host, {
      id: RELEASE_COMPOUND_PATH_COMMAND_ID,
      title: M.release,
      category: COMPOUND_PATH_COMMAND_CATEGORY,
      handler: () => applyReleaseCompoundPath(host).then(() => undefined),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
