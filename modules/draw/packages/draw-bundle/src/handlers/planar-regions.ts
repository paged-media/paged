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

// THE PLANAR-ARRANGEMENT SEAM (B-22, engine protocol v57) — one place
// that reads the engine's planar map, one place that caches it, one
// place that reports a refusal. Extracted when Live Paint became the
// arrangement's SECOND gesture consumer (`handlers/shape-builder.ts` was
// the first, and now imports from here): two tools resolving the same
// faces through two copies of the same round-trip is precisely the drift
// this repo's no-second-copy rule exists to prevent.
//
// ---------------------------------------------------------- the door
// `host.document.planarRegions(elementIds, point?)` (RFI K-11), which
// answers the full `PlanarRegionsResult`.
//
// THREE ANSWERS, NEVER FLATTENED (the shape K-11 also settled on):
//   · `found: false` + `reason`  — a REFUSAL. The caps are 1000 inputs and
//     100 000 faces, behind a work budget (engine ADR 1019), and the
//     engine refuses past any of them; it never truncates.
//   · `found: true, complete: false` — the faces listed are real but do
//     not tile the union (a region thinner than the kernel's grid).
//   · `found: true, complete: true` — the whole arrangement.
// Collapsing any of these into "no regions" would be a lie, so a refusal
// goes to WARN *and* onto the shared pathfinder status binding.
//
// -------------------------------------------------------- the caching
// The arrangement is read ONCE PER GESTURE SCOPE, not once per
// pointermove: the full enumeration (no `point`) is cached keyed by the
// ORDERED input ids, and every later hover is a LOCAL point-in-path test
// against the cached outlines. The `point` form is still used for
// exactly two situations:
//   · COLD START — the first sample after the cache was dropped, so the
//     highlight appears immediately rather than one round trip late;
//   · FULL-ENUMERATION REFUSAL — past the face cap or the work budget
//     the full enumeration refuses; the point form is asked instead, at
//     one round trip per move (it refuses on the same budget). The log
//     says so once.
//
// -------------------------------------------------------- the space
// The engine's arrangement runs in the FIRST input's own path space, every
// other input mapped into it (engine ADR 1504). So a page-space pointer is
// mapped through the inverse of the first input's itemTransform on the way
// in, and face outlines back through it on the way out: exact whatever the
// inputs' transforms are.
//
// That matrix is read ONCE per gesture scope and dropped with the cache
// (`frontmostTransform` below) — it costs the frontmost input's whole
// anchor table, and the point lane used to pay that per query. It is the
// PAGE-space transform, the one the pointer and `insertPath` speak; the
// same read's `pageOrigin` comes with it (`pageOrigin()`), for a commit
// that writes the STORED transform (`../page-origin.ts`).

import type {
  BundleHost,
  ElementId,
  PlanarEdge,
  PlanarFace,
  PlanarGap,
  PlanarRegionsResult,
} from "@paged-media/plugin-api";
import {
  applyAffine,
  flattenAnchorRun,
  inverseApplyAffine,
  nearestOnPolyline,
  type Affine,
} from "@paged-media/vector-geometry";
import type { RegionFace } from "@paged-media/vector-tools";

import { BIND_PATHFINDER_STATUS } from "../commands/pathfinder-region";
import { pageOriginOf, SPREAD_ORIGIN, type PageOrigin } from "../page-origin";
import { hostHere, publishOnScreen } from "../open-document";

/** The engine's input cap (`paged_mutate::planar::MAX_PLANAR_INPUTS`,
 *  engine ADR 1019). Mirrored here ONLY so a caller can say "1000" before
 *  spending a round trip; the authority is still the engine's own
 *  refusal, which is what gets shown. */
export const MAX_PLANAR_INPUTS = 1000;

/** The engine's face cap (`MAX_PLANAR_FACES`). Same rule: the engine's
 *  sentence is what a user sees, never this number. */
export const MAX_PLANAR_FACES = 100_000;

/** K-11 IS PUBLISHED — these are now ALIASES of the contract's own
 *  types, not local re-declarations. They are kept as names because the
 *  whole bundle refers to them (Shape Builder, Live Paint and the cache
 *  below), and because the "Wire" suffix records where the shape comes
 *  from: this is the engine's answer, not something this repo decides. */
export type PlanarFaceWire = PlanarFace;
export type PlanarRegionsWire = PlanarRegionsResult;

