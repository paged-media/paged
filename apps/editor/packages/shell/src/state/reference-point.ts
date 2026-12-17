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

// THE REFERENCE POINT (Direct Layout §3, "Reference point"; editor ADR
// 1252): one of nine origins, held once per editor and resolved against
// whatever is selected, so the control bar's X / Y / W / H, the
// inspector's Transform section, the Transform panel, the Free Transform
// tool and the fields' arrow steps all turn, read and resize about the
// SAME point. It replaced three pivots that disagreed: a bar with none
// (X / Y were the left and top edges, W / H kept the left edge), an
// inspector anchor in each panel's local state, and the Free Transform
// tool's own setting.
//
// WHERE THE NINE POINTS ARE. On one page item, on its own box in its own
// axes: the box turns with the item (the bar's rotation), and a mirror is
// undone, so "top left" is the point the user sees at the top left of the
// turned box, never the mirrored inner corner. The decomposition is the
// engine's (`decompose_transform`: R(θ) · F · S, the reflection folded into
// X while |θ| ≤ 90°, else into Y with θ − 180°), so the angle the bar shows
// and the box the points sit on agree. On several items, a group or an item
// with a shear: on the selection's page box, axis-aligned.
//
// X / Y read where the chosen point is on the page; typing them moves the
// selection rigidly so the point lands there. W / H read the box's size in
// its own axes; typing them resizes the inner box about the point, which
// stays where it was on the page whatever the rotation or mirror, with W
// and H linked when proportions are linked.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "./editor-scope";

/** The nine origins, row-major: 0 is the top left, 4 the centre, 8 the
 *  bottom right (the grid's cells and IDML's nine-point vocabulary). */
export type ReferenceOrigin = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export const REFERENCE_ORIGINS: readonly ReferenceOrigin[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8,
];

/** The compass names of the origins (the Free Transform tool's keys). */
export const ORIGIN_KEYS = [
  "nw",
  "n",
  "ne",
  "w",
  "c",
  "e",
  "sw",
  "s",
  "se",
] as const;
export type OriginKey = (typeof ORIGIN_KEYS)[number];

/** The default origin: the top left, InDesign's default and the edges the
 *  bar and the inspector showed before there was one point. */
export const DEFAULT_ORIGIN: ReferenceOrigin = 0;

export function isReferenceOrigin(value: unknown): value is ReferenceOrigin {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 8
  );
}

export function originKey(origin: ReferenceOrigin): OriginKey {
  return ORIGIN_KEYS[origin];
}

export function originOfKey(key: string): ReferenceOrigin | null {
  const i = (ORIGIN_KEYS as readonly string[]).indexOf(key);
  return i < 0 ? null : (i as ReferenceOrigin);
}

/** An origin as fractions of a box, as the user sees the box. */
export function originFractions(origin: ReferenceOrigin): {
  fx: number;
  fy: number;
} {
  return { fx: (origin % 3) / 2, fy: Math.floor(origin / 3) / 2 };
}

// ------------------------------------------------------------ the frame

/** An item transform `[a, b, c, d, tx, ty]` (null: the identity). */
export type ItemTransform = readonly number[] | null | undefined;

/** One page item as the engine holds it: its inner box `[top, left,
 *  bottom, right]` and the transform onto the page. */
export interface ReferenceLeaf {
  bounds: readonly number[];
  transform: ItemTransform;
}

/** An axis-aligned box on the page, in points. */
export interface ReferenceBox {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** The engine's decomposition of an item transform (paged-mutate's
 *  `decompose_transform`): M = R(angle) · F · S, F the mirror. */
export interface TransformParts {
  angleDeg: number;
  scaleX: number;
  scaleY: number;
  shear: number;
  flipH: boolean;
  flipV: boolean;
}

const EPS = 1e-6;

export function decomposeTransform(m: ItemTransform): TransformParts {
  const [a, b, c, d] = m ?? [1, 0, 0, 1];
  const det = a * d - b * c;
  const flipH = det < 0;
  const sign = flipH ? -1 : 1;
  const a2 = sign * a;
  const b2 = sign * b;
  const scaleX = Math.hypot(a2, b2);
  let angleDeg = scaleX === 0 ? 0 : (Math.atan2(b2, a2) * 180) / Math.PI;
  const scaleY = scaleX === 0 ? 0 : (sign * det) / scaleX;
  const shear = scaleX === 0 ? 0 : (a2 * c + b2 * d) / (scaleX * scaleX);
  if (flipH && Math.abs(angleDeg) > 90 + 1e-3) {
    angleDeg = angleDeg > 0 ? angleDeg - 180 : angleDeg + 180;
    return { angleDeg, scaleX, scaleY, shear, flipH: false, flipV: true };
  }
  return { angleDeg, scaleX, scaleY, shear, flipH, flipV: false };
}

