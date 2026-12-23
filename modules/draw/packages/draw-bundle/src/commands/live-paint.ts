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

// LIVE PAINT v0 — REGENERABLE, NOT LIVE. Read this paragraph before
// reading the code, and before believing the feature name.
//
// Illustrator's Live Paint is a document-resident OBJECT: a
// `LivePaintGroup` node holding a persistent face/edge graph, with a
// paint stored per FACE and per EDGE, ids that survive editing a member
// path, and a configurable GAP TOLERANCE that lets two strokes that do
// not quite meet still bound a region. THIS IS NOT THAT, and it cannot
// be on this engine today. What exists is a per-call QUERY:
// `requestPlanarRegions` re-runs the arrangement on every call and hands
// back faces whose ids are `"<signature>#<component>"`, where the
// signature is a list of indices INTO THE REQUEST'S OWN `elementIds` and
// the component index is assigned by sorting the components of that
// signature by their top-left-most anchor. So an id means something only
// against the same ordered input list that produced it, and MOVING a
// member can renumber components under an unchanged id. Nothing is
// stored in the document. The gap is filed as RFI C-30.
//
// So v0 takes this repo's established posture (appearance stacks,
// patterns, image trace all did the same): MATERIALISE, REMEMBER THE
// RECIPE, AND OFFER REGENERATION — while saying loudly that it is
// regenerable, not live. Concretely:
//   · a "Live Paint group" is a RECIPE in a document container part: the
//     ORDERED member ids plus a paint per face id. The members are
//     stamped so a reopened document can still recognise them.
//   · filling a face INSERTS a real page item carrying that face's
//     outline and the chosen fill, stamped with the face id it came
//     from. It is artwork, not a face object.
//   · editing a member does NOT update the fills. REGENERATE re-derives
//     the arrangement, rebuilds every face id that still resolves, and
//     REPORTS the ones that do not (their stale artwork is removed
//     rather than left bounded by geometry that no longer exists).
//
// ------------------------------------------------------- what is real
// FACES ARE PAINTABLE, EDGES ARE NOT. `PlanarFace` carries an outline,
// an area, an interior point and (engine ADR 1395) the ids of the edges
// round it, but there is no `pathfinderEdges` op, so the catalog's "or
// stroke edges" half is NOT BUILT. Stroking an edge would need the
// arrangement to hand out each edge's geometry and a write that keeps
// it — the same document-resident object C-30 asks for. Named here, and
// in the panel, rather than approximated by stroking a face outline
// (which is a different shape: a face's outline is a closed loop through
// several members, not one edge).
//
// GAPS (engine ADR 1395, draw ADR 371 and 378). An open member is arranged
// closed by the segment from its last anchor to its first. Where no member
// draws that segment and an end meets nothing there is a GAP, and a face it
// opens is not paintable: the update removes a fill it has. A group may name
// a GAP SIZE: a gap no wider than it counts as closed
// (`live-paint-closure.ts`), and `live-paint-gaps.ts` closes one for good.
//
// EDGES (engine ADR 1508, draw ADR 378) are painted as open stroked paths
// over the members (`live-paint-edges.ts`).
//
// ---------------------------------------------------------- the caps
// 1000 inputs, 100 000 faces and a work budget (engine ADR 1019), and the
// engine REFUSES past any of them — it never truncates. The refusal is
// put in front of the user with the engine's own sentence rather than
// swallowed: Make group probes the arrangement BEFORE writing anything
// and refuses with that sentence on the shared pathfinder status
// binding, so a selection past the caps never becomes a group that
// cannot paint. `complete: false` (the faces are real but do not tile the
// union) is a WARNING, not a refusal — the listed faces stay paintable.
//
// ------------------------------------------------------ the two shapes
// THE RECIPE (one container part, `paged/media.paged.draw/live-paint.json`,
// declared in `contributes.partTypes` as `{ type: "livePaintRecipe",
// role: "spec", format: "json" }`):
//
//   { "v": 1, "groups": [ { "id": "lp-1", "name": "Live Paint 1",
//       "inputs": [ { "kind": "polygon", "id": "ua" }, … ],
//       "faces":  [ { "face": "0-1#0", "fill": "Color/Black" }, … ] } ] }
//
// `inputs` is ORDERED and the order is load-bearing: it IS the signature
// basis, so re-deriving with the members in a different order would
// re-point every recorded face id at a different region. `faces` is an
// ARRAY, not a map, so the part stays deterministic and diffable.
//
// THE LINKS (on each leaf's own `x-paged:media.paged.draw` envelope,
// alongside `appearance` / `graphicStyle` / `symbolInstance`):
//   data.livePaintMember = { group: "lp-1", index: 0 }
//   data.livePaintFill   = { group: "lp-1", face: "0-1#0" }
//
// MUTATION / UNDO SHAPE (probed against the booted engine; the RFI C-15
// rule — assert the real count, never claim "one"):
//   · make group      = ONE batch ⇒ 1 undo step (the member stamps and
//                       the recipe, draw ADR 375).
//   · fill face(s)    = ONE batch ⇒ 1 undo step, however many faces the
//                       gesture painted (they share one plan).
//   · regenerate      = ONE batch ⇒ 1 undo step for the whole group.
//   · delete a face   = ONE batch ⇒ 1 undo step.
//   · release         = ONE batch ⇒ 1 undo step (every member and fill
//                       unlinked together).
// Fill and regenerate were TWO batches ⇒ 2 undo steps: `insertPath`
// mints the ids the paint and the face link address, and a batch could
// not name an id it had just minted. C-15's `bindCreated` names each
// inserted contour, so the finish rides the same batch behind the
// inserts (`livePaintBatchFor`) — INSERTS FIRST, because a batch that
// deletes and then inserts is refused and a regenerate deletes the fills
// it replaces. The two-batch lane is kept as the fallback for an engine
// that refuses the one batch, and what a batch created is read off the
// engine's reply (`commands/minted.ts`), not a tree diff.
//
// ------------------------------------------------------------- limits
// · Z-ORDER: a face's fill goes under the backmost member, so the strokes
//   round it stay whole; where a member is itself filled, over it, since a
//   fill beneath would not be seen. Edges go on top of the page.
// · REGENERATE MINTS NEW ELEMENT IDS for every fill it rebuilds, so any
//   other plugin's metadata on a fill does not survive one.
// · A member edit does not notify anything. There is no "this group is
//   out of date" detector, because detecting it would mean re-running
//   the arrangement on every document change; Regenerate is manual.

