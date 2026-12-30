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

// THE KNIFE: the engine's `cutPathsAlong` (engine ADR 1550) divides every
// closed path the line passes over, the selected ones only when something is
// selected. A piece keeps the path's whole look and its place in the order.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import type { Vec2 } from "@paged-media/vector-geometry";

import { draw } from "./drawing";
import { lineOf } from "./path-tools";
import { hostHere } from "../open-document";

export interface KnifeResult {
  /** The paths that were divided. */
  cut: ElementId[];
  /** Every piece, the divided paths themselves first. */
  pieces: ElementId[];
  /** Why nothing was cut; null when something was. */
  reason: string | null;
}

/** Cut along `line` (page points on `page`) and select the pieces. */
export async function applyKnife(
  host: BundleHost,
  page: string,
  line: readonly Vec2[],
): Promise<KnifeResult> {
  host = hostHere(host);
  const r = await draw(host, {
    op: "cutPathsAlong",
    args: { page, line: lineOf(line), items: host.selection.get() },
  });
  if (!r.done) return { cut: [], pieces: [], reason: r.why };
  const pieces = [...r.cut, ...r.made];
  await host.selection.set(pieces);
  return { cut: r.cut, pieces, reason: null };
}
