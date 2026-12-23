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

// THE SHAPE BUILDER'S COMMIT — a `ShapeBuildPlan` (vector-tools, pure) turned
// into ONE batch, so a gesture is one undo step.
//
// WHY THE RESULT IS BUILT HERE. The engine's `pathfinderFaces { faces, mode }`
// builds ONE element from the named faces and drops every other face of every
// input (keep), or unites everything left into one element (remove). On a
// cross-shaped overlap a drag over two arms left only those two arms (the
// film bug). So the faces come from the engine's arrangement — the same faces
// the hover highlighted — and the result is assembled the way the Knife
// assembles its pieces (`commands/knife.ts`):
//
//   · an input that keeps something is CUT into it (`splitPath`, engine ADR
//     1506): it keeps its id, metadata and slot, and every further piece is a
//     complete copy of it (draw ADR 376);
//   · the crossed faces are UNITED BY THE ENGINE: the carrier keeps one of
//     them, the others are inserted as plain paths, and
//     `pathfinderFaces { [carrier, …paths], faces: [], mode: "remove" }`
//     unites everything it is given onto the carrier (nothing named, nothing
//     removed, so every face is selected). Adjacent faces of one arrangement
//     share their edges exactly, so that union is the arrangement's own.
//
// SPACE. Faces come back in the FIRST input's own space (engine ADR 1504). A
// cut's outlines are mapped from there into the input that is cut; a path
// inserted for the merge stores the raw coordinates and the first input's
// STORED transform. `insertPath` adds the page's origin to what it is given,
// so the raw table is pinned afterwards with `framePath` and `frameBounds`
// (`../page-origin.ts`).
//
// WHEN THE ENGINE'S ONE OP IS THE ANSWER. A gesture that crosses EVERY face
// of every input it touches, over inputs that are all paths and all touched,
// leaves nothing to keep: the engine's `pathfinderFaces { keep }` is exactly
// the result, and is sent as it always was.

import type {
  BundleHost,
  ElementId,
  MutationInput,
  PlanarFace,
} from "@paged-media/plugin-api";
import {
  applyAffine,
  contourRanges,
  inverseApplyAffine,
  orientForNonZeroHoles,
  tableBounds,
  type Affine,
  type AnchorTable,
} from "@paged-media/vector-geometry";
import type { ShapeBuildPlan } from "@paged-media/vector-tools";

import { framePathMutationFor } from "./compound-path";
import { MAX_PLANAR_INPUTS } from "../handlers/planar-regions";
import { pageOriginOf, storedTransformOf } from "../page-origin";
import { faceTable } from "./knife";
import { splitPathMutationFor } from "./path-rewrite";
import { pathfinderFacesMutationFor } from "./pathfinder-region";
import {
  batchMutationFor,
  bindCreatedMutationFor,
  handleElementId,
} from "./batch-handles";

/** The handle a merged face's piece is named by. */
export const shapeBuildMergeHandle = (k: number): string => `sb-merge-${k}`;

const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

const isIdentity = (m: Affine | null): boolean =>
  !m ||
  (m[0] === 1 &&
    m[1] === 0 &&
    m[2] === 0 &&
    m[3] === 1 &&
    m[4] === 0 &&
    m[5] === 0);

/** A face as the table a piece / rewrite writes: closed, holes wound for the
 *  engine's non-zero fill. */
function pieceTable(
  face: Pick<PlanarFace, "anchors" | "subpathStarts">,
): AnchorTable {
  return orientForNonZeroHoles(faceTable(face));
}

/** Insert `table` (RAW space) as a new path named `handle` that STORES
 *  exactly `table` and the transform `stored` (spread space — what
 *  `frameTransform` writes; null = identity): the first contour by
 *  `insertPath`, then the whole table pinned by `framePath` and its box by
 *  `frameBounds` (`insertPath` adds the page's origin, which a raw table
 *  must not carry — module header), the transform last. Right whatever page
 *  `pageId` names. */
export function insertRawPathOps(
  pageId: string,
  table: AnchorTable,
  handle: string,
  stored: Affine | null,
): MutationInput[] {
  const ranges = contourRanges(table.anchors.length, table.subpathStarts);
  const [from, to] = ranges[0] ?? [0, table.anchors.length];
  const id = handleElementId(handle);
  const ops: MutationInput[] = [
    {
      op: "insertPath",
      args: {
        pageId,
        anchors: table.anchors.slice(from, to).map((a) => ({
          anchor: [a.anchor[0], a.anchor[1]] as [number, number],
          left: [a.left[0], a.left[1]] as [number, number],
          right: [a.right[0], a.right[1]] as [number, number],
        })),
        open: false,
      },
    },
    bindCreatedMutationFor(handle),
    framePathMutationFor(id, table),
  ];
  const box = tableBounds(table);
  if (box) {
    ops.push({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameBounds",
        value: { type: "bounds", value: box },
      },
    });
  }
  if (!isIdentity(stored)) {
    ops.push({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameTransform",
        value: {
          type: "transform",
          value: [...stored!] as [
            number,
            number,
            number,
            number,
            number,
            number,
          ],
        },
      },
    });
  }
  return ops;
}

/** Everything a plan needs that the document holds: the faces (raw, by id)
 *  and where each input stands. */