import type {
  BundleHost,
  ElementId,
  Mutation,
  MutationInput,
  PluginMetadataEnvelope,
  SceneTreeNode,
} from "@paged-media/plugin-api";
import {
  inverseApplyAffine,
  splitCompound,
  type Affine,
  type AnchorTable,
} from "@paged-media/vector-geometry";
import type { RegionFace } from "@paged-media/vector-tools";

import { stampDrawMetadata } from "./draw-metadata";
import { framePathMutationFor } from "./compound-path";
import { bindMinted, mintedLeaves, mutateMinting } from "./minted";
import {
  BIND_PATHFINDER_STATUS,
  selectionTopToBottom,
} from "./pathfinder-region";
import {
  batchMutationFor,
  bindCreatedMutationFor,
  handleElementId,
} from "./batch-handles";
import { insertPathMutationFor } from "../handlers/insert-path";
import {
  pageOriginOf,
  SPREAD_ORIGIN,
  spreadTableOf,
  type PageOrigin,
} from "../page-origin";
import {
  edgeToPageSpace,
  faceToPageSpace,
  gapToPageSpace,
  readPlanarRegions,
  reportPlanarRefusal,
  MAX_PLANAR_INPUTS,
  type PageEdge,
  type PageGap,
  type PlanarRegionsWire,
} from "../handlers/planar-regions";
import { resolveTargetPage } from "../target-page";
import { announceRecipeChange, linkIndex } from "../link-index";

import {
  readRecipeBytes,
  writeRecipeBytes,
  type RecipeHost,
} from "../recipe-store";
import { publishOnScreen } from "../open-document";
import { oneStep } from "../step-host";
import { gapClosure } from "./live-paint-closure";
import {
  emptyLibrary,
  findLivePaintGroup,
  livePaintEdgeOf,
  livePaintFillOf,
  livePaintMemberOf,
  mintLivePaintId,
  parseLivePaintLibrary,
  removeLivePaintGroupFrom,
  serializeLivePaintLibrary,
  upsertLivePaintGroup,
  withLivePaintFace,
  withLivePaintKey,
  withoutLivePaintFace,
  type LivePaintEdgeRecord,
  type LivePaintEdgeRef,
  type LivePaintFaceRecord,
  type LivePaintFillRef,
  type LivePaintKey,
  type LivePaintLibrary,
  type LivePaintMemberRef,
  type LivePaintRecipe,
} from "./live-paint-recipe";

export * from "./live-paint-recipe";

export const LIVE_PAINT_COMMAND_CATEGORY = "Live Paint";

export const MAKE_LIVE_PAINT_GROUP_COMMAND_ID =
  "media.paged.draw.command.makeLivePaintGroup";
export const FILL_LIVE_PAINT_FACE_COMMAND_ID =
  "media.paged.draw.command.fillLivePaintFace";
export const REGENERATE_LIVE_PAINT_COMMAND_ID =
  "media.paged.draw.command.regenerateLivePaint";
export const SELECT_LIVE_PAINT_FACES_COMMAND_ID =
  "media.paged.draw.command.selectLivePaintFaces";
export const DELETE_LIVE_PAINT_FACE_COMMAND_ID =
  "media.paged.draw.command.deleteLivePaintFace";
export const RELEASE_LIVE_PAINT_COMMAND_ID =
  "media.paged.draw.command.releaseLivePaint";

/** The container part the recipes live in, RELATIVE to this plugin's
 *  `paged/media.paged.draw/` namespace (the host prepends it). */
export const LIVE_PAINT_PART = "live-paint.json";

/** The binding the last RESOLVED face id is published on, so the panel
 *  (and the face-selection tool) can name what the pointer is over —
 *  including a face that carries no paint and therefore no element. */
export const BIND_LIVE_PAINT_FACE = "media.paged.draw.livePaintFace";

/** The element kinds a member may be. The kernel reads geometry through
 *  `element_path`, so a BOUNDS-ONLY rectangle/oval (no `<PathGeometry>`)
 *  is refused by the engine with its own sentence rather than filtered
 *  out here — a silent drop would change the signature basis. */
export const LIVE_PAINT_KINDS = new Set([
  "polygon",
  "rectangle",
  "oval",
  "graphicLine",
]);

/** The fill a bucket click uses when no payload names one. */
export const LIVE_PAINT_DEFAULT_FILL = "Color/Black";

// ------------------------------------------------------- pure: the plan

/** One face this plan materialises. */
export interface LivePaintFacePlan {
  face: string;
  fill: string | null;
  /** PAGE-space contours of the face outline (holes included). */
  table: AnchorTable;
}

/** One edge this plan materialises: an open stroked path over the members. */
export interface LivePaintEdgePlan {
  edge: string;
  stroke: string;
  weight: number;
  /** The PAGE-space curve. */
  anchors: AnchorTable["anchors"];
  closed: boolean;
}

/** Everything the two batches need, resolved once. Pure data — the
 *  conformance spec builds one by hand. */
export interface LivePaintFillPlan {
  pageId: string;
  /** That page's origin in its spread (absent = `[0, 0]`): a holed face's
   *  `framePath` table is moved by it (`../page-origin.ts`). */
  pageOrigin?: PageOrigin;
  groupId: string;
  /** The faces to (re)materialise, in paint order. */
  faces: LivePaintFacePlan[];
  /** The edges to (re)materialise, in paint order. */
  edges?: LivePaintEdgePlan[];
  /** Where the fills go among the page's objects, counted once `stale` is
   *  gone ({@link livePaintFillSlot}); absent: they stay on top. */
  slot?: number;
  /** Fill and edge elements this plan REPLACES — deleted in batch 2 (never batch
   *  1, see {@link livePaintFinishBatchFor}). */
  stale: ElementId[];
}

/** A face outline as the engine reported it (already mapped to page
 *  space) → the anchor table `insertPath` / `framePath` accept. Faces are
 *  always CLOSED. Pure. */
export function faceTableOf(face: RegionFace): AnchorTable {
  const starts = [...(face.subpathStarts ?? [0])];
  return {
    anchors: face.anchors.map((a) => ({
      anchor: [a.anchor[0], a.anchor[1]] as [number, number],
      left: [a.left[0], a.left[1]] as [number, number],
      right: [a.right[0], a.right[1]] as [number, number],
    })),
    subpathStarts: starts.length > 0 ? starts : [0],
    subpathOpen: (starts.length > 0 ? starts : [0]).map(() => false),
  };
}

/** How many contours each planned face inserts (a face WITH HOLES
 *  inserts one path per contour and is re-merged afterwards). Pure. */
