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

// SHAPE BUILDER's commit: the engine's `buildShapes` (engine ADR 1550) merges
// the regions a gesture crossed into one path, or takes them away, and leaves
// every other region in the look of the shape on top of it there.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import { draw } from "./drawing";
import { hostHere } from "../open-document";

export type ShapeBuildOutcome =
  { applied: true } | { applied: false; reason: string };

export interface ShapeBuildGesture {
  /** The regions, as `document.planarRegions` names them. */
  regions?: readonly string[];
  /** Or the drag that crosses them, in points on the topmost shape's page. */
  line?: readonly (readonly [number, number])[];
  /** Take the regions away instead of merging them. */
  remove: boolean;
}

export async function applyShapeBuild(
  host: BundleHost,
  items: readonly ElementId[],
  gesture: ShapeBuildGesture,
): Promise<ShapeBuildOutcome> {
  const r = await draw(hostHere(host), {
    op: "buildShapes",
    args: {
      items: [...items],
      regions: [...(gesture.regions ?? [])],
      line: (gesture.line ?? []).map((p) => [p[0], p[1]]),
      remove: gesture.remove,
    },
  });
  return r.done ? { applied: true } : { applied: false, reason: r.why };
}