/** Does the item keep a box in its own axes (no shear, not degenerate)?
 *  Only then do the nine points sit on its own box and W / H resize it. */
export function keepsOwnBox(m: ItemTransform): boolean {
  const p = decomposeTransform(m);
  return Math.abs(p.shear) < EPS && p.scaleX > EPS && p.scaleY > EPS;
}

function apply(m: ItemTransform, x: number, y: number): [number, number] {
  const [a, b, c, d, tx, ty] = m ?? [1, 0, 0, 1, 0, 0];
  return [a * x + c * y + tx, b * x + d * y + ty];
}

/** The inner-box fractions of an origin on a leaf: the mirror undone. */
export function localFractions(
  origin: ReferenceOrigin,
  m: ItemTransform,
): { fx: number; fy: number } {
  const { fx, fy } = originFractions(origin);
  const p = decomposeTransform(m);
  return { fx: p.flipH ? 1 - fx : fx, fy: p.flipV ? 1 - fy : fy };
}

/** The page box of a leaf: its inner box's corners through its transform. */
export function pageBoxOf(leaf: ReferenceLeaf): ReferenceBox {
  const [top, left, bottom, right] = leaf.bounds;
  const pts = [
    apply(leaf.transform, left!, top!),
    apply(leaf.transform, right!, top!),
    apply(leaf.transform, right!, bottom!),
    apply(leaf.transform, left!, bottom!),
  ];
  return {
    top: Math.min(...pts.map((p) => p[1])),
    left: Math.min(...pts.map((p) => p[0])),
    bottom: Math.max(...pts.map((p) => p[1])),
    right: Math.max(...pts.map((p) => p[0])),
  };
}

/**
 * What X / Y / W / H read for a selection: the chosen point on the page,
 * the size in the box's own axes, and whether that box is the item's own
 * (`own`: one leaf with no shear) or the page box of the selection.
 */
export interface ReferenceReadout {
  x: number;
  y: number;
  width: number;
  height: number;
  own: boolean;
  /** The item's turn and mirror (0 and none for a page box). */
  angleDeg: number;
  flipH: boolean;
  flipV: boolean;
}

/** The readout of one leaf that keeps its own box. */
export function leafReadout(
  origin: ReferenceOrigin,
  leaf: ReferenceLeaf,
): ReferenceReadout {
  const [top, left, bottom, right] = leaf.bounds as [
    number,
    number,
    number,
    number,
  ];
  const parts = decomposeTransform(leaf.transform);
  if (!keepsOwnBox(leaf.transform)) return boxReadout(origin, pageBoxOf(leaf));
  const w = right - left;
  const h = bottom - top;
  const { fx, fy } = localFractions(origin, leaf.transform);
  const [x, y] = apply(leaf.transform, left + fx * w, top + fy * h);
  return {
    x,
    y,
    width: Math.abs(w * parts.scaleX),
    height: Math.abs(h * parts.scaleY),
    own: true,
    angleDeg: parts.angleDeg,
    flipH: parts.flipH,
    flipV: parts.flipV,
  };
}

/** The readout of a page box (several items, a group, a sheared item). */
export function boxReadout(
  origin: ReferenceOrigin,
  box: ReferenceBox,
): ReferenceReadout {
  const { fx, fy } = originFractions(origin);
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  return {
    x: box.left + fx * width,
    y: box.top + fy * height,
    width,
    height,
    own: false,
    angleDeg: 0,
    flipH: false,
    flipV: false,
  };
}

/** The move that puts the chosen point at `(x, y)` (either may be null:
 *  that axis stays). */
export function moveDelta(
  readout: ReferenceReadout,
  x: number | null,
  y: number | null,
): [number, number] {
  return [x === null ? 0 : x - readout.x, y === null ? 0 : y - readout.y];
}

/** The size a resize asks for, with linked proportions: the other side
 *  follows the ratio of the size it had. */
