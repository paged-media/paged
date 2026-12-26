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

// The planar arrangement's read shapes (`host.document.planarRegions`):
// B-22's faces and, since engine ADR 1395, the edge ids round each face
// and the gaps an open input leaves. Re-exported through host.ts.

import type { PathAnchorTriple } from "./wire.js";

/**
 * B-22 (protocol v57) — one FACE of a planar arrangement: a connected
 * region of the plane whose containment signature is constant. This is
 * the level BELOW element hit-testing (the areas overlapping paths
 * divide the plane into), which is what a Shape Builder needs.
 *
 * Coordinates are in the FIRST input's own path space, the one
 * `pathAnchors` reports for it: every other input is mapped into it
 * (engine ADR 1504), so inputs with different transforms divide the plane
 * as they look. A consumer that draws faces on canvas maps them with the
 * first input's `itemTransform`, the chain the anchor overlays use.
 */
export interface PlanarFace {
  /** Stable id (`"<signature>#<component>"`, e.g. `"0-1#0"`) — stable
   *  across calls with the same inputs, which is what lets a hovered
   *  face's id ride straight into the `pathfinderFaces` mutation
   *  (mutations.ts) without a second query. */
  id: string;
  /** Indices into the REQUEST's `elementIds` whose interior contains
   *  this face. */
  signature: number[];
  /** The face outline (closed). A face with holes carries them as extra
   *  contours. */
  anchors: PathAnchorTriple[];
  /** Per-contour boundaries into `anchors`. */
  subpathStarts: number[];
  /** Unsigned area, outer contour minus holes. */
  area: number;
  /** A point strictly inside the face — what a hover highlight or a fill
   *  drop keys off without re-deriving containment. */
  inside: [number, number];
  /** Engine ADR 1395 — the ids of the edges round the face, each once
   *  (`"<inputs>~<n>"`: the inputs the edge separates and its place among
   *  their edges; stable for the same inputs, like the face id). Absent
   *  from an engine before it. */
  edgeIds?: string[];
  /** Engine ADR 1395 — the {@link PlanarGap}s that open this face: its
   *  outline is closed only by a segment no input draws. Absent for a
   *  closed face (and from an engine before ADR 1395). */
  gapIds?: string[];
}

/**
 * Engine ADR 1395 — a GAP in the arrangement's boundary. Every input
 * subpath is arranged closed, an open one by the segment from its last
 * anchor back to its first; a gap is that segment where no input draws
 * it and at least one of the open path's ends meets no other edge.
 * Coordinates are the first input's own path space, like the faces'.
 */
export interface PlanarGap {
  /** `"<input>/<subpath>"` — the open subpath the gap belongs to. */
  id: string;
  /** Index into the REQUEST's `elementIds` of the open path. */
  input: number;
  /** The subpath's index within that path. */
  subpath: number;
  /** Where the drawn path stops (its last anchor). */
  from: [number, number];
  /** Where it starts (its first anchor): the gap spans `from` → `to`. */
  to: [number, number];
  /** Whether `from` / `to` meet no other edge. */
  dangling: [boolean, boolean];
  /** The drawn edges of the open path that end at the gap. */
  edgeIds: string[];
  /** The edges only the closing segment makes. */
  chordEdgeIds: string[];
  /** The faces the gap opens: the closing segment completes their
   *  outline, and without it they reach the outside. */
  faceIds: string[];
}

/**
 * Engine ADR 1508 — one EDGE of the arrangement: the part of a path
 * between two places where paths meet, in the faces' space. Listed only
 * when the request asks for `edges`.
 */
export interface PlanarEdge {
  /** The id of its first piece (one of a face's `edgeIds`); stable for
   *  the same inputs, like a face's id. */
  id: string;
  /** Indices into the REQUEST's `elementIds` of the paths that draw it
   *  (more than one where they coincide). */
  inputs: number[];
  /** The curve, open unless `closed`. */
  anchors: PathAnchorTriple[];
  /** The path meets nothing: the edge is its whole outline. */
  closed: boolean;
  /** `false` for the segment that only closes an open path. */
  drawn: boolean;
  /** Its pieces, as a face's `edgeIds` name them. */
  edgeIds: string[];
  /** The faces beside it: none, one or two. */
  faceIds: string[];
}

/** What else a `planarRegions` call asks for. */
export interface PlanarRegionsOptions {
  /** Engine ADR 1508 — list the edges too. Not with a `point`. */
  edges?: boolean;
}

/**
 * B-22 (protocol v57) — the full result of `document.planarRegions`.
 *
 * Deliberately NOT a bare face array: the door has THREE distinct
 * answers a caller must be able to tell apart, and flattening them
 * would make a refusal indistinguishable from "these paths divide into
 * nothing":
 *   · `found: true` — `faces` is the answer (possibly empty: a point
 *     query outside every input);
 *   · `found: false` + `reason` — a REFUSAL (no document, an id that
 *     doesn't resolve, more inputs than the kernel's cap, or a host
 *     whose engine predates the door). Never a truncated answer;
 *     surface the engine's own words, never an empty face list.
 *   · `complete: false` — the listed faces are all REAL but do not tile
 *     the union of the inputs (the enumeration missed a sliver). Always
 *     `true` for a point query — one face is not a tiling claim.
 */
export interface PlanarRegionsResult {
  /** `false` ⇒ the query could not be answered at all; read `reason`. */
  found: boolean;
  /** Populated when `found`. With a `point` in the request this holds at
   *  most one face (empty ⇒ the point is outside every input). */
  faces: PlanarFace[];
  /** How many inputs the arrangement was built from. */
  inputCount: number;
  /** `true` when the resolved faces tile the union of the inputs. */
  complete: boolean;
  /** Why `found` is false — the engine's own words (or the host
   *  adapter's, when no v57 engine answered). Absent on success. */
  reason?: string | null;
  /** Engine ADR 1395 — where an open input leaves the boundary unclosed,
   *  in input order; with a `point`, the gaps that open the face under
   *  it. Absent when there is none (and from an engine before it). */
  gaps?: PlanarGap[];
  /** Engine ADR 1508 — every edge, when the request asked for `edges`
   *  (absent otherwise, and from an engine before it). */
  edges?: PlanarEdge[];
}
