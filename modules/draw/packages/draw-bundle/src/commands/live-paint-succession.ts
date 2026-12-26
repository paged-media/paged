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

// WHAT BECAME OF A PAINTED REGION (draw ADR 378). A face's id is the list of
// paths over it and its number among the faces with the same list, and an
// edge's id is much the same, so an edit can renumber, split or join them.
// The update compares the paint on the page with the faces and edges there
// are now:
//
//   · one successor: the paint moves to it;
//   · several (the region was split), or one that differently painted
//     regions became (they were joined): a QUESTION, and until it is
//     answered the record and its artwork stay as they are;
//   · none: the paint is lost, and the update says so.
//
// Pure.

import {
  flattenAnchorPath,
  flattenAnchorRun,
  nearestOnPolyline,
  pointInFlatPath,
  type AnchorTable,
} from "@paged-media/vector-geometry";
import {
  prepareRegions,
  regionAt,
  type RegionFace,
} from "@paged-media/vector-tools";

import { edgePolyline, type PageEdge } from "../handlers/planar-regions";

/** Something only a person can decide about an edited group. */
export interface LivePaintQuestion {
  /** Names the question; the answer is given under it. */
  id: string;
  kind: "split" | "merged";
  target: "face" | "edge";
  /** The painted ids it is about, and what they became. */
  from: string[];
  to: string[];
  /** The swatches concerned (null: no fill). */
  paints: (string | null)[];
}

/** An answer: `"all"` (paint every part), `"none"`, or, for joined regions,
 *  the swatch to keep. */
export type LivePaintAnswers = Readonly<Record<string, string>>;

export interface Succession<R> {
  /** The records as they are to be painted now. */
  next: R[];
  /** Records a question is open on: left as they are, artwork included. */
  waiting: R[];
  lost: R[];
  questions: LivePaintQuestion[];
}

type Point = [number, number];

/** Points spread over the inside of a closed outline. */
function insidePoints(table: Pick<AnchorTable, "anchors" | "subpathStarts">) {
  const flat = flattenAnchorPath(table.anchors, table.subpathStarts);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const a of table.anchors) {
    for (const [x, y] of [a.anchor, a.left, a.right]) {
      [x0, y0] = [Math.min(x0, x), Math.min(y0, y)];
      [x1, y1] = [Math.max(x1, x), Math.max(y1, y)];
    }
  }
  for (const n of [16, 64]) {
    const out: Point[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const p: Point = [
          x0 + ((i + 0.5) * (x1 - x0)) / n,
          y0 + ((j + 0.5) * (y1 - y0)) / n,
        ];
        if (pointInFlatPath(p, flat)) out.push(p);
      }
    }
    if (out.length >= 12 || n === 64) return { flat, points: out };
  }
  return { flat, points: [] };
}

