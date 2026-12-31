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

// ENVELOPE DISTORT (draw ADR 367) — the geometry of the engine's
// `envelope` effect entry, for the tool that edits one. The engine (`paged-vector-fx::envelope`) draws it: the
// item's tight source box bent through `rows` × `columns` bicubic Bézier
// patches whose control NET is `(3·rows+1) × (3·columns+1)` points,
// row-major, each in the box's unit square. `envelopePoint` is the
// engine's map, written again here for the tool's overlay and hit tests
// (the engine is the one that draws; this only shows where).
//
// A NODE is a patch corner (net row and column both multiples of 3); its
// HANDLES are the net points one step away along the mesh lines, and a
// node drag carries them along, as Illustrator's envelope mesh does.

import { bernstein, evalCubic } from "./bezier";
import type { AnchorTriple, Vec2, Vec2Mut } from "./types";

/** A control net, row-major, in the box's unit square. */
export type EnvelopeNet = Vec2Mut[];

/** An axis-aligned box: `x`, `y` its top left. */
export interface EnvelopeBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Illustrator's limit on either side of an envelope mesh. */
export const ENVELOPE_MAX_CELLS = 50;

/** The control points a `rows` × `columns` net holds. */
export const netLength = (rows: number, columns: number) =>
  (3 * rows + 1) * (3 * columns + 1);

/** The net index of row `i`, column `j` (control-point coordinates). */
export const netIndex = (columns: number, i: number, j: number) =>
  i * (3 * columns + 1) + j;

/** The flat net: the item as drawn. */
export function flatNet(rows: number, columns: number): EnvelopeNet {
  const nr = 3 * rows;
  const nc = 3 * columns;
  const out: EnvelopeNet = [];
  for (let i = 0; i <= nr; i++)
    for (let j = 0; j <= nc; j++) out.push([j / nc, i / nr]);
  return out;
}

/** Whether `net` is a whole `rows` × `columns` net of finite points. */
export function isNet(
  net: readonly Vec2[] | null | undefined,
  rows: number,
  columns: number,
): net is EnvelopeNet {
  return (
    Array.isArray(net) &&
    net.length === netLength(rows, columns) &&
    net.every(
      (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
    )
  );
}

/** The engine's map: `(u, v)` of the box's unit square to where the
 *  envelope sends it, in the unit square. The preview twin of
 *  `paged_vector_fx::envelope::envelope_point`, held to its numbers by
 *  `test/vector-fx-parity.spec.ts`. */
export function envelopePoint(
  net: readonly Vec2[],
  rows: number,
  columns: number,
  u: number,
  v: number,
): Vec2Mut {
  const cell = (t: number, n: number): [number, number] => {
    const x = t * n;
    const i = Math.min(n - 1, Math.max(0, Math.floor(x)));
    return [i, x - i];
  };
  const [c, s] = cell(u, columns);
  const [r, t] = cell(v, rows);
  const bu = bernstein(s);
  const bv = bernstein(t);
  let x = 0;
  let y = 0;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const p = net[netIndex(columns, 3 * r + i, 3 * c + j)]!;
      const w = bv[i]! * bu[j]!;
      x += w * p[0];
      y += w * p[1];
    }
  return [x, y];
}

/** From the unit square to the box, and back. */
export const fromUnit = (b: EnvelopeBox, p: Vec2): Vec2Mut => [
  b.x + p[0] * b.w,
  b.y + p[1] * b.h,
];
export const toUnit = (b: EnvelopeBox, p: Vec2): Vec2Mut => [
  (p[0] - b.x) / b.w,
  (p[1] - b.y) / b.h,
];

/** The handles of node `(r, c)` (patch-corner coordinates): the net
 *  points one step along the mesh lines that meet there. */
export function nodeHandles(
  rows: number,
  columns: number,
  r: number,
  c: number,
): number[] {
  const i = 3 * r;
  const j = 3 * c;
  const out: number[] = [];
  if (i > 0) out.push(netIndex(columns, i - 1, j));
  if (i < 3 * rows) out.push(netIndex(columns, i + 1, j));
  if (j > 0) out.push(netIndex(columns, i, j - 1));
  if (j < 3 * columns) out.push(netIndex(columns, i, j + 1));
  return out;
}