/** Stable cache/identity key for an ORDERED input set. Order matters: a
 *  face's signature indexes into the request list, so the same elements
 *  in a different order are a different arrangement. */
export function planarInputKey(ids: readonly ElementId[]): string {
  return ids
    .map((i) => `${i.kind}:${String((i as { id: unknown }).id)}`)
    .join("|");
}

/** The ONE planar-arrangement round trip in this bundle, now over the
 *  PUBLISHED `host.document.planarRegions` facade rather than a raw
 *  `client.send` (K-11 landed in `0.2.28-canary.0`).
 *
 *  `null` is NARROWER than it used to be, and that is an improvement:
 *  the facade answers a host that cannot serve the door as a REFUSAL
 *  carrying the engine's reason, so the only `null` left is the
 *  undeclared-capability gate throwing — the one case with nothing to
 *  report. A refusal still arrives as a well-formed `found: false`, and
 *  `reportPlanarRefusal` below is still what puts it in front of the
 *  user. */
export async function readPlanarRegions(
  host: BundleHost,
  ids: readonly ElementId[],
  point?: readonly [number, number],
  edges = false,
): Promise<PlanarRegionsWire | null> {
  try {
    return await host.document.planarRegions(
      ids as ElementId[],
      point ? [point[0], point[1]] : undefined,
      ...(edges ? [{ edges: true }] : []),
    );
  } catch {
    return null;
  }
}

/** Report a refusal the same way everywhere: the engine's own words, at
 *  WARN and on the shared pathfinder status binding. Never an empty face
 *  list presented as "these paths divide into nothing". Returns the
 *  sentence it published. */
export function reportPlanarRefusal(
  host: Pick<BundleHost, "log" | "bindings">,
  label: string,
  result: PlanarRegionsWire | null,
): string {
  const reason =
    result?.reason ??
    (result === null
      ? "this editor version cannot find the regions between paths"
      : "the engine refused the region query (no reason given)");
  host.log.warn(`${label}: ${reason}`);
  publishOnScreen(host, BIND_PATHFINDER_STATUS, reason);
  return reason;
}

/** Map a face's outline from the engine's RAW path space into PAGE
 *  space with `matrix` (the frontmost input's itemTransform) — the form
 *  the machines hit-test in, the overlay draws in, and `insertPath`
 *  accepts. */
export function faceToPageSpace(
  face: PlanarFaceWire,
  matrix: Affine | null,
): RegionFace {
  const at = (p: readonly [number, number]): [number, number] => {
    const q = applyAffine(matrix, p[0], p[1]);
    return [q[0], q[1]];
  };
  return {
    id: face.id,
    anchors: face.anchors.map((a) => ({
      anchor: at(a.anchor),
      left: at(a.left),
      right: at(a.right),
    })),
    subpathStarts: face.subpathStarts,
  };
}

/** A GAP of the arrangement (engine ADR 1395) in PAGE space: where an
 *  open path stops short, so the faces it lists are closed only by the
 *  segment from `from` to `to`, which nobody drew. */
export interface PageGap {
  id: string;
  /** Which member is open there, and which of its subpaths. */
  input: number;
  subpath: number;
  from: [number, number];
  to: [number, number];
  /** Whether `from` / `to` meet no other edge. */
  dangling: [boolean, boolean];
  /** The faces the gap opens. */
  faceIds: string[];
}

/** Map a gap from the engine's RAW path space into PAGE space with
 *  `matrix`, as {@link faceToPageSpace} maps a face. */
export function gapToPageSpace(gap: PlanarGap, matrix: Affine | null): PageGap {
  const at = (p: readonly [number, number]): [number, number] => {
    const q = applyAffine(matrix, p[0], p[1]);
    return [q[0], q[1]];
  };
  return {
    id: gap.id,
    input: gap.input,
    subpath: gap.subpath,
    from: at(gap.from),
    to: at(gap.to),
    dangling: [gap.dangling[0], gap.dangling[1]],
    faceIds: [...gap.faceIds],
  };
}

/** An EDGE of the arrangement (engine ADR 1508) in PAGE space: the part of
 *  a path between two places where paths meet. */
export interface PageEdge {
  id: string;
  /** Indices into the member list. */
  inputs: number[];
  anchors: {
    anchor: [number, number];
    left: [number, number];
    right: [number, number];
  }[];
  closed: boolean;
  /** `false`: it only closes an open path, and nobody drew it. */
  drawn: boolean;
  faceIds: string[];
}