export function livePaintContourCounts(plan: LivePaintFillPlan): number[] {
  return plan.faces.map((f) => splitCompound(f.table).length);
}

/** What the finish batch resolved each face to: the surviving element
 *  and the extra contour elements it absorbs. */
export interface LivePaintFaceBinding {
  faceIndex: number;
  keep: ElementId;
  absorb: ElementId[];
}

/** Chunk the ids minted by the insert batch back onto their faces.
 *  Insertion order == tree order (the appearance-bake finding), so this
 *  is a walk, not a guess. Null when the count does not match — the
 *  caller then refuses rather than mis-binding. Pure. */
export function bindLivePaintFaces(
  plan: LivePaintFillPlan,
  minted: readonly ElementId[],
): LivePaintFaceBinding[] | null {
  const counts = livePaintContourCounts(plan);
  const expected = counts.reduce((n, c) => n + c, 0);
  if (minted.length !== expected) return null;
  const bindings: LivePaintFaceBinding[] = [];
  let at = 0;
  counts.forEach((count, faceIndex) => {
    const ids = minted.slice(at, at + count);
    at += count;
    bindings.push({ faceIndex, keep: ids[0], absorb: ids.slice(1) });
  });
  return bindings;
}

// ------------------------------------------------------- wire builders
// Exported so the conformance spec asserts the EXACT wire shapes the
// live commands emit (no second copy to drift from).

/** STEPWISE LANE, BATCH 1 — one `insertPath` per face per contour, in
 *  the order `livePaintContourCounts` reports. Inserts ONLY: up to core
 *  0.71.7 a batch that DELETES and then INSERTS is refused (the insert's
 *  z-position resolves against the spread length the batch STARTED
 *  with; 0.71.8 applies it, and a host may boot either), so a rebuild's
 *  tear-down rides batch 2. The shipped lane is
 *  {@link livePaintBatchFor}. */
export function livePaintInsertBatchFor(plan: LivePaintFillPlan): Mutation {
  const ops: Mutation[] = [];
  for (const face of plan.faces) {
    for (const contour of splitCompound(face.table)) {
      ops.push(insertPathMutationFor(plan.pageId, contour.anchors, false));
    }
  }
  for (const edge of plan.edges ?? []) {
    ops.push(insertPathMutationFor(plan.pageId, edge.anchors, !edge.closed));
  }
  return { op: "batch", args: { ops } };
}

const colorRef = (
  elementId: ElementId,
  path: "frameFillColor" | "frameStrokeColor",
  value: string | null,
): Mutation => ({
  op: "setElementProperty",
  args: { elementId, path, value: { type: "colorRef", value } },
});

/** THE FINISH — delete the fills this plan replaces, re-merge every
 *  multi-contour face through the SAME `framePath` door Make Compound
 *  Path uses, paint each survivor, and stamp the face link on it. The
 *  fill carries NO stroke: an edge belongs to the member path that bounds
 *  it, or to a painted edge. In the stepwise
 *  lane this is batch 2 over real ids; {@link livePaintBatchFor} puts the
 *  SAME ops, over handle bindings, behind its inserts. */
export function livePaintFinishBatchFor(args: {
  plan: LivePaintFillPlan;
  bindings: readonly LivePaintFaceBinding[];
  /** The element of each planned edge, in the plan's order. */
  edges?: readonly ElementId[];
}): Mutation {
  const ops: Mutation[] = [];
  for (const id of args.plan.stale) {
    if (typeof id.id === "string") {
      ops.push({ op: "deleteFrame", args: { frameId: id.id } });
    }
  }
  for (const binding of args.bindings) {
    const face = args.plan.faces[binding.faceIndex];
    if (!face) continue;
    if (binding.absorb.length > 0) {
      // A holed face came in as N separate paths; put the contours back
      // on the first one and drop the rest. `framePath` stores the table
      // as given, where `insertPath` added the page's origin: so the
      // page-space table gets that origin too.
      ops.push(
        framePathMutationFor(
          binding.keep,
          spreadTableOf(face.table, args.plan.pageOrigin ?? SPREAD_ORIGIN),
        ),
      );
      for (const id of binding.absorb) {
        ops.push({ op: "deleteFrame", args: { frameId: id.id as string } });
      }
    }
    ops.push(colorRef(binding.keep, "frameFillColor", face.fill));
    ops.push(colorRef(binding.keep, "frameStrokeColor", null));
    ops.push(
      stampDrawMetadata(binding.keep, {
        v: 1,
        data: {
          livePaintFill: {
            group: args.plan.groupId,
            face: face.face,
          } satisfies LivePaintFillRef,
        },
      }),
    );
    if (args.plan.slot !== undefined) {
      ops.push({
        op: "reorderElement",
        args: {
          elementId: binding.keep,
          to: { index: args.plan.slot + binding.faceIndex },
        },
      });
    }
  }
  (args.edges ?? []).forEach((id, i) => {
    const edge = args.plan.edges?.[i];
    if (!edge) return;
    ops.push(
      colorRef(id, "frameFillColor", null),
      colorRef(id, "frameStrokeColor", edge.stroke),
      {
        op: "setElementProperty",
        args: {
          elementId: id,
          path: "frameStrokeWeight",
          value: { type: "length", value: edge.weight },
        },
      },
      stampDrawMetadata(id, {
        v: 1,
        data: {
          livePaintEdge: {
            group: args.plan.groupId,
            edge: edge.edge,
          } satisfies LivePaintEdgeRef,
        },
      }),
    );
  });
  return { op: "batch", args: { ops } };
}

/** The batch-local handle of face `face`'s contour `contour`.
 *  Deterministic, so the conformance spec asserts the exact wire. Pure. */
export const livePaintHandle = (face: number, contour: number): string =>
  `lp${face}_${contour}`;

/** The batch-local handle of edge `edge`. Pure. */
export const livePaintEdgeHandle = (edge: number): string => `lpe${edge}`;

/** What the one batch resolves each face to: its first contour's handle
 *  survives, the rest are absorbed into it. Pure. */
export function livePaintHandleBindings(
  plan: LivePaintFillPlan,
): LivePaintFaceBinding[] {
  return livePaintContourCounts(plan).map((count, faceIndex) => ({
    faceIndex,
    keep: handleElementId(livePaintHandle(faceIndex, 0)),
    absorb: Array.from({ length: count - 1 }, (_, c) =>
      handleElementId(livePaintHandle(faceIndex, c + 1)),
    ),
  }));
}

