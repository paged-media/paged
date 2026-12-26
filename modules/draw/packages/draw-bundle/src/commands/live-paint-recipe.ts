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

// The Live Paint RECIPE: its shape in the container part, its parser and
// writer, the pure edits, and the links its members, fills and edges carry.
// What it means and how it is drawn is `live-paint.ts`.

import type { PluginMetadataEnvelope } from "@paged-media/plugin-api";

/** The newest recipe envelope this module writes and reads. 2 adds painted
 *  edges and the gap size (draw ADR 378); a library that uses neither is
 *  still written as 1, so an older Paged opens it. */
export const LIVE_PAINT_LIBRARY_VERSION = 2;

// ---------------------------------------------------------------- model

/** One painted face of a recipe. */
export interface LivePaintFaceRecord {
  /** The engine's face id (`"<signature>#<component>"`). */
  face: string;
  /** A swatch reference (`colorRef`), or null for "no fill". */
  fill: string | null;
}

/** One painted edge of a recipe (engine ADR 1508). */
export interface LivePaintEdgeRecord {
  /** The engine's edge id (`"<inputs>~<n>"`). */
  edge: string;
  /** A swatch reference. */
  stroke: string;
  /** Its weight, in pt. */
  weight: number;
  /** How many edges the same paths had when it was painted: the id names
   *  the same edge only while that holds. */
  of?: number;
}

/** One Live Paint group — a RECIPE, not an object. */
export interface LivePaintRecipe {
  /** Stable, library-local id (`lp-1`, `lp-2`, …). */
  id: string;
  name: string;
  /** The ORDERED member ids, top-to-bottom. THE ORDER IS THE SIGNATURE
   *  BASIS — see the module header. */
  inputs: { kind: string; id: string }[];
  /** The painted faces, in paint order. */
  faces: LivePaintFaceRecord[];
  /** The painted edges, in paint order (absent: none). */
  edges?: LivePaintEdgeRecord[];
  /** A gap no wider than this, in pt, counts as closed (absent: none does). */
  gapSize?: number;
}

/** Every recipe — one container part. */
export interface LivePaintLibrary {
  v: number;
  groups: LivePaintRecipe[];
}

/** The link a MEMBER leaf carries. */
export interface LivePaintMemberRef {
  group: string;
  /** Its position in `inputs` — recorded so a reopened document can
   *  rebuild the ordered basis from the leaves alone. */
  index: number;
}

/** The link a materialised FACE FILL leaf carries. */
export interface LivePaintFillRef {
  group: string;
  face: string;
}

/** The link a materialised EDGE stroke leaf carries. */
export interface LivePaintEdgeRef {
  group: string;
  edge: string;
}

export const emptyLibrary = (): LivePaintLibrary => ({
  v: LIVE_PAINT_LIBRARY_VERSION,
  groups: [],
});

// ------------------------------------------------------- pure: parsing

const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 ? v : null;

const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

/** Parse the recipe part's bytes. Anything unreadable — absent bytes,
 *  invalid JSON, a future `v` — reads as an EMPTY library: a recipe that
 *  fails to parse must never take the document with it. */
export function parseLivePaintLibrary(
  bytes: Uint8Array | null,
): LivePaintLibrary {
  if (!bytes || bytes.byteLength === 0) return emptyLibrary();
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return emptyLibrary();
  }
  const lib = raw as Partial<LivePaintLibrary> | null;
  if (!lib || typeof lib !== "object") return emptyLibrary();
  if (lib.v !== 1 && lib.v !== LIVE_PAINT_LIBRARY_VERSION)
    return emptyLibrary();
  const groups: LivePaintRecipe[] = [];
  for (const entry of Array.isArray(lib.groups) ? lib.groups : []) {
    const g = (entry ?? {}) as Partial<LivePaintRecipe>;
    if (typeof g.id !== "string" || g.id.length === 0) continue;
    const inputs: { kind: string; id: string }[] = [];
    for (const raw of Array.isArray(g.inputs) ? g.inputs : []) {
      const i = (raw ?? {}) as { kind?: unknown; id?: unknown };
      const kind = strOrNull(i.kind);
      const id = strOrNull(i.id);
      if (kind && id) inputs.push({ kind, id });
    }
    const faces: LivePaintFaceRecord[] = [];
    for (const raw of Array.isArray(g.faces) ? g.faces : []) {
      const f = (raw ?? {}) as { face?: unknown; fill?: unknown };
      const face = strOrNull(f.face);
      if (face) faces.push({ face, fill: strOrNull(f.fill) });
    }
    const edges: LivePaintEdgeRecord[] = [];
    for (const raw of Array.isArray(g.edges) ? g.edges : []) {
      const e = (raw ?? {}) as Partial<
        Record<keyof LivePaintEdgeRecord, unknown>
      >;
      const edge = strOrNull(e.edge);
      const stroke = strOrNull(e.stroke);
      if (!edge || !stroke || !positive(e.weight)) continue;
      edges.push({
        edge,
        stroke,
        weight: e.weight,
        ...(positive(e.of) ? { of: e.of } : {}),
      });
    }
    groups.push({
      id: g.id,
      name: typeof g.name === "string" && g.name.length > 0 ? g.name : g.id,
      inputs,
      faces,
      ...(edges.length > 0 ? { edges } : {}),
      ...(positive(g.gapSize) ? { gapSize: g.gapSize } : {}),
    });
  }
  return { v: LIVE_PAINT_LIBRARY_VERSION, groups };
}