/** Map an edge into PAGE space, as {@link faceToPageSpace} maps a face. */
export function edgeToPageSpace(
  edge: PlanarEdge,
  matrix: Affine | null,
): PageEdge {
  const at = (p: readonly [number, number]): [number, number] => {
    const q = applyAffine(matrix, p[0], p[1]);
    return [q[0], q[1]];
  };
  return {
    id: edge.id,
    inputs: [...edge.inputs],
    anchors: edge.anchors.map((a) => ({
      anchor: at(a.anchor),
      left: at(a.left),
      right: at(a.right),
    })),
    closed: edge.closed,
    drawn: edge.drawn,
    faceIds: [...edge.faceIds],
  };
}

const polylines = new WeakMap<PageEdge, [number, number][]>();

/** `edge` as a polyline, flattened once. */
export function edgePolyline(edge: PageEdge): [number, number][] {
  let line = polylines.get(edge);
  if (!line) {
    line = flattenAnchorRun(edge.anchors, { close: edge.closed });
    polylines.set(edge, line);
  }
  return line;
}

/** The drawn edge nearest `point`, within `reach` pt. */
export function nearestEdge(
  edges: readonly PageEdge[],
  point: readonly [number, number],
  reach: number,
): PageEdge | null {
  let best: { edge: PageEdge; distance: number } | null = null;
  for (const edge of edges) {
    if (!edge.drawn) continue;
    const near = nearestOnPolyline(point, edgePolyline(edge));
    if (near && near.distance <= (best?.distance ?? reach))
      best = { edge, distance: near.distance };
  }
  return best?.edge ?? null;
}

/** What a cache hands back to its owner as answers land. */
export interface RegionCacheHooks {
  /** Prefix for every log line + the refusal binding (`"shapeBuilder"`,
   *  `"livePaintBucket"`, …). */
  label: string;
  /** The FULL enumeration landed: every face, in page space. */
  onFaces(faces: readonly RegionFace[]): void;
  /** A POINT query answered: the face under the sampled point, or null. */
  onPointFace(id: string | null): void;
  /** An input set the engine cannot answer TRUTHFULLY — an OVAL, which
   *  the arrangement reads as its bounding box. Such a set is never asked
   *  here (no enumeration, no point query: either would answer for the box);
   *  its owner resolves it at commit through stand-ins of the real curve
   *  (`oval-stand-ins.ts`). Absent: every set is asked (Live Paint). */
  unanswerable?(ids: readonly ElementId[]): boolean;
  /** Ask for the arrangement's edges too ({@link RegionCache.edges}). */
  edges?: boolean;
}

/** What a sample's answer is FOR — which decides whether a point query
 *  may be skipped.
 *
 *  - `"every"`: a DRAG collects the face under each sample, so each one
 *    is asked and each answer delivered. One round trip per sample while
 *    the cache is cold or face-capped; that is what collection costs.
 *  - `"latest"`: a HOVER only highlights the face under the pointer NOW.
 *    One query in flight at a time; a sample arriving meanwhile replaces
 *    the pending one, and an answer is dropped once it is stale (a newer
 *    sample is waiting, or the full enumeration landed and the owner has
 *    already resolved its real last point locally). Measured before this
 *    existed: a 200-move burst asked for the same arrangement 201 times.
 */
export type SampleNeed = "every" | "latest";

/** The per-gesture arrangement cache (see the module header). */
export interface RegionCache {
  /** Every page-space face outline currently known — the full
   *  enumeration when warm, plus any single faces the point lane
   *  resolved while it was not. */
  faces(): readonly RegionFace[];
  /** The full enumeration as the ENGINE answered it — raw path space,
   *  with each face's signature — or `[]` while cold. What a commit that
   *  builds its result from the faces reads. */
  rawFaces(): readonly PlanarFaceWire[];
  /** Every edge in page space, when the hooks ask for them; `[]` while
   *  cold. */
  edges(): readonly PageEdge[];
  /** The frontmost input's itemTransform (null = identity / unread). */
  matrix(): Affine | null;
  /** The origin of the frontmost input's page in its spread, from the
   *  same read as `matrix()` (`[0, 0]` while cold, or on an engine that
   *  reports none). */
  pageOrigin(): PageOrigin;
  /** True when the FULL enumeration for `ids` is installed. */
  warm(ids: readonly ElementId[]): boolean;
  /** One pointer sample: a no-op while warm, an enumeration + a
   *  cold-start point query while not. Fire-and-forget by design — the
   *  hooks fire when the engine answers. `need` says what the owner
   *  does with the answer (default `"every"`). */
  sample(
    ids: readonly ElementId[],
    point: readonly [number, number],
    need?: SampleNeed,
  ): void;
  /** Invalidate everything (the selection changed, or the document
   *  mutated — either invalidates the geometry it was built from). */
  drop(): void;
}