/** THE ONE BATCH of a fill or a regenerate: every face contour inserted
 *  and NAMED, then {@link livePaintFinishBatchFor}'s ops over those names
 *  — so the deletes of the fills it replaces come AFTER every insert.
 *  ONE batch ⇒ ONE undo step, however many faces. */
export function livePaintBatchFor(plan: LivePaintFillPlan): MutationInput {
  const ops: MutationInput[] = [];
  plan.faces.forEach((face, f) => {
    splitCompound(face.table).forEach((contour, c) => {
      ops.push(
        insertPathMutationFor(plan.pageId, contour.anchors, false),
        bindCreatedMutationFor(livePaintHandle(f, c)),
      );
    });
  });
  const edges = plan.edges ?? [];
  edges.forEach((edge, e) => {
    ops.push(
      insertPathMutationFor(plan.pageId, edge.anchors, !edge.closed),
      bindCreatedMutationFor(livePaintEdgeHandle(e)),
    );
  });
  const finish = livePaintFinishBatchFor({
    plan,
    bindings: livePaintHandleBindings(plan),
    edges: edges.map((_, e) => handleElementId(livePaintEdgeHandle(e))),
  }) as Extract<Mutation, { op: "batch" }>;
  ops.push(...finish.args.ops);
  return batchMutationFor(ops);
}

/** The MEMBER-stamp batch — one `setPluginMetadata` per member,
 *  carrying its index in the ordered basis. One batch ⇒ one undo step. */
export function livePaintMemberBatchFor(
  groupId: string,
  members: readonly {
    id: ElementId;
    envelope: PluginMetadataEnvelope | null;
  }[],
): Mutation {
  return {
    op: "batch",
    args: {
      ops: members.map((m, index) =>
        stampDrawMetadata(
          m.id,
          withLivePaintKey(m.envelope, "livePaintMember", {
            group: groupId,
            index,
          }),
        ),
      ),
    },
  };
}

/** The RELEASE batch — drop every live-paint key from every named leaf,
 *  keeping the artwork and every other metadata key. One batch ⇒ one
 *  undo step no matter how many leaves. */
export function livePaintReleaseBatchFor(
  leaves: readonly {
    id: ElementId;
    envelope: PluginMetadataEnvelope | null;
    key: LivePaintKey;
  }[],
): Mutation {
  return {
    op: "batch",
    args: {
      ops: leaves.map((leaf) =>
        stampDrawMetadata(
          leaf.id,
          withLivePaintKey(leaf.envelope, leaf.key, null),
        ),
      ),
    },
  };
}

/** The DELETE batch — remove materialised face fills. One batch ⇒ one
 *  undo step. */
export function livePaintDeleteBatchFor(ids: readonly ElementId[]): Mutation {
  return {
    op: "batch",
    args: {
      ops: ids
        .filter((id) => typeof id.id === "string")
        .map((id) => ({
          op: "deleteFrame" as const,
          args: { frameId: id.id as string },
        })),
    },
  };
}

// -------------------------------------------------------- host: the part

type PartsHost = RecipeHost;

/** Read the recipes out of the container part (empty on a read failure). */
export async function readLivePaintLibrary(
  host: PartsHost,
): Promise<LivePaintLibrary> {
  try {
    return parseLivePaintLibrary(await readRecipeBytes(host, LIVE_PAINT_PART));
  } catch (e) {
    host.log.warn(`live paint: recipe read failed (${String(e)})`);
    return emptyLibrary();
  }
}

/** Write the recipes back. `false` = it did not persist (the write was
 *  refused) — logged, never thrown. */
export async function writeLivePaintLibrary(
  host: PartsHost,
  library: LivePaintLibrary,
): Promise<boolean> {
  try {
    await writeRecipeBytes(
      host,
      LIVE_PAINT_PART,
      serializeLivePaintLibrary(library),
    );
    // A part write is not a document event: without this an open panel
    // shows no row for a face the bucket just painted (the recipe is
    // written AFTER the artwork is inserted).
    announceRecipeChange(host);
    return true;
  } catch (e) {
    host.log.warn(`live paint: recipe write failed (${String(e)})`);
    return false;
  }
}

// -------------------------------------------------- host: document reads

/** The recipe's members as typed `ElementId`s, in the recorded order. */
export function livePaintInputs(group: LivePaintRecipe): ElementId[] {
  return group.inputs.map((i) => ({ kind: i.kind, id: i.id }) as ElementId);
}

/** Every leaf carrying a live-paint link, split by which one — a parse
 *  of the shared link index (`../link-index`), which walks the document
 *  once per revision for every feature at once. */
export async function livePaintLinks(
  host: BundleHost,
  groupId?: string,
): Promise<{
  members: { id: ElementId; ref: LivePaintMemberRef }[];
  fills: { id: ElementId; ref: LivePaintFillRef }[];
  edges: { id: ElementId; ref: LivePaintEdgeRef }[];
}> {
  const members: { id: ElementId; ref: LivePaintMemberRef }[] = [];
  const fills: { id: ElementId; ref: LivePaintFillRef }[] = [];
  const edges: { id: ElementId; ref: LivePaintEdgeRef }[] = [];
  const { linked } = await linkIndex(host).snapshot();
  for (const { id, envelope: env } of linked) {
    const member = livePaintMemberOf(env);
    if (member && (groupId === undefined || member.group === groupId)) {
      members.push({ id, ref: member });
    }
    const fill = livePaintFillOf(env);
    if (fill && (groupId === undefined || fill.group === groupId)) {
      fills.push({ id, ref: fill });
    }
    const edge = livePaintEdgeOf(env);
    if (edge && (groupId === undefined || edge.group === groupId)) {
      edges.push({ id, ref: edge });
    }
  }
  members.sort((a, b) => a.ref.index - b.ref.index);
  return { members, fills, edges };
}

/** The recipe the current selection belongs to — a member, a fill, or
 *  (when the selection carries no link) the ONLY recipe in the library.
 *  Null when there is nothing to act on. `known` is the library when the
 *  caller has just read it. */
export async function selectedLivePaintGroup(
  host: BundleHost,
  known?: LivePaintLibrary,
): Promise<LivePaintRecipe | null> {
  const library = known ?? (await readLivePaintLibrary(host));
  if (library.groups.length === 0) return null;
  const index = linkIndex(host);
  for (const id of host.selection.get()) {
    const env = await index.envelopeOf(id);
    const group =
      livePaintMemberOf(env)?.group ??
      livePaintFillOf(env)?.group ??
      livePaintEdgeOf(env)?.group ??
      null;
    if (group) {
      const found = findLivePaintGroup(library, group);
      if (found) return found;
    }
  }
  return library.groups.length === 1 ? library.groups[0]! : null;
}