/** Serialize the library — indented, because the `spec` role's whole
 *  point is that it stays small and DIFFABLE. */
export function serializeLivePaintLibrary(
  library: LivePaintLibrary,
): Uint8Array {
  return new TextEncoder().encode(
    `${JSON.stringify(
      {
        v: library.groups.some((g) => g.edges?.length || g.gapSize)
          ? LIVE_PAINT_LIBRARY_VERSION
          : 1,
        groups: library.groups,
      },
      null,
      2,
    )}\n`,
  );
}

// ------------------------------------------------- pure: library edits

/** The next free `lp-N` id. Deterministic (no randomness — the part is
 *  diffable and the tests are exact). */
export function mintLivePaintId(library: LivePaintLibrary): string {
  let max = 0;
  for (const g of library.groups) {
    const m = /^lp-(\d+)$/.exec(g.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `lp-${max + 1}`;
}

export function findLivePaintGroup(
  library: LivePaintLibrary,
  id: string,
): LivePaintRecipe | null {
  return library.groups.find((g) => g.id === id) ?? null;
}

/** Insert or replace a recipe (by id), preserving order. Pure. */
export function upsertLivePaintGroup(
  library: LivePaintLibrary,
  group: LivePaintRecipe,
): LivePaintLibrary {
  const groups = library.groups.slice();
  const at = groups.findIndex((g) => g.id === group.id);
  if (at >= 0) groups[at] = group;
  else groups.push(group);
  return { v: LIVE_PAINT_LIBRARY_VERSION, groups };
}

/** Drop a recipe. An unknown id is a no-op. Pure. */
export function removeLivePaintGroupFrom(
  library: LivePaintLibrary,
  id: string,
): LivePaintLibrary {
  return {
    v: LIVE_PAINT_LIBRARY_VERSION,
    groups: library.groups.filter((g) => g.id !== id),
  };
}

/** Record a face's paint (upsert by face id, order-stable). Pure. */
export function withLivePaintFace(
  group: LivePaintRecipe,
  face: string,
  fill: string | null,
): LivePaintRecipe {
  const faces = group.faces.slice();
  const at = faces.findIndex((f) => f.face === face);
  if (at >= 0) faces[at] = { face, fill };
  else faces.push({ face, fill });
  return { ...group, faces };
}

/** Forget a face's paint. An unknown id is a no-op. Pure. */
export function withoutLivePaintFace(
  group: LivePaintRecipe,
  face: string,
): LivePaintRecipe {
  return { ...group, faces: group.faces.filter((f) => f.face !== face) };
}

/** `group` with exactly these painted edges. Pure. */
export function withLivePaintEdges(
  group: LivePaintRecipe,
  edges: readonly LivePaintEdgeRecord[],
): LivePaintRecipe {
  const { edges: _, ...rest } = group;
  return edges.length > 0 ? { ...rest, edges: [...edges] } : rest;
}

// ----------------------------------------------- pure: the element links

/** Read the member link out of an envelope, or null. Tolerant of
 *  partial/foreign shapes (the `appearanceBakeOf` convention). */
export function livePaintMemberOf(
  env: PluginMetadataEnvelope | null,
): LivePaintMemberRef | null {
  const raw = (env?.data as { livePaintMember?: unknown } | undefined)
    ?.livePaintMember;
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<LivePaintMemberRef>;
  if (typeof r.group !== "string" || r.group.length === 0) return null;
  return {
    group: r.group,
    index:
      typeof r.index === "number" && Number.isFinite(r.index) ? r.index : 0,
  };
}

/** Read the fill link out of an envelope, or null. */
export function livePaintFillOf(
  env: PluginMetadataEnvelope | null,
): LivePaintFillRef | null {
  const raw = (env?.data as { livePaintFill?: unknown } | undefined)
    ?.livePaintFill;
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<LivePaintFillRef>;
  if (typeof r.group !== "string" || r.group.length === 0) return null;
  if (typeof r.face !== "string" || r.face.length === 0) return null;
  return { group: r.group, face: r.face };
}

/** Read the edge link out of an envelope, or null. */
export function livePaintEdgeOf(
  env: PluginMetadataEnvelope | null,
): LivePaintEdgeRef | null {
  const raw = (env?.data as { livePaintEdge?: unknown } | undefined)
    ?.livePaintEdge as Partial<LivePaintEdgeRef> | null | undefined;
  const group = strOrNull(raw?.group);
  const edge = strOrNull(raw?.edge);
  return group && edge ? { group, edge } : null;
}

/** The keys a leaf of a group can carry. */
export type LivePaintKey =
  "livePaintMember" | "livePaintFill" | "livePaintEdge";

/** Merge (or, with `null`, DROP) a live-paint key in an envelope,
 *  preserving every other draw metadata key — releasing a group must
 *  leave appearance / graphic-style / symbol records exactly as they
 *  are. */
export function withLivePaintKey(
  prev: PluginMetadataEnvelope | null,
  key: LivePaintKey,
  ref: LivePaintMemberRef | LivePaintFillRef | LivePaintEdgeRef | null,
): PluginMetadataEnvelope | null {
  const data: Record<string, unknown> = { ...(prev?.data ?? {}) };
  if (ref === null) {
    delete data[key];
    if (Object.keys(data).length === 0) return null;
  } else {
    data[key] = ref;
  }
  return {
    v: prev?.v ?? 1,
    data,
    ...(prev?.engine ? { engine: prev.engine } : {}),
  };
}
