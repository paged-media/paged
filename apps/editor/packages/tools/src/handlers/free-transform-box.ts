/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The Free Transform box (editor ADR 295) as the Control bar and the tool
// share it: the box of a selection, its reference points, the live distort
// batch and the numeric shear. The tool's handler, which acts on a press,
// is free-transform-tool.ts and loads when the tool is first armed (Direct
// Layout BUD-2); this is what the bar reads from the first paint.

import type {
  ElementGeometryItem,
  ElementId,
  GestureAnchor,
  Mutation,
  PathAnchorsResult,
} from "@paged-media/client";
import {
  originFractions,
  originOfKey,
  originUv,
  type ReferenceOrigin,
} from "@paged-media/shell";
import {
  affineToMatrix3,
  applyMatrix3,
  invert3,
  quadCentre,
  unitToQuad,
  type BoxMode,
  type BoxPoint,
  type BoxQuad,
} from "@paged-media/plugin-sdk";
import { runBox, type AnchorTriple } from "@paged-media/vector-geometry";

export const FREE_TRANSFORM_TOOL_ID = "paged.tool.freeTransform";

/** The nine reference points of the Control bar's grid. */
export type ReferenceKey =
  "nw" | "n" | "ne" | "w" | "c" | "e" | "sw" | "s" | "se";

export const REFERENCE_KEYS: readonly ReferenceKey[] = [
  "nw",
  "n",
  "ne",
  "w",
  "c",
  "e",
  "sw",
  "s",
  "se",
];

/** Each reference point in the box's unit square. */
export const REFERENCE_UV: Readonly<Record<ReferenceKey, BoxPoint>> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  w: [0, 0.5],
  c: [0.5, 0.5],
  e: [1, 0.5],
  sw: [0, 1],
  s: [0.5, 1],
  se: [1, 1],
};

export const BOX_MODES: readonly BoxMode[] = [
  "freeTransform",
  "constrain",
  "freeDistort",
  "perspective",
];

/** The box the tool works on: its page, its corners (page-local pt) and
 *  the items it stands for. */
export interface FreeTransformBox {
  pageId: string;
  quad: BoxQuad;
  targets: ElementId[];
  geometry: ElementGeometryItem[];
}

/** An item transform `[a, b, c, d, tx, ty]` applied to a point. */
const apply = (
  t: readonly number[] | null | undefined,
  x: number,
  y: number,
): BoxPoint => (t ? applyMatrix3(affineToMatrix3(t), [x, y]) : [x, y]);

/**
 * The box of a selection's geometry, as the selection chrome draws it: one
 * item's own (turned) box; several items' union box on the page the first
 * of them is on. Null when nothing has a page.
 */
export function freeTransformBoxOf(
  geometry: readonly ElementGeometryItem[],
): FreeTransformBox | null {
  const placed = geometry.filter((g) => g?.pageId);
  if (placed.length === 0) return null;
  const pageId = placed[0]!.pageId!;
  if (placed.length === 1) {
    const g = placed[0]!;
    const [top, left, bottom, right] = g.bounds;
    const t = g.itemTransform;
    return {
      pageId,
      quad: [
        apply(t, left, top),
        apply(t, right, top),
        apply(t, right, bottom),
        apply(t, left, bottom),
      ],
      targets: [g.id],
      geometry: [g],
    };
  }
  const onPage = placed.filter((g) => g.pageId === pageId);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const g of onPage) {
    const [top, left, bottom, right] = g.bounds;
    for (const [x, y] of [
      apply(g.itemTransform, left, top),
      apply(g.itemTransform, right, top),
      apply(g.itemTransform, right, bottom),
      apply(g.itemTransform, left, bottom),
    ]) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return {
    pageId,
    quad: [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ],
    // Every selected item moves, wherever its box is drawn.
    targets: placed.map((g) => g.id),
    geometry: placed,
  };
}

/** A reference key's point on the box. */
export function referencePointOf(quad: BoxQuad, key: ReferenceKey): BoxPoint {
  const h = unitToQuad(quad);
  return h ? applyMatrix3(h, REFERENCE_UV[key]) : quadCentre(quad);
}

/** The editor's reference origin on a Free Transform box (editor ADR
 *  1254): on one item's turned box with its mirror undone, on the union
 *  box of several. */
export function originPointOf(
  box: FreeTransformBox,
  origin: ReferenceOrigin,
): BoxPoint {
  const h = unitToQuad(box.quad);
  if (!h) return quadCentre(box.quad);
  const one = box.geometry.length === 1 ? box.geometry[0] : null;
  const uv: BoxPoint = one
    ? originUv(origin, one.itemTransform)
    : (() => {
        const { fx, fy } = originFractions(origin);
        return [fx, fy] as BoxPoint;
      })();
  return applyMatrix3(h, uv);
}

/** A Free Transform reference key as the editor's origin. */
export function originOfReferenceKey(key: ReferenceKey): ReferenceOrigin {
  return originOfKey(key) ?? 4;
}

/** Why an item cannot be distorted destructively, or null when it can
 *  (it draws from a path of its own the map can rewrite). */
export function distortRefusal(g: ElementGeometryItem): string | null {
  const kind = (g.id as { kind: string }).kind;
  if (kind === "textFrame") return "a text frame";
  if (kind === "group") return "a group";
  if (kind === "rectangle" && g.hasImage) return "a placed image";
  if (
    kind !== "rectangle" &&
    kind !== "oval" &&
    kind !== "polygon" &&
    kind !== "graphicLine"
  )
    return `a ${kind}`;
  return null;
}