/** The recipe named by `groupId`, or the selection's, or null. */
export async function resolveLivePaintGroup(
  host: BundleHost,
  groupId: unknown,
): Promise<LivePaintRecipe | null> {
  if (typeof groupId === "string" && groupId.length > 0) {
    return findLivePaintGroup(await readLivePaintLibrary(host), groupId);
  }
  return selectedLivePaintGroup(host);
}

/** The live arrangement of a recipe's members, in PAGE space: what
 *  {@link livePaintArrangement} answers. */
export interface LivePaintArrangement {
  faces: RegionFace[];
  pageId: string;
  pageOrigin: PageOrigin;
  complete: boolean;
  /** The faces a gap opens (engine ADR 1395): closed only by a segment
   *  no member draws, so not paintable. A gap the group's gap size closes
   *  opens none. */
  opened: ReadonlySet<string>;
  /** The gaps that open a face, in PAGE space (engine ADR 1395). */
  gaps: PageGap[];
  /** The gaps no wider than the group's gap size, treated as closed. */
  bridged: PageGap[];
  /** Every edge, in PAGE space (engine ADR 1508). */
  edges: PageEdge[];
}

/** The live arrangement of a recipe's members, in PAGE space. Returns
 *  the faces plus the page they live on. A refusal is surfaced (the
 *  engine's own sentence, at WARN + on the status binding) and answers
 *  `null` — never an empty face list posing as "no regions". `quiet`
 *  (a panel's read on every document revision) reports nothing and
 *  leaves the status binding alone: a refusal there is still `null`. */
export async function livePaintArrangement(
  host: BundleHost,
  group: LivePaintRecipe,
  label: string,
  opts: { quiet?: boolean } = {},
): Promise<LivePaintArrangement | null> {
  const quiet = opts.quiet === true;
  const inputs = livePaintInputs(group);
  if (inputs.length < 2) {
    if (quiet) return null;
    host.log.warn(
      `${label}: "${group.name}" records ${inputs.length} member(s) — a planar ` +
        "arrangement needs at least two paths",
    );
    return null;
  }
  const read = await host.document.pathAnchors(inputs[0]!).catch(() => null);
  const result = await readPlanarRegions(host, inputs, undefined, true);
  if (!result || !result.found) {
    if (!quiet) reportPlanarRefusal(host, label, result);
    return null;
  }
  if (!result.complete && !quiet) {
    host.log.warn(
      `${label}: the arrangement is INCOMPLETE — the ${result.faces.length} ` +
        "face(s) listed are real, but they do not tile the union (a sliver " +
        "was missed), so some region has no id to paint",
    );
  }
  const pageId = read?.pageId ?? (await resolveTargetPage(host));
  if (!pageId) {
    if (!quiet)
      host.log.warn(`${label}: no target page for "${group.name}" — no-op`);
    return null;
  }
  const matrix = read?.itemTransform ?? null;
  if (!quiet) publishOnScreen(host, BIND_PATHFINDER_STATUS, null);
  const edges = (result.edges ?? []).map((e) => edgeToPageSpace(e, matrix));
  const all = (result.gaps ?? []).map((g) => gapToPageSpace(g, matrix));
  const bridged = all.filter((g) => gapClosure(g, edges, group.gapSize ?? 0));
  const shut = new Set(bridged.map((g) => g.id));
  return {
    faces: result.faces.map((f) => faceToPageSpace(f, matrix)),
    pageId,
    pageOrigin: pageOriginOf(read),
    complete: result.complete,
    opened: new Set(
      result.faces
        .filter((f) => f.gapIds?.some((g) => !shut.has(g)))
        .map((f) => f.id),
    ),
    gaps: all.filter((g) => !shut.has(g.id)),
    bridged,
    edges,
  };
}

/** Resolve the face under a PAGE-space point through the engine's point
 *  query (the door the bucket's cold start uses). Null = no face, or a
 *  refusal (already reported). */
export async function livePaintFaceAt(
  host: BundleHost,
  group: LivePaintRecipe,
  point: readonly [number, number],
  label: string,
): Promise<string | null> {
  const inputs = livePaintInputs(group);
  if (inputs.length < 2) return null;
  const read = await host.document.pathAnchors(inputs[0]!).catch(() => null);
  const matrix = (read?.itemTransform ?? null) as Affine | null;
  // PAGE → RAW path space: the arrangement runs in raw space (module
  // header), so the pointer goes back through the frontmost member's
  // transform, the same inverse the shared cache's cold-start uses.
  const local = inverseApplyAffine(matrix, point[0], point[1]);
  if (!local) return null;
  const result: PlanarRegionsWire | null = await readPlanarRegions(
    host,
    inputs,
    [local[0], local[1]],
  );
  if (!result || !result.found) {
    reportPlanarRefusal(host, label, result);
    return null;
  }
  return result.faces[0]?.id ?? null;
}

// ------------------------------------------------------------- appliers

/** What a paint did: the faces and edges on the page now, the ones that
 *  resolve to nothing, and the elements made (fills, then edges). */
export interface LivePaintEmission {
  painted: string[];
  unresolved: string[];
  paintedEdges: string[];
  unresolvedEdges: string[];
  created: ElementId[];
}

const nothingEmitted = (): LivePaintEmission => ({
  painted: [],
  unresolved: [],
  paintedEdges: [],
  unresolvedEdges: [],
  created: [],
});

/** Where a group's fills go among the page's objects, once `stale` is gone:
 *  under the backmost member, so every stroke stays whole, or, when a member
 *  is itself filled, over the frontmost filled one, which would hide them.
 *  Undefined (on top) when the members are not on the page. */