/** Build a cache bound to `host`. One per gesture handler instance. */
export function createRegionCache(
  host: BundleHost,
  hooks: RegionCacheHooks,
): RegionCache {
  let cached: RegionFace[] = [];
  /** The full enumeration as answered (raw space, signatures). */
  let raw: PlanarFaceWire[] = [];
  let pageEdges: PageEdge[] = [];
  /** `planarInputKey(ids)` the full enumeration was built for; null = cold. */
  let key: string | null = null;
  let transform: Affine | null = null;
  /** The page origin read beside `transform`. */
  let origin: PageOrigin = SPREAD_ORIGIN;
  /** In flight, so a burst of pointermoves issues ONE enumeration. */
  let enumerating = false;
  /** The full enumeration refused (face cap): stay on point queries. */
  let pointQueryOnly = false;
  /** Log the round-trip-per-move degradation once per gesture scope. */
  let warnedPointOnly = false;

  /** The frontmost input's itemTransform, READ ONCE PER GESTURE SCOPE.
   *
   *  It is the one matrix that maps raw ↔ page space (module header),
   *  and the only way to learn it is to read that input's whole anchor
   *  table. The enumeration read it once; the point lane read it again
   *  for EVERY query — and on an arrangement past the face cap, where
   *  the point lane is all there is, that was the frontmost table
   *  across the door on every pointer move (measured: 101 reads and
   *  20 200 anchors for a 100-move hover over a 200-anchor input).
   *
   *  Held as the PROMISE, keyed by the element it was read for, so the
   *  enumeration and the cold-start point query that fire on the same
   *  sample share one read rather than racing two.
   *
   *  It cannot go stale inside a scope: `drop()` clears it, and the
   *  owners call `drop()` on every document change and every change of
   *  the input set — the only two things that can move the matrix. */
  let frontmost: {
    key: string;
    read: Promise<{ matrix: Affine | null; origin: PageOrigin }>;
  } | null = null;

  const frontmostRead = (
    id: ElementId,
  ): Promise<{ matrix: Affine | null; origin: PageOrigin }> => {
    const forKey = planarInputKey([id]);
    if (frontmost?.key === forKey) return frontmost.read;
    const read: NonNullable<typeof frontmost> = {
      key: forKey,
      read: host.document.pathAnchors(id).then(
        (table) => ({
          matrix: table?.itemTransform ?? null,
          origin: pageOriginOf(table),
        }),
        () => {
          // A read that FAILED answers "unknown" this once and is not
          // kept: the next sample asks again, as every sample used to.
          if (frontmost === read) frontmost = null;
          return { matrix: null, origin: SPREAD_ORIGIN };
        },
      ),
    };
    frontmost = read;
    return read.read;
  };
  const frontmostTransform = async (id: ElementId): Promise<Affine | null> =>
    (await frontmostRead(id)).matrix;

  /** Fill the cache for `ids` (ONE full enumeration). */
  const ensure = (ids: readonly ElementId[]): void => {
    const next = planarInputKey(ids);
    if (key === next || enumerating || pointQueryOnly) return;
    enumerating = true;
    const here = hostHere(host);
    void (async () => {
      try {
        // The frontmost input's transform maps raw ↔ page space (module
        // header). Read it with the arrangement so both land together.
        const front = await frontmostRead(ids[0]);
        const result = await readPlanarRegions(
          here,
          ids,
          undefined,
          hooks.edges === true,
        );
        if (!result) return;
        if (!result.found) {
          reportPlanarRefusal(here, hooks.label, result);
          // A face-cap refusal still leaves the POINT query answerable
          // (it has no face cap) — degrade to that rather than to
          // nothing, and say what it costs.
          pointQueryOnly = true;
          return;
        }
        if (!result.complete) {
          host.log.warn(
            `${hooks.label}: the arrangement is INCOMPLETE — the ${result.faces.length} ` +
              `face(s) listed are real, but they do not tile the union (a sliver was missed)`,
          );
        }
        transform = front.matrix;
        origin = front.origin;
        raw = [...result.faces];
        pageEdges = (result.edges ?? []).map((e) =>
          edgeToPageSpace(e, transform),
        );
        cached = result.faces.map((f) => faceToPageSpace(f, transform));
        key = next;
        hooks.onFaces(cached);
      } finally {
        enumerating = false;
      }
    })();
  };

  const isWarm = (ids: readonly ElementId[]): boolean =>
    key === planarInputKey(ids) && !pointQueryOnly;

  /** COLD-START / face-cap path: ask the engine for the single face
   *  under `point`. Resolves to the face id (null = no face there), or
   *  to `undefined` when the engine gave no usable answer. */
  const askPoint = async (
    ids: readonly ElementId[],
    point: readonly [number, number],
  ): Promise<{ face: string | null } | undefined> => {
    const here = hostHere(host);
    const m = (await frontmostTransform(ids[0])) ?? transform;
    const local = inverseApplyAffine(m ?? null, point[0], point[1]);
    if (!local) return undefined;
    const result = await readPlanarRegions(here, ids, [local[0], local[1]]);
    if (!result) return undefined;
    if (!result.found) {
      reportPlanarRefusal(here, hooks.label, result);
      return undefined;
    }
    if (pointQueryOnly && !warnedPointOnly) {
      warnedPointOnly = true;
      host.log.warn(
        `${hooks.label}: the full arrangement exceeded the engine's face cap — ` +
          "hover stays live through the point query, at one round trip per move",
      );
    }
    const face = result.faces[0] ?? null;
    if (face) {
      // Keep the outline available to the overlay even without a full
      // enumeration (one face is still a legible highlight).
      const mapped = faceToPageSpace(face, m ?? null);
      if (!cached.some((f) => f.id === mapped.id)) cached = [...cached, mapped];
    }
    return { face: face ? face.id : null };
  };

  /** `"every"`: ask for this sample and deliver its answer, always. */
  const pointQueryEvery = (
    ids: readonly ElementId[],
    point: readonly [number, number],
  ): void => {
    void (async () => {
      const answer = await askPoint(ids, point);
      if (answer) hooks.onPointFace(answer.face);
    })();
  };

  /** A `"latest"` query is in flight. */
  let latestInFlight = false;
  /** The newest `"latest"` sample that arrived while one was in flight. */
  let pendingLatest: {
    ids: readonly ElementId[];
    point: readonly [number, number];
  } | null = null;

  /** `"latest"`: one in flight, newest-wins, stale answers dropped. */
  const pointQueryLatest = (
    ids: readonly ElementId[],
    point: readonly [number, number],
  ): void => {
    if (latestInFlight) {
      pendingLatest = { ids, point };
      return;
    }
    latestInFlight = true;
    void (async () => {
      let answer: { face: string | null } | undefined;
      try {
        answer = await askPoint(ids, point);
      } finally {
        latestInFlight = false;
        const next = pendingLatest;
        pendingLatest = null;
        if (next) {
          // This answer is for an OLDER point. Delivering it would put a
          // stale face under the pointer — and when the enumeration has
          // landed meanwhile it would overwrite the owner's correct
          // local resolution. Ask about the newest sample instead,
          // unless the owner no longer needs the engine for it.
          if (!isWarm(next.ids)) pointQueryLatest(next.ids, next.point);
        } else if (answer && !isWarm(ids)) {
          hooks.onPointFace(answer.face);
        }
      }
    })();
  };

  return {
    faces: () => cached,
    rawFaces: () => (key === null ? [] : raw),
    edges: () => (key === null ? [] : pageEdges),
    matrix: () => transform,
    pageOrigin: () => origin,
    warm: isWarm,
    sample(ids, point, need = "every") {
      if (ids.length === 0) return;
      // A set the engine would answer for the wrong shape is not asked.
      if (hooks.unanswerable?.(ids)) return;
      if (isWarm(ids)) return;
      ensure(ids);
      if (need === "latest") pointQueryLatest(ids, point);
      else pointQueryEvery(ids, point);
    },
    drop() {
      key = null;
      transform = null;
      origin = SPREAD_ORIGIN;
      frontmost = null;
      cached = [];
      raw = [];
      pageEdges = [];
      pointQueryOnly = false;
      warnedPointOnly = false;
      pendingLatest = null;
    },
  };
}
