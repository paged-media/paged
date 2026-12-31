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

// A path as the previews and the object model read it, and the one write that
// replaces it whole.

import type {
  BundleHost,
  ElementId,
  Mutation,
  PathAnchorsResult,
  PathAnchorSpec,
} from "@paged-media/plugin-api";
import {
  applyAffine,
  type Affine,
  type AnchorTable,
  type AnchorTriple,
} from "@paged-media/vector-geometry";

const specOf = (a: AnchorTriple): PathAnchorSpec => ({
  anchor: [a.anchor[0], a.anchor[1]],
  left: [a.left[0], a.left[1]],
  right: [a.right[0], a.right[1]],
});

/** The whole path `elementId` as `table` (inner space), its contours
 *  included. */
export function framePathMutationFor(
  elementId: ElementId,
  table: AnchorTable,
): Mutation {
  return {
    op: "setElementProperty",
    args: {
      elementId,
      path: "framePath",
      value: {
        type: "framePath",
        value: {
          anchors: table.anchors.map(specOf),
          subpathStarts: [...table.subpathStarts],
        },
      },
    },
  };
}

/** `anchors` (inner space of a path with transform `m`) in page space. */
export function anchorsToPage(
  anchors: readonly AnchorTriple[],
  m: Affine | null,
): AnchorTriple[] {
  const map = (p: readonly [number, number]): [number, number] => {
    const q = applyAffine(m, p[0], p[1]);
    return [q[0], q[1]];
  };
  return anchors.map((a) => ({
    anchor: map(a.anchor),
    left: map(a.left),
    right: map(a.right),
  }));
}

/** A `pathAnchors` read as a table, and its transform. */
export function tableOfRead(read: PathAnchorsResult): {
  table: AnchorTable;
  matrix: Affine | null;
} {
  return {
    table: {
      anchors: read.anchors,
      subpathStarts: read.subpathStarts,
      subpathOpen: read.subpathOpen,
    },
    matrix: (read.itemTransform ?? null) as Affine | null,
  };
}

/** The path kinds these tools edit (`pathAnchors` answers them; a text
 *  frame is left out — its story is not a stroke). */
export const EDITABLE_PATH_KINDS: ReadonlySet<string> = new Set([
  "polygon",
  "rectangle",
  "graphicLine",
]);

/** Read `id`'s path when it is one these tools edit. */
export async function readEditablePath(
  host: BundleHost,
  id: ElementId,
): Promise<(PathAnchorsResult & { id: ElementId }) | null> {
  if (!EDITABLE_PATH_KINDS.has(id.kind)) return null;
  const read = await host.document.pathAnchors(id).catch(() => null);
  if (!read || read.anchors.length < 2) return null;
  return { ...read, id };
}