export async function livePaintFillSlot(
  host: BundleHost,
  members: readonly ElementId[],
  stale: readonly ElementId[],
): Promise<number | undefined> {
  const keyOf = (id: { kind: string; id?: unknown }) =>
    `${id.kind}:${String(id.id)}`;
  const wanted = new Set(members.map(keyOf));
  // The page items beside each other: the first list whose nodes have ids.
  const holds = (node: SceneTreeNode): string[] => [
    ...(node.id ? [keyOf(node.id)] : []),
    ...(node.children ?? []).flatMap(holds),
  ];
  let items: SceneTreeNode[] = [];
  for (const spread of await linkIndex(host).tree()) {
    const found = (spread.children ?? []).flatMap(
      (page) => page.children ?? [],
    );
    if (found.some((n) => holds(n).some((k) => wanted.has(k)))) items = found;
  }
  if (items.length === 0) return undefined;
  const filled = new Set<string>();
  await Promise.all(
    members.map(async (id) => {
      const read = await host.document.elementProperties(id).catch(() => null);
      const fill = read?.entries.find(
        (e) => e.path === "frameFillColor",
      )?.value;
      if (fill?.type === "colorRef" && fill.value && !NO_INK.has(fill.value))
        filled.add(keyOf(id));
    }),
  );
  let lowest = Infinity;
  let over = -1;
  items.forEach((node, i) => {
    for (const key of holds(node)) {
      if (!wanted.has(key)) continue;
      lowest = Math.min(lowest, i);
      if (filled.has(key)) over = i;
    }
  });
  const slot = over >= 0 ? over + 1 : lowest;
  const gone = new Set(stale.map(keyOf));
  const before = items
    .slice(0, slot)
    .filter((n) => n.id && gone.has(keyOf(n.id))).length;
  return slot - before;
}

const NO_INK = new Set(["Swatch/None", "Color/None"]);

/** Emit (or re-emit) `faces` and `edges` as real artwork for `group`. ONE
 *  batch ⇒ 1 undo step (module header). */
export async function emitLivePaint(
  host: BundleHost,
  args: {
    group: LivePaintRecipe;
    /** The faces to paint, in order. */
    wanted: readonly LivePaintFaceRecord[];
    /** The edges to paint, in order. */
    edges?: readonly LivePaintEdgeRecord[];
    /** Existing fill and edge elements to replace. */
    stale: readonly ElementId[];
    /** The face each `stale` fill paints, when the caller replaces only
     *  the faces it names (the fill command): the fill of a face that is
     *  refused here stays where it is. */
    staleFaces?: readonly string[];
    /** The arrangement, when the caller has just read it. */
    arrangement?: LivePaintArrangement;
    label: string;
  },
): Promise<LivePaintEmission> {
  const { group, label } = args;
  const arrangement =
    args.arrangement ?? (await livePaintArrangement(host, group, label));
  if (!arrangement) return nothingEmitted();

  const byId = new Map(arrangement.faces.map((f) => [f.id, f]));
  const faces: LivePaintFacePlan[] = [];
  const unresolved: string[] = [];
  const opened: string[] = [];
  for (const want of args.wanted) {
    const face = byId.get(want.face);
    if (!face || arrangement.opened.has(want.face)) {
      unresolved.push(want.face);
      if (face) opened.push(want.face);
      continue;
    }
    faces.push({ face: want.face, fill: want.fill, table: faceTableOf(face) });
  }
  const edges: LivePaintEdgePlan[] = [];
  const unresolvedEdges: string[] = [];
  for (const want of args.edges ?? []) {
    const edge = arrangement.edges.find((e) => e.id === want.edge && e.drawn);
    if (!edge) {
      unresolvedEdges.push(want.edge);
      continue;
    }
    edges.push({
      edge: want.edge,
      stroke: want.stroke,
      weight: want.weight,
      anchors: edge.anchors,
      closed: edge.closed,
    });
  }
  if (opened.length > 0) {
    host.log.warn(
      `${label}: ${opened.length} face(s) are open (${opened.join(", ")}): ` +
        "a member path stops short, so the outline is closed only by a " +
        "segment no member draws (engine ADR 1395). An open face is not " +
        "painted, and the next update removes a fill it has",
    );
  }
  const retired = [
    ...unresolved.filter((f) => !opened.includes(f)),
    ...unresolvedEdges,
  ];
  if (retired.length > 0) {
    host.log.warn(
      `${label}: ${retired.length} recorded id(s) no longer resolve ` +
        `against the current members (${retired.join(", ")}). A face or edge ` +
        "id is worked out from the ORDERED member list, so " +
        "editing a member can retire or renumber one — this is regenerable " +
        "paint, not a live object. Their artwork is removed " +
        "rather than left bounded by geometry that no longer exists",
    );
  }

  const staleFaces = args.staleFaces;
  const stale = staleFaces
    ? args.stale.filter((_, i) => !unresolved.includes(staleFaces[i] ?? ""))
    : args.stale;
  if (faces.length === 0 && edges.length === 0 && stale.length === 0) {
    return { ...nothingEmitted(), unresolved, unresolvedEdges };
  }

  const slot =
    faces.length > 0
      ? await livePaintFillSlot(host, livePaintInputs(group), stale)
      : undefined;
  const plan: LivePaintFillPlan = {
    pageId: arrangement.pageId,
    pageOrigin: arrangement.pageOrigin,
    groupId: group.id,
    faces,
    ...(edges.length > 0 ? { edges } : {}),
    ...(slot !== undefined ? { slot } : {}),
    stale: [...stale],
  };
  const done = {
    painted: faces.map((f) => f.face),
    unresolved,
    paintedEdges: edges.map((e) => e.edge),
    unresolvedEdges,
  };

  const batch = livePaintBatchFor(plan);
  const built = await mutateMinting(host, batch);
  if (built.outcome.applied) {
    const bound = bindMinted(built, batch);
    let created = [
      ...faces.map((_, f) => bound?.byHandle.get(livePaintHandle(f, 0))),
      ...edges.map((_, e) => bound?.byHandle.get(livePaintEdgeHandle(e))),
    ];
    if (created.some((id) => id === undefined)) {
      // The paint IS on the page, and the engine's account does not match
      // the batch. Each element carries its link: ask the document.
      host.log.debug(
        `${label}: the batch applied but did not account for its paint — ` +
          "reading it back by its links",
      );
      const linked = await livePaintLinks(host, group.id);
      created = [
        ...faces.map(
          (f) => linked.fills.find((l) => l.ref.face === f.face)?.id,
        ),
        ...edges.map(
          (e) => linked.edges.find((l) => l.ref.edge === e.edge)?.id,
        ),
      ];
    }
    return {
      ...done,
      created: created.filter((id): id is ElementId => id !== undefined),
    };
  }
  host.log.debug(
    `${label}: the one-batch paint was refused ` +
      `(${JSON.stringify(built.outcome.error)}) — falling back to the ` +
      "stepwise lane (insert, then finish)",
  );
  return emitLivePaintStepwise(host, plan, done, label);
}

/** THE STEPWISE LANE — batch 1 inserts, batch 2 finishes: TWO batches ⇒
 *  2 undo steps (ONE when there is nothing to insert and the finish is
 *  deletes only). The flow as it was before `bindCreated` reached the
 *  contract, kept as the fallback. */