/** Turn "record → successors" into what happens to each record. */
function settle<R>(args: {
  target: "face" | "edge";
  records: readonly R[];
  idOf: (r: R) => string;
  paintOf: (r: R) => string | null;
  repaint: (r: R, id: string) => R;
  withPaint: (r: R, paint: string) => R;
  became: ReadonlyMap<string, readonly string[]>;
  answers: LivePaintAnswers;
}): Succession<R> {
  const { records, idOf, paintOf, answers, target } = args;
  const claims = new Map<string, R[]>();
  for (const r of records) {
    for (const id of args.became.get(idOf(r)) ?? []) {
      claims.set(id, [...(claims.get(id) ?? []), r]);
    }
  }
  const questions: LivePaintQuestion[] = [];
  const waiting = new Set<R>();
  /** New id → the paint a person chose for it (null: none). */
  const chosen = new Map<string, string | null>();
  for (const [id, by] of claims) {
    const paints = [...new Set(by.map(paintOf))];
    if (paints.length < 2) continue;
    const question: LivePaintQuestion = {
      id: `merged:${target}:${by.map(idOf).join("+")}`,
      kind: "merged",
      target,
      from: by.map(idOf),
      to: [id],
      paints,
    };
    const answer = answers[question.id];
    if (answer === undefined) {
      questions.push(question);
      by.forEach((r) => waiting.add(r));
    } else chosen.set(id, answer === "none" ? null : answer);
  }
  const dropped = new Set<R>();
  for (const r of records) {
    const to = args.became.get(idOf(r)) ?? [];
    if (to.length < 2 || waiting.has(r)) continue;
    const question: LivePaintQuestion = {
      id: `split:${target}:${idOf(r)}`,
      kind: "split",
      target,
      from: [idOf(r)],
      to: [...to],
      paints: [paintOf(r)],
    };
    const answer = answers[question.id];
    if (answer === undefined) {
      questions.push(question);
      waiting.add(r);
    } else if (answer === "none") dropped.add(r);
  }
  // An id a waiting record holds cannot be given to another one.
  for (let grew = true; grew;) {
    grew = false;
    const held = new Set([...waiting].map(idOf));
    for (const r of records) {
      if (waiting.has(r)) continue;
      if ((args.became.get(idOf(r)) ?? []).some((id) => held.has(id))) {
        waiting.add(r);
        grew = true;
      }
    }
  }
  const next = new Map<string, R>();
  const lost: R[] = [];
  for (const r of records) {
    if (waiting.has(r) || dropped.has(r)) continue;
    const to = args.became.get(idOf(r)) ?? [];
    if (to.length === 0) lost.push(r);
    for (const id of to) {
      if (next.has(id)) continue;
      const pick = chosen.get(id);
      if (pick === null) continue;
      const at = args.repaint(r, id);
      next.set(id, pick === undefined ? at : args.withPaint(at, pick));
    }
  }
  return { next: [...next.values()], waiting: [...waiting], lost, questions };
}

const signatureOf = (face: string) => face.split("#")[0]!;
/** A share of a region too small to be a part of it. */
const SLIVER = 0.05;

/** What became of painted faces. `before` is each one's fill on the page
 *  (page space); a face with none is followed by its id alone. */
export function faceSuccession<
  R extends { face: string; fill: string | null },
>(args: {
  records: readonly R[];
  before: ReadonlyMap<string, AnchorTable>;
  faces: readonly RegionFace[];
  /** Faces a gap opens: nothing can be painted there. */
  opened: ReadonlySet<string>;
  answers?: LivePaintAnswers;
}): Succession<R> {
  const { faces, opened } = args;
  const present = new Set(faces.map((f) => f.id));
  const recorded = new Set(args.records.map((r) => r.face));
  const alike = new Map<string, RegionFace[]>();
  for (const f of faces) {
    const key = signatureOf(f.id);
    alike.set(key, [...(alike.get(key) ?? []), f]);
  }
  const follow = (id: string): string[] => {
    const same = alike.get(signatureOf(id)) ?? [];
    const byId = present.has(id) ? [id] : [];
    if (same.length === 1 && same[0]!.id === id) return byId;
    const table = args.before.get(id);
    if (!table) return byId;
    const old = insidePoints(table);
    if (old.points.length === 0) return byId;
    const shareOf = (among: readonly RegionFace[]) => {
      const regions = prepareRegions(among);
      const count = new Map<string, number>();
      for (const p of old.points) {
        const at = regionAt(regions, p);
        if (at) count.set(at, (count.get(at) ?? 0) + 1 / old.points.length);
      }
      return count;
    };
    const covered = (f: RegionFace) => {
      const { points } = insidePoints({
        anchors: f.anchors as AnchorTable["anchors"],
        subpathStarts: [...(f.subpathStarts ?? [0])],
      });
      const inside = points.filter((p) => pointInFlatPath(p, old.flat));
      return points.length > 0 ? inside.length / points.length : 0;
    };
    if (same.length > 0) {
      const share = shareOf(same);
      const to = same.filter(
        (f) => (share.get(f.id) ?? 0) >= SLIVER || covered(f) >= 0.5,
      );
      return to.length > 0 ? to.map((f) => f.id) : byId;
    }
    // No face is under the same paths any more: the one that took its
    // place, if there is one and nobody painted it.
    const share = shareOf(faces);
    return faces
      .filter(
        (f) =>
          !recorded.has(f.id) &&
          (share.get(f.id) ?? 0) >= 0.5 &&
          covered(f) >= 0.5,
      )
      .map((f) => f.id);
  };
  const became = new Map(
    args.records.map((r) => [
      r.face,
      follow(r.face).filter((id) => !opened.has(id)),
    ]),
  );
  return settle({
    target: "face",
    records: args.records,
    idOf: (r) => r.face,
    paintOf: (r) => r.fill,
    repaint: (r, face) => ({ ...r, face }),
    withPaint: (r, fill) => ({ ...r, fill }),
    became,
    answers: args.answers ?? {},
  });
}