export function linkedSize(
  readout: Pick<ReferenceReadout, "width" | "height">,
  width: number | null,
  height: number | null,
  linked: boolean,
): { width: number; height: number } {
  const w0 = readout.width;
  const h0 = readout.height;
  if (!linked) return { width: width ?? w0, height: height ?? h0 };
  if (width !== null && w0 > EPS) return { width, height: (h0 * width) / w0 };
  if (height !== null && h0 > EPS) return { width: (w0 * height) / h0, height };
  return { width: width ?? w0, height: height ?? h0 };
}

/**
 * The inner bounds `[top, left, bottom, right]` of a leaf resized to
 * `width` × `height` (in its own axes, as the readout reads them) about the
 * chosen point: the point's inner position stays, so its page position
 * stays under the unchanged transform, turned or mirrored. Null for a leaf
 * that does not keep its own box.
 */
export function resizedBounds(
  origin: ReferenceOrigin,
  leaf: ReferenceLeaf,
  width: number,
  height: number,
): [number, number, number, number] | null {
  if (!keepsOwnBox(leaf.transform)) return null;
  const [top, left, bottom, right] = leaf.bounds as [
    number,
    number,
    number,
    number,
  ];
  const parts = decomposeTransform(leaf.transform);
  const w = right - left;
  const h = bottom - top;
  const nw = width / parts.scaleX;
  const nh = height / parts.scaleY;
  const { fx, fy } = localFractions(origin, leaf.transform);
  const nleft = left + fx * (w - nw);
  const ntop = top + fy * (h - nh);
  return [ntop, nleft, ntop + nh, nleft + nw];
}

/** A page box resized about the chosen point (several items: the box a
 *  scale would fill). */
export function resizedBox(
  origin: ReferenceOrigin,
  box: ReferenceBox,
  width: number,
  height: number,
): ReferenceBox {
  const { fx, fy } = originFractions(origin);
  const left = box.left + fx * (box.right - box.left - width);
  const top = box.top + fy * (box.bottom - box.top - height);
  return { top, left, bottom: top + height, right: left + width };
}

/** The unit-square position of an origin on a leaf's turned box, for a
 *  tool that maps the unit square onto the box's quad (the Free Transform
 *  tool): the mirror undone, as everywhere else. */
export function originUv(
  origin: ReferenceOrigin,
  m: ItemTransform,
): [number, number] {
  const { fx, fy } = localFractions(origin, m);
  return [fx, fy];
}

// ------------------------------------------------------------ the store

/** The editor's transform reference: the origin and whether W and H are
 *  linked. */
export interface TransformReference {
  origin: ReferenceOrigin;
  linked: boolean;
}

export const DEFAULT_TRANSFORM_REFERENCE: TransformReference = {
  origin: DEFAULT_ORIGIN,
  linked: false,
};

/** One per editor: the bar, the inspector, the Transform panel and the
 *  Free Transform tool read and write the same one. */
export const REFERENCE_POINT = scoped(
  "referencePoint",
  (): ValueStore<TransformReference> =>
    createValueStore(DEFAULT_TRANSFORM_REFERENCE),
);

/** `scope`'s transform reference (a tool, a command, a test). */
export function referencePointOf(
  scope: EditorScope,
): ValueStore<TransformReference> {
  return scope.get(REFERENCE_POINT);
}

/** Set the origin, keeping the link. */
export function setReferenceOrigin(
  store: ValueStore<TransformReference>,
  origin: ReferenceOrigin,
): void {
  const now = store.get();
  if (now.origin !== origin) store.set({ ...now, origin });
}

/** Link or unlink W and H, keeping the origin. */
export function setLinkedProportions(
  store: ValueStore<TransformReference>,
  linked: boolean,
): void {
  const now = store.get();
  if (now.linked !== linked) store.set({ ...now, linked });
}

/** This editor's transform reference, and the doors to change it. */
export function useReferencePoint(): TransformReference & {
  setOrigin: (origin: ReferenceOrigin) => void;
  setLinked: (linked: boolean) => void;
} {
  const store = useScoped(REFERENCE_POINT);
  const value = useSyncExternalStore(store.subscribe, store.get, store.get);
  return {
    ...value,
    setOrigin: (origin) => setReferenceOrigin(store, origin),
    setLinked: (linked) => setLinkedProportions(store, linked),
  };
}