/** Move control point `index` to `to`; a node carries its handles. */
export function moveNetPoint(
  net: readonly Vec2[],
  rows: number,
  columns: number,
  index: number,
  to: Vec2,
): EnvelopeNet {
  const out: EnvelopeNet = net.map((p) => [p[0], p[1]]);
  const from = net[index];
  if (!from) return out;
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  out[index] = [to[0], to[1]];
  const stride = 3 * columns + 1;
  const i = Math.floor(index / stride);
  const j = index % stride;
  if (i % 3 === 0 && j % 3 === 0)
    for (const h of nodeHandles(rows, columns, i / 3, j / 3)) {
      const p = out[h]!;
      out[h] = [p[0] + dx, p[1] + dy];
    }
  return out;
}

/** The cubic `p` restricted to `[a, b]` (de Casteljau, twice). */
function restrictCubic(
  p: readonly [Vec2, Vec2, Vec2, Vec2],
  a: number,
  b: number,
): [Vec2Mut, Vec2Mut, Vec2Mut, Vec2Mut] {
  const lerp = (x: Vec2, y: Vec2, t: number): Vec2Mut => [
    x[0] + (y[0] - x[0]) * t,
    x[1] + (y[1] - x[1]) * t,
  ];
  const split = (
    q: readonly [Vec2, Vec2, Vec2, Vec2],
    t: number,
  ): [
    [Vec2Mut, Vec2Mut, Vec2Mut, Vec2Mut],
    [Vec2Mut, Vec2Mut, Vec2Mut, Vec2Mut],
  ] => {
    const p01 = lerp(q[0], q[1], t);
    const p12 = lerp(q[1], q[2], t);
    const p23 = lerp(q[2], q[3], t);
    const p012 = lerp(p01, p12, t);
    const p123 = lerp(p12, p23, t);
    const m = lerp(p012, p123, t);
    return [
      [[q[0][0], q[0][1]], p01, p012, m],
      [m, p123, p23, [q[3][0], q[3][1]]],
    ];
  };
  // [0, b] first, then the part of it from a.
  const left =
    b >= 1
      ? (p.map((q) => [q[0], q[1]]) as [Vec2Mut, Vec2Mut, Vec2Mut, Vec2Mut])
      : split(p, b)[0];
  if (a <= 0) return left;
  return split(left, b <= 0 ? 0 : a / b)[1];
}