/** One effect-stack entry as the wire reads and writes it. */
type StackEntry = { kind: string; enabled?: boolean; [field: string]: unknown };

/** The identity corners of the live Free Distort (the unit square). */
const UNIT_CORNERS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** What the live distort of one target is written from: its path (own
 *  space), its item transform and its object effect stack. */
export interface DistortTarget {
  id: ElementId;
  path: Pick<PathAnchorsResult, "anchors" | "subpathStarts" | "subpathOpen">;
  itemTransform: readonly number[] | null;
  entries: readonly StackEntry[];
}

/** The tight box of a path in its own space (`[x, y, w, h]`), the box the
 *  engine's `free_distort` maps (`Shape::bounds`). */
function tightBox(
  path: DistortTarget["path"],
): { x: number; y: number; w: number; h: number } | null {
  const anchors = path.anchors as unknown as AnchorTriple[];
  const starts = path.subpathStarts.length > 0 ? path.subpathStarts : [0];
  let box: { x: number; y: number; w: number; h: number } | null = null;
  for (let k = 0; k < starts.length; k++) {
    const run = anchors.slice(starts[k], starts[k + 1] ?? anchors.length);
    const b = runBox(run, !(path.subpathOpen?.[k] ?? false));
    if (!b) continue;
    if (!box) {
      box = b;
      continue;
    }
    const x0 = Math.min(box.x, b.x);
    const y0 = Math.min(box.y, b.y);
    const x1 = Math.max(box.x + box.w, b.x + b.w);
    const y1 = Math.max(box.y + box.h, b.y + b.h);
    box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  return box;
}

/** The stack entries a read `frameEffectStack` value holds. */
export function stackEntriesOf(value: unknown): StackEntry[] {
  if (Array.isArray(value)) return value as StackEntry[];
  const v = value as { type?: string; value?: unknown } | null | undefined;
  const inner = v?.type === "effectStack" ? v.value : v;
  const entries = (inner as { entries?: unknown } | null | undefined)?.entries;
  return Array.isArray(entries) ? (entries as StackEntry[]) : [];
}

/**
 * The batch that writes a distorted box as each target's LIVE Free
 * Distort: the target's current corners (its head `freeDistort` entry, or
 * the unit square) are taken through its item transform onto the page,
 * through `map`, and back into its own space and its tight box's unit
 * square. `map` takes page-local pt to page-local pt and is projective,
 * so the result is exact. Null when no target can take it (no area).
 */
export function liveDistortBatchFor(
  targets: readonly DistortTarget[],
  map: (p: BoxPoint) => BoxPoint,
): Mutation | null {
  const ops: Mutation[] = [];
  for (const t of targets) {
    const box = tightBox(t.path);
    if (!box || box.w <= 1e-9 || box.h <= 1e-9) continue;
    const m = t.itemTransform ?? [1, 0, 0, 1, 0, 0];
    const inv = invert3(affineToMatrix3(m));
    if (!inv) continue;
    const head = t.entries[0];
    const current =
      head?.kind === "freeDistort" && head.enabled !== false
        ? ((head.corners as [number, number][] | undefined) ?? UNIT_CORNERS)
        : UNIT_CORNERS;
    const corners = current.map(([u, v]) => {
      const page = map(apply(m, box.x + u * box.w, box.y + v * box.h));
      const [x, y] = applyMatrix3(inv, page);
      return [(x - box.x) / box.w, (y - box.y) / box.h] as [number, number];
    });
    if (!corners.every(([u, v]) => Number.isFinite(u) && Number.isFinite(v)))
      continue;
    const entry: StackEntry =
      head?.kind === "freeDistort"
        ? { ...head, enabled: true, corners }
        : { kind: "freeDistort", enabled: true, corners };
    const entries =
      head?.kind === "freeDistort"
        ? [entry, ...t.entries.slice(1)]
        : [entry, ...t.entries];
    ops.push({
      op: "setElementProperty",
      args: {
        elementId: t.id,
        path: "frameEffectStack",
        value: { type: "effectStack", value: { entries } },
      },
    } as Mutation);
  }
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}

/** The gesture doors a numeric shear drives. */
export interface ShearClient {
  beginGesture(
    nodes: ElementId[],
    gesture: { kind: "shear" },
    anchor: GestureAnchor,
  ): Promise<number>;
  updateGesture(
    handle: number,
    delta: [number, number],
    modifiers: { shift: boolean; alt: boolean },
  ): Promise<unknown>;
  commitGesture(handle: number): Promise<unknown>;
  cancelGesture(handle: number): Promise<unknown>;
}

/**
 * A NUMERIC shear of the box's items by `degrees` along x about `pivot`
 * (the Control bar's field): the engine's shear arm driven once — begin,
 * one update, commit — so one undo step. The anchor sits one lever above
 * the pivot; the delta is `tan(angle)` times that lever.
 */
export async function shearSelectionBy(
  client: ShearClient,
  box: FreeTransformBox,
  pivot: BoxPoint,
  degrees: number,
): Promise<void> {
  const k = Math.tan((degrees * Math.PI) / 180);
  if (!Number.isFinite(k) || Math.abs(k) < 1e-9) return;
  const lever = -100;
  const h = await client.beginGesture(
    box.targets,
    { kind: "shear" },
    {
      pageId: box.pageId,
      pointInPage: [pivot[0], pivot[1] + lever],
      pivotInPage: pivot,
      shearAxis: "x",
    },
  );
  try {
    await client.updateGesture(h, [k * lever, 0], { shift: false, alt: false });
    await client.commitGesture(h);
  } catch (err) {
    await client.cancelGesture(h).catch(() => {});
    throw err;
  }
}