export interface ShapeBuildContext {
  /** The request's inputs, TOP-TO-BOTTOM (the arrangement's index order). */
  inputs: readonly ElementId[];
  faces: ReadonlyMap<string, Pick<PlanarFace, "anchors" | "subpathStarts">>;
  /** Each input's STORED transform ({@link shapeBuildTransforms}). The faces
   *  are in the first one's own space (engine ADR 1504). */
  transforms: readonly (Affine | null)[];
  pageId: string;
}

/** The stored transforms of `inputs`, in order. */
export async function shapeBuildTransforms(
  host: BundleHost,
  inputs: readonly ElementId[],
): Promise<(Affine | null)[]> {
  const items = await host.document.elementGeometry([...inputs]);
  const of = new Map(items.map((g) => [`${g.id.kind}:${String(g.id.id)}`, g]));
  return inputs.map((id) => {
    const g = of.get(`${id.kind}:${String(id.id)}`);
    return g
      ? storedTransformOf(
          (g.itemTransform ?? null) as Affine | null,
          pageOriginOf(g),
        )
      : null;
  });
}

/** `table` (the first input's space) in the space of an input at `own`. */
function intoOwn(
  table: AnchorTable,
  first: Affine | null,
  own: Affine | null,
): AnchorTable | null {
  const same = (first ?? IDENTITY).every((v, i) => v === (own ?? IDENTITY)[i]);
  if (same) return table;
  const map = (p: readonly [number, number]): [number, number] | null => {
    const q = applyAffine(first, p[0], p[1]);
    const r = inverseApplyAffine(own, q[0], q[1]);
    return r ? [r[0], r[1]] : null;
  };
  const anchors: AnchorTable["anchors"][number][] = [];
  for (const a of table.anchors) {
    const [anchor, left, right] = [map(a.anchor), map(a.left), map(a.right)];
    if (!anchor || !left || !right) return null;
    anchors.push({ anchor, left, right });
  }
  return { ...table, anchors };
}

/** Whether a plan leaves nothing but the merge — then the engine's own
 *  `pathfinderFaces { keep }` over the inputs IS the result. */
export function planIsEngineKeep(plan: ShapeBuildPlan): boolean {
  return (
    plan.merge !== null &&
    plan.merge.carrier === "input" &&
    plan.inserts.length === 0 &&
    plan.rewrites.length === 0 &&
    plan.untouched.length === 0
  );
}

/**
 * The ONE batch a plan commits (see the module header). Null when a face the
 * plan names is not in `ctx.faces` — nothing is sent rather than a part of
 * the result.
 */
export function shapeBuildBatchFor(
  plan: ShapeBuildPlan,
  ctx: ShapeBuildContext,
): MutationInput | null {
  const table = (id: string): AnchorTable | null => {
    const f = ctx.faces.get(id);
    return f ? pieceTable(f) : null;
  };
  const first = ctx.transforms[0] ?? null;
  const cuts: MutationInput[] = [];
  const union: MutationInput[] = [];
  const merge = plan.merge;

  // Every input that keeps something is CUT into what it keeps: the piece
  // that stays on it (or the first face of the merge it carries) first.
  const kept = new Set<number>();
  for (const [i, id] of ctx.inputs.entries()) {
    const stays = plan.rewrites.find((r) => r.input === i)?.face;
    const faces = [
      ...(stays === undefined ? [] : [stays]),
      ...(merge?.owner === i ? [merge.faces[0]!] : []),
      ...plan.inserts.filter((p) => p.paintFrom === i).map((p) => p.face),
    ];
    if (faces.length === 0) continue;
    const pieces: AnchorTable[] = [];
    for (const face of faces) {
      const raw = table(face);
      const own = raw && intoOwn(raw, first, ctx.transforms[i] ?? null);
      if (!own) return null;
      pieces.push(own);
    }
    cuts.push(splitPathMutationFor(id, pieces));
    kept.add(i);
  }

  // The merge: the rest of the crossed faces come in as plain paths beside
  // the carrier, and the engine unites them onto it.
  const inserts: MutationInput[] = [];
  if (merge) {
    const owner = ctx.inputs[merge.owner]!;
    // An oval is a polygon of the same id once it is cut.
    const carrier = (
      owner.kind === "oval" ? { kind: "polygon", id: owner.id } : owner
    ) as ElementId;
    const rest: ElementId[] = [];
    for (const [k, face] of merge.faces.entries()) {
      if (k === 0) continue;
      const raw = table(face);
      if (!raw) return null;
      const handle = shapeBuildMergeHandle(k);
      inserts.push(...insertRawPathOps(ctx.pageId, raw, handle, first));
      rest.push(handleElementId(handle));
    }
    // The engine's arrangement takes at most MAX_PLANAR_INPUTS inputs
    // (1000, engine ADR 1019): unite in runs of one fewer onto the
    // carrier, each run growing it.
    for (let k = 0; k < rest.length; k += MAX_PLANAR_INPUTS - 1) {
      const run = rest.slice(k, k + MAX_PLANAR_INPUTS - 1);
      union.push(
        pathfinderFacesMutationFor(
          [carrier, ...run],
          [],
          "remove",
        ) as MutationInput,
      );
    }
  }

  const deletes = plan.deletes
    .filter((i) => !kept.has(i))
    .map((i): MutationInput => ({
      op: "deleteFrame",
      args: { frameId: String(ctx.inputs[i]!.id) },
    }));
  return batchMutationFor([...inserts, ...cuts, ...union, ...deletes]);
}