/** The tight box of an anchor run (closed when `closed`). */
export function runBox(
  anchors: readonly AnchorTriple[],
  closed: boolean,
): EnvelopeBox | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const n = anchors.length;
  const segs = closed ? n : n - 1;
  const take = (p: Vec2) => {
    x0 = Math.min(x0, p[0]);
    y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]);
    y1 = Math.max(y1, p[1]);
  };
  for (const a of anchors) take(a.anchor);
  for (let k = 0; k < segs; k++) {
    const a = anchors[k]!;
    const b = anchors[(k + 1) % n]!;
    // Sampled finely: the extrema between anchors, to well under a
    // hundredth of a point on any outline a page holds.
    for (let s = 1; s < 64; s++)
      take(evalCubic(a.anchor, a.right, b.left, b.anchor, s / 64));
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** The mesh lines of a net (every patch edge), each as a polyline of
 *  `samples + 1` points in the unit square — what the tool draws. */
export function meshLines(
  net: readonly Vec2[],
  rows: number,
  columns: number,
  samples = 16,
): Vec2Mut[][] {
  const out: Vec2Mut[][] = [];
  for (let r = 0; r <= rows; r++) {
    const line: Vec2Mut[] = [];
    for (let s = 0; s <= samples * columns; s++)
      line.push(
        envelopePoint(net, rows, columns, s / (samples * columns), r / rows),
      );
    out.push(line);
  }
  for (let c = 0; c <= columns; c++) {
    const line: Vec2Mut[] = [];
    for (let s = 0; s <= samples * rows; s++)
      line.push(
        envelopePoint(net, rows, columns, c / columns, s / (samples * rows)),
      );
    out.push(line);
  }
  return out;
}

/** Split column `c` of the net at `s` (0..1 within it): one column more,
 *  the same surface (Illustrator's mesh tool adding a mesh line). */
export function splitColumn(
  net: readonly Vec2[],
  rows: number,
  columns: number,
  c: number,
  s: number,
): EnvelopeNet {
  const nr = 3 * rows;
  const out: EnvelopeNet = [];
  for (let i = 0; i <= nr; i++) {
    const row = net.slice(
      netIndex(columns, i, 0),
      netIndex(columns, i, 3 * columns) + 1,
    );
    const seg = row.slice(3 * c, 3 * c + 4) as unknown as [
      Vec2,
      Vec2,
      Vec2,
      Vec2,
    ];
    const a = restrictCubic(seg, 0, s);
    const b = restrictCubic(seg, s, 1);
    out.push(
      ...row.slice(0, 3 * c).map((p): Vec2Mut => [p[0], p[1]]),
      ...a,
      ...b.slice(1),
      ...row.slice(3 * c + 4).map((p): Vec2Mut => [p[0], p[1]]),
    );
  }
  return out;
}

/** Split row `r` of the net at `t`: one row more, the same surface. */
export function splitRow(
  net: readonly Vec2[],
  rows: number,
  columns: number,
  r: number,
  t: number,
): EnvelopeNet {
  // The transposed net's column split.
  const nc = 3 * columns;
  const nr = 3 * rows;
  const tr: Vec2Mut[] = [];
  for (let j = 0; j <= nc; j++)
    for (let i = 0; i <= nr; i++) {
      const p = net[netIndex(columns, i, j)]!;
      tr.push([p[0], p[1]]);
    }
  const split = splitColumn(tr, columns, rows, r, t);
  const out: EnvelopeNet = [];
  const nr2 = nr + 3;
  for (let i = 0; i <= nr2; i++)
    for (let j = 0; j <= nc; j++) out.push(split[j * (nr2 + 1) + i]!);
  return out;
}

/** Which cell `(r, c)` and where in it `(s, t)` a unit-square point of
 *  the FLAT parameter domain is. */
export function cellOf(
  rows: number,
  columns: number,
  u: number,
  v: number,
): { r: number; c: number; s: number; t: number } {
  const cu = Math.min(columns - 1, Math.max(0, Math.floor(u * columns)));
  const rv = Math.min(rows - 1, Math.max(0, Math.floor(v * rows)));
  return { r: rv, c: cu, s: u * columns - cu, t: v * rows - rv };
}

/** The parameter `(u, v)` whose image is nearest `p` (unit square), by a
 *  coarse search refined by Newton-free bisection — the tool's way from
 *  a click on the bent mesh back to where in the mesh it is. */
export function invertEnvelope(
  net: readonly Vec2[],
  rows: number,
  columns: number,
  p: Vec2,
): { u: number; v: number; distance: number } {
  let best = { u: 0, v: 0, distance: Infinity };
  const n = 8 * Math.max(rows, columns);
  for (let a = 0; a <= n; a++)
    for (let b = 0; b <= n; b++) {
      const q = envelopePoint(net, rows, columns, a / n, b / n);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < best.distance) best = { u: a / n, v: b / n, distance: d };
    }
  let step = 1 / n;
  for (let k = 0; k < 200 && step > 1e-9; k++) {
    let moved = false;
    for (const [du, dv] of [
      [step, 0],
      [-step, 0],
      [0, step],
      [0, -step],
    ] as const) {
      const u = Math.min(1, Math.max(0, best.u + du));
      const v = Math.min(1, Math.max(0, best.v + dv));
      const q = envelopePoint(net, rows, columns, u, v);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < best.distance) {
        best = { u, v, distance: d };
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  return best;
}