async function emitLivePaintStepwise(
  host: BundleHost,
  plan: LivePaintFillPlan,
  done: Omit<LivePaintEmission, "created">,
  label: string,
): Promise<LivePaintEmission> {
  const failed = (created: ElementId[]): LivePaintEmission => ({
    ...done,
    painted: [],
    paintedEdges: [],
    created,
  });
  const edgeCount = plan.edges?.length ?? 0;
  let bindings: LivePaintFaceBinding[] = [];
  let edges: ElementId[] = [];
  if (plan.faces.length + edgeCount > 0) {
    const inserted = await mutateMinting(host, livePaintInsertBatchFor(plan));
    if (!inserted.outcome.applied) {
      host.log.warn(
        `${label}: paint insert rejected by engine: ${JSON.stringify(
          inserted.outcome.error,
        )}`,
      );
      return failed([]);
    }
    const minted = mintedLeaves(inserted);
    const fills = minted.length - edgeCount;
    const bound = bindLivePaintFaces(plan, minted.slice(0, fills));
    if (!bound) {
      host.log.warn(
        `${label}: expected ${livePaintContourCounts(plan).reduce(
          (n, c) => n + c,
          edgeCount,
        )} inserted contours, found ${minted.length} — leaving the insert in ` +
          "place, not linking it",
      );
      return failed(minted);
    }
    bindings = bound;
    edges = minted.slice(fills);
  }
  const created = [...bindings.map((b) => b.keep), ...edges];
  const finished = await host.document.mutate(
    livePaintFinishBatchFor({ plan, bindings, edges }),
  );
  if (!finished.applied) {
    host.log.warn(
      `${label}: paint/link batch rejected by engine: ${JSON.stringify(
        finished.error,
      )}`,
    );
    return failed(created);
  }
  return { ...done, created };
}

/** MAKE GROUP — record the selection as a Live Paint recipe.
 *
 *  The arrangement is PROBED first, so a selection the engine will not
 *  arrange (past the 12-input cap, or carrying an element with no path
 *  geometry) is refused with the engine's own sentence BEFORE a recipe
 *  exists — rather than becoming a group that can never paint. ONE batch
 *  ⇒ 1 undo step for the member stamps; the recipe part is not on the
 *  undo stack. */
export async function applyMakeLivePaintGroup(
  host: BundleHost,
  payload?: { name?: unknown },
): Promise<LivePaintRecipe | null> {
  host = oneStep(host);
  const label = MAKE_LIVE_PAINT_GROUP_COMMAND_ID;
  const ordered = (await selectionTopToBottom(host)).filter((id) =>
    LIVE_PAINT_KINDS.has(id.kind),
  );
  if (ordered.length < 2) {
    host.log.warn(
      `${label}: needs at least 2 path-bearing elements selected (have ` +
        `${ordered.length}) — a Live Paint group is the planar arrangement of ` +
        "its members, and one path divides nothing",
    );
    return null;
  }
  if (ordered.length > MAX_PLANAR_INPUTS) {
    host.log.warn(
      `${label}: ${ordered.length} members selected — the engine's planar ` +
        `arrangement takes at most ${MAX_PLANAR_INPUTS}. Asking anyway so the ` +
        "engine's own refusal is what the user sees",
    );
  }
  const probe = await readPlanarRegions(host, ordered);
  if (!probe || !probe.found) {
    reportPlanarRefusal(host, label, probe);
    return null;
  }
  publishOnScreen(host, BIND_PATHFINDER_STATUS, null);
  if (!probe.complete) {
    host.log.warn(
      `${label}: the arrangement is INCOMPLETE — ${probe.faces.length} face(s) ` +
        "resolved, but they do not tile the union, so at least one region " +
        "cannot be painted",
    );
  }

  const library = await readLivePaintLibrary(host);
  const id = mintLivePaintId(library);
  const name =
    typeof payload?.name === "string" && payload.name.trim().length > 0
      ? payload.name.trim()
      : `Live Paint ${library.groups.length + 1}`;
  const group: LivePaintRecipe = {
    id,
    name,
    inputs: ordered.map((e) => ({ kind: e.kind, id: String(e.id) })),
    faces: [],
  };
  const members: { id: ElementId; envelope: PluginMetadataEnvelope | null }[] =
    [];
  for (const element of ordered) {
    members.push({
      id: element,
      envelope: await host.document.getMetadata(element).catch(() => null),
    });
  }
  const outcome = await host.document.mutate(
    livePaintMemberBatchFor(id, members),
  );
  if (!outcome.applied) {
    host.log.warn(
      `${label}: member stamp rejected by engine: ${JSON.stringify(
        outcome.error,
      )} — the recipe is written, but the members carry no link`,
    );
  }
  if (
    !(await writeLivePaintLibrary(host, upsertLivePaintGroup(library, group)))
  ) {
    return null;
  }
  host.log.info(
    `${label}: "${name}" records ${ordered.length} member(s) and resolves ` +
      `${probe.faces.length} face(s). This is a REGENERABLE recipe, not a live ` +
      "object: editing a member does not repaint anything — run Regenerate",
  );
  return group;
}

/** FILL FACE(S) — paint the named faces (or the face under a page
 *  point). ONE batch ⇒ 1 undo step, however many faces. */
export async function applyFillLivePaintFace(
  host: BundleHost,
  payload?: {
    groupId?: unknown;
    face?: unknown;
    faces?: unknown;
    fill?: unknown;
    x?: unknown;
    y?: unknown;
  },
): Promise<string[]> {
  host = oneStep(host);
  const label = FILL_LIVE_PAINT_FACE_COMMAND_ID;
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  if (!group) {
    host.log.warn(
      `${label}: no Live Paint group resolved from the payload or the ` +
        "selection — make one first",
    );
    return [];
  }
  const fill =
    typeof payload?.fill === "string" && payload.fill.length > 0
      ? payload.fill
      : payload?.fill === null
        ? null
        : LIVE_PAINT_DEFAULT_FILL;

  let ids: string[] = [];
  if (Array.isArray(payload?.faces)) {
    ids = payload.faces.filter((f): f is string => typeof f === "string");
  } else if (typeof payload?.face === "string") {
    ids = [payload.face];
  } else if (typeof payload?.x === "number" && typeof payload?.y === "number") {
    const at = await livePaintFaceAt(
      host,
      group,
      [payload.x, payload.y],
      label,
    );
    if (at) ids = [at];
  }
  if (ids.length === 0) {
    host.log.debug(`${label}: no face named or resolved — no-op`);
    return [];
  }
  return fillLivePaintFaces(host, group, ids, fill, label);
}