const drawersOf = (edge: string) => edge.split("~")[0]!;
/** How near a point is to be on an edge, in pt. */
const ON_EDGE = 0.25;

/** `n` points spread evenly along a polyline, its ends left out. */
function along(line: readonly Point[], n: number): Point[] {
  const steps = line.slice(1).map((p, i) => {
    const from = line[i]!;
    return { from, to: p, length: Math.hypot(p[0] - from[0], p[1] - from[1]) };
  });
  const total = steps.reduce((sum, s) => sum + s.length, 0);
  const out: Point[] = [];
  for (let k = 1; k <= n; k++) {
    let left = (total * k) / (n + 1);
    const step = steps.find((s) => {
      if (left <= s.length) return true;
      left -= s.length;
      return false;
    });
    if (!step || step.length === 0) continue;
    const t = left / step.length;
    out.push([
      step.from[0] + (step.to[0] - step.from[0]) * t,
      step.from[1] + (step.to[1] - step.from[1]) * t,
    ]);
  }
  return out;
}

/** How many drawn edges the paths of `id` have. */
export const edgesAlike = (edges: readonly PageEdge[], id: string): number =>
  edges.filter((e) => e.drawn && drawersOf(e.id) === drawersOf(id)).length;

/** What became of painted edges. `before` is each one's path on the page. */
export function edgeSuccession<
  R extends { edge: string; stroke: string; of?: number },
>(args: {
  records: readonly R[];
  before: ReadonlyMap<string, AnchorTable>;
  edges: readonly PageEdge[];
  answers?: LivePaintAnswers;
}): Succession<R> {
  const drawn = args.edges.filter((e) => e.drawn);
  const follow = (r: R): string[] => {
    const drawers = new Set(drawersOf(r.edge).split("-"));
    const table = args.before.get(r.edge);
    if (table && table.anchors.length > 1) {
      const line = flattenAnchorRun(table.anchors, {
        close: table.subpathOpen?.[0] === false,
      });
      const near = drawn.filter((e) =>
        e.inputs.some((i) => drawers.has(String(i))),
      );
      const hits = new Map<string, number>();
      let on = 0;
      const samples = along(line, 25);
      for (const p of samples) {
        const hit = near.find((e) => {
          const at = nearestOnPolyline(p, edgePolyline(e));
          return at !== null && at.distance <= ON_EDGE;
        });
        if (!hit) continue;
        on++;
        hits.set(hit.id, (hits.get(hit.id) ?? 0) + 1);
      }
      // It is still where it was: the edges it lies on, and the short ones
      // that lie on it.
      if (samples.length > 0 && on / samples.length >= 0.6) {
        return near
          .filter((e) => {
            if ((hits.get(e.id) ?? 0) > 1) return true;
            const middle = along(edgePolyline(e), 1)[0];
            const at = middle && nearestOnPolyline(middle, line);
            return at !== undefined && at !== null && at.distance <= ON_EDGE;
          })
          .map((e) => e.id);
      }
    }
    // Its path moved: the id holds while the path has as many edges.
    const held =
      drawn.some((e) => e.id === r.edge) &&
      (r.of === undefined || r.of === edgesAlike(drawn, r.edge));
    return held ? [r.edge] : [];
  };
  return settle({
    target: "edge",
    records: args.records,
    idOf: (r) => r.edge,
    paintOf: (r) => r.stroke,
    repaint: (r, edge) => ({ ...r, edge, of: edgesAlike(drawn, edge) }),
    withPaint: (r, stroke) => ({ ...r, stroke }),
    became: new Map(args.records.map((r) => [r.edge, follow(r)])),
    answers: args.answers ?? {},
  });
}