/** The shared fill path — used by the command and by the bucket tool, so
 *  there is one write lane and one recipe update. */
export async function fillLivePaintFaces(
  host: BundleHost,
  group: LivePaintRecipe,
  faces: readonly string[],
  fill: string | null,
  label: string,
): Promise<string[]> {
  host = oneStep(host);
  const links = await livePaintLinks(host, group.id);
  const replaced = links.fills.filter((f) => faces.includes(f.ref.face));
  const result = await emitLivePaint(host, {
    group,
    wanted: faces.map((face) => ({ face, fill })),
    stale: replaced.map((f) => f.id),
    staleFaces: replaced.map((f) => f.ref.face),
    label,
  });
  if (result.painted.length === 0) return [];
  let next = group;
  for (const face of result.painted) next = withLivePaintFace(next, face, fill);
  const library = await readLivePaintLibrary(host);
  await writeLivePaintLibrary(host, upsertLivePaintGroup(library, next));
  return result.painted;
}

/** SELECT FACES — put the materialised fills of the named faces (or of
 *  every painted face) on the selection, so they can be restyled or
 *  deleted with the ordinary tools. A face with NO paint has no element
 *  to select; that is the persistent-object gap, and it is reported
 *  rather than silently returning nothing. */
export async function applySelectLivePaintFaces(
  host: BundleHost,
  payload?: {
    groupId?: unknown;
    faces?: unknown;
    face?: unknown;
    edges?: unknown;
  },
): Promise<ElementId[]> {
  host = oneStep(host);
  const label = SELECT_LIVE_PAINT_FACES_COMMAND_ID;
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  if (!group) {
    host.log.warn(`${label}: no Live Paint group resolved — no-op`);
    return [];
  }
  let wanted: string[] | null = null;
  if (Array.isArray(payload?.faces)) {
    wanted = payload.faces.filter((f): f is string => typeof f === "string");
  } else if (typeof payload?.face === "string") {
    wanted = [payload.face];
  } else if (Array.isArray(payload?.edges)) wanted = [];
  const edges = Array.isArray(payload?.edges) ? payload.edges : [];
  const links = await livePaintLinks(host, group.id);
  const chosen = links.fills.filter(
    (f) => wanted === null || wanted.includes(f.ref.face),
  );
  const missing = (wanted ?? []).filter(
    (face) => !links.fills.some((f) => f.ref.face === face),
  );
  if (missing.length > 0) {
    host.log.warn(
      `${label}: face(s) ${missing.join(", ")} carry no paint, so there is ` +
        "NOTHING TO SELECT — a painted face becomes artwork, and an unpainted " +
        "face has nothing to select yet. Fill it first",
    );
  }
  const ids = [
    ...chosen.map((f) => f.id),
    ...links.edges.filter((e) => edges.includes(e.ref.edge)).map((e) => e.id),
  ];
  await host.selection.set(ids);
  return ids;
}

/** DELETE FACE — remove a painted face's artwork and forget its paint.
 *  ONE batch ⇒ 1 undo step. */
export async function applyDeleteLivePaintFace(
  host: BundleHost,
  payload?: { groupId?: unknown; face?: unknown; faces?: unknown },
): Promise<string[]> {
  host = oneStep(host);
  const label = DELETE_LIVE_PAINT_FACE_COMMAND_ID;
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  if (!group) {
    host.log.warn(`${label}: no Live Paint group resolved — no-op`);
    return [];
  }
  const wanted = Array.isArray(payload?.faces)
    ? payload.faces.filter((f): f is string => typeof f === "string")
    : typeof payload?.face === "string"
      ? [payload.face]
      : [];
  if (wanted.length === 0) {
    host.log.warn(`${label}: no face named in the payload — no-op`);
    return [];
  }
  const links = await livePaintLinks(host, group.id);
  const doomed = links.fills.filter((f) => wanted.includes(f.ref.face));
  if (doomed.length > 0) {
    const outcome = await host.document.mutate(
      livePaintDeleteBatchFor(doomed.map((f) => f.id)),
    );
    if (!outcome.applied) {
      host.log.warn(
        `${label}: rejected by engine: ${JSON.stringify(outcome.error)}`,
      );
      return [];
    }
  }
  let next = group;
  for (const face of wanted) next = withoutLivePaintFace(next, face);
  const library = await readLivePaintLibrary(host);
  await writeLivePaintLibrary(host, upsertLivePaintGroup(library, next));
  return wanted;
}

/** RELEASE — drop the recipe and every link, keeping ALL the artwork:
 *  the members stay members and the painted faces stay as ordinary
 *  filled paths. ONE batch ⇒ 1 undo step for every link together, the
 *  recipe's removal included. */
export async function applyReleaseLivePaint(
  host: BundleHost,
  payload?: { groupId?: unknown },
): Promise<boolean> {
  host = oneStep(host);
  const label = RELEASE_LIVE_PAINT_COMMAND_ID;
  const group = await resolveLivePaintGroup(host, payload?.groupId);
  if (!group) {
    host.log.warn(`${label}: no Live Paint group resolved — no-op`);
    return false;
  }
  const links = await livePaintLinks(host, group.id);
  // The envelopes the links were just parsed from, not a re-read.
  const index = linkIndex(host);
  const leaves: {
    id: ElementId;
    envelope: PluginMetadataEnvelope | null;
    key: LivePaintKey;
  }[] = [];
  for (const m of links.members) {
    leaves.push({
      id: m.id,
      envelope: await index.envelopeOf(m.id),
      key: "livePaintMember",
    });
  }
  for (const f of links.fills) {
    leaves.push({
      id: f.id,
      envelope: await index.envelopeOf(f.id),
      key: "livePaintFill",
    });
  }
  for (const e of links.edges) {
    leaves.push({
      id: e.id,
      envelope: await index.envelopeOf(e.id),
      key: "livePaintEdge",
    });
  }
  if (leaves.length > 0) {
    const outcome = await host.document.mutate(
      livePaintReleaseBatchFor(leaves),
    );
    if (!outcome.applied) {
      host.log.warn(
        `${label}: unlink rejected by engine: ${JSON.stringify(outcome.error)}`,
      );
      return false;
    }
  }
  const library = await readLivePaintLibrary(host);
  host.log.info(
    `${label}: "${group.name}" released — ${links.members.length} member(s) ` +
      `and ${links.fills.length + links.edges.length} painted face(s) and edge(s) ` +
      "keep their artwork; nothing " +
      "can be regenerated from it any more",
  );
  return writeLivePaintLibrary(
    host,
    removeLivePaintGroupFrom(library, group.id),
  );
}
