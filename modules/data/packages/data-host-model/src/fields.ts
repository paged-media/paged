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

// Pure translators for the v43 in-text-variable and image-placement lanes
// (D-01 / D-14). ZERO binding/expression semantics live here (CLAUDE.md hard
// rule): the Rust engine has ALREADY resolved every display string, image
// reference and fit; this turns those decided values into host Mutations. Data
// in, mutations out. A fired rule's style is written by the engine's one rule
// writer (`paged_merge::rule`, PM-0023 D9); `RuleTarget` names where.
//
// The shapes are the wire `Mutation` discriminated union (insertField /
// setFieldValue / placeImage), so the type-checker pins us to the real op
// vocabulary — no FieldKind named import needed (the union inlines it).

import type { Mutation } from "@paged-media/plugin-api";

import type { ImageReference, LoweredImage } from "./lowered";

// ── D-01 — in-text variable placeholders ────────────────────────────────────

/** The plugin id whose `placeholder` fields paged.data owns. Mirrors the
 *  manifest `id` + the binding-metadata namespace; the host gates a field write
 *  to the calling plugin's own namespace, so a paged.data refresh can only ever
 *  see and re-resolve ITS OWN fields. */
export const FIELD_PLUGIN = "media.paged.data";

/** Insert a tagged placeholder field for a variable binding (D-01). `key` is the
 *  binding id (the refresh loop resolves a `{plugin, key}` back to its binding);
 *  `value` is the engine-resolved display (null ⇒ the field shows its `<key>`
 *  token until refreshed).
 *
 *  `offset` is caller-supplied, in core's field convention: chars of the
 *  story's runs, no paragraph separators. The bundle takes it from the user's
 *  caret (C-9) when there is one, else story start.
 *
 *  `contentOffset` (engine protocol 69) is the same point in the CARET unit
 *  (UTF-8 bytes of the runs plus one `\n` per paragraph boundary): a v69
 *  engine converts it against the story at apply time and ignores `offset`;
 *  an older engine ignores `contentOffset` and uses `offset`. So a caller
 *  holding a caret passes it as both, and either engine does its best. */
export function insertFieldMutation(
  storyId: string,
  offset: number,
  key: string,
  value: string | null,
  contentOffset?: number,
): Mutation {
  return {
    op: "insertField",
    args: {
      storyId,
      offset,
      field: {
        placeholder: { plugin: FIELD_PLUGIN, key, value: value ?? undefined },
      },
      // Typed since plugin-api 0.2.41 (protocol 69); an older engine ignores it.
      ...(contentOffset !== undefined ? { contentOffset } : {}),
    },
  } as Mutation;
}

/** Re-resolve an existing placeholder field to a new value (D-01). `offset` is a
 *  FRESH-READ address from `placeholders()` (re-enumerate before each write
 *  pass — the host normalises to the run start). `value` null clears the
 *  resolution (the field falls back to its `<key>` token). One undoable step. */
export function setFieldValueMutation(
  storyId: string,
  offset: number,
  value: string | null,
): Mutation {
  return { op: "setFieldValue", args: { storyId, offset, value } };
}

/** A plugin-tagged placeholder as `host.document.placeholders()` returns it
 *  (D-01, protocol v43). Mirrors the SDK `DocumentPlaceholder` shape (not
 *  re-exported from the plugin-api index, so declared here for the pure layer). */
export interface PlaceholderField {
  storyId: string;
  offset: number;
  plugin: string;
  key: string;
  value: string | null;
  /** ADR 559 (protocol 71): set when this is one of our custom TEXT
   *  VARIABLES (its `Self`), seen as a field — `storyId` is then its address
   *  and a write is a `Set` on its contents (`text-variables.ts`). */
  variable?: string;
}

/** The refresh decision for ONE enumerated placeholder: the engine-resolved
 *  display vs. the field's current value. `changed` is false when they already
 *  match (no write emitted — refresh is minimal + idempotent). */
export interface FieldRefresh {
  storyId: string;
  offset: number;
  key: string;
  /** The new engine-resolved display (null ⇒ unresolved). */
  next: string | null;
  changed: boolean;
}

/** Diff a freshly-enumerated set of OUR placeholder fields against the
 *  engine-resolved values (keyed by binding id). Pure: returns one
 *  `FieldRefresh` per field; `changed` drives whether a `setFieldValue` is
 *  emitted. A field whose key has no resolved value is left untouched
 *  (`changed:false`) — the binding may not be wired yet. */
export function diffFields(
  fields: readonly PlaceholderField[],
  resolved: ReadonlyMap<string, string | null>,
): FieldRefresh[] {
  return fields.map((f) => {
    const has = resolved.has(f.key);
    const next = has ? (resolved.get(f.key) ?? null) : f.value;
    return {
      storyId: f.storyId,
      offset: f.offset,
      key: f.key,
      next,
      changed: has && next !== f.value,
    };
  });
}

/** Order field writes so that each one leaves the addresses of the writes
 *  still to come valid: per story, highest offset first (stories keep the
 *  order they first appear in).
 *
 *  Why (read from core, 2026-10-05): `placeholders()` reports a field as the
 *  char offset of its run start, and `setFieldValue` replaces that run's text,
 *  so a write shifts every LATER field in the same story by the length change
 *  and leaves earlier ones, and other stories, where they were. Written front
 *  to back off one read, the next write can land inside the field just written
 *  and overwrite it; written back to front, every address is still the one
 *  that was read. Pure: no host access. */
export function backToFront<T extends { storyId: string; offset: number }>(
  writes: readonly T[],
): T[] {
  const byStory = new Map<string, T[]>();
  for (const w of writes) {
    const list = byStory.get(w.storyId);
    if (list) list.push(w);
    else byStory.set(w.storyId, [w]);
  }
  const out: T[] = [];
  for (const list of byStory.values()) {
    out.push(...[...list].sort((a, b) => b.offset - a.offset));
  }
  return out;
}

/** Keep only the fields this plugin owns (defence in depth — the host already
 *  scopes the enumeration, but a pure filter keeps the refresh honest if a
 *  broader read ever lands). */
export function ownFields(
  fields: readonly PlaceholderField[],
): PlaceholderField[] {
  return fields.filter((f) => f.plugin === FIELD_PLUGIN);
}

// ── D-14 — image placement ──────────────────────────────────────────────────

/** The IDML `FittingOnEmptyFrame` vocabulary the `placeImage` op carries
 *  (Rectangle-only). The lowered `ImgFit` (fit/fill/crop) maps onto it. */
export type IdmlFit =
  | "Proportionally"
  | "FillProportionally"
  | "FitContentToFrame"
  | "ContentAwareFit"
  | "";

/** Map the engine's `ImgFit` to the IDML `FittingOnEmptyFrame` vocab (D-14).
 *  `fit` → Proportionally (the classic "fit content proportionally"), `fill` →
 *  FillProportionally (fill the frame, keep aspect, crop overflow), `crop` →
 *  FitContentToFrame (stretch to the frame box). ContentAwareFit + "" (no
 *  fitting) are reachable via the explicit panel choice, not this default map. */
export function idmlFit(fit: LoweredImage["fit"]): IdmlFit {
  switch (fit) {
    case "fit":
      return "Proportionally";
    case "fill":
      return "FillProportionally";
    case "crop":
      return "FitContentToFrame";
  }
}

/** The placeable URI of a classified image reference, or null when the
 *  reference cannot address a host asset by URI (inline bytes / assetId / none
 *  need a different door — honest null, never a fake placement). `uri` and
 *  `path` both place by URI (a local path is a `file:`/relative uri the host
 *  resolves). */
export function placeableUri(reference: ImageReference): string | null {
  switch (reference.ref) {
    case "uri":
      return reference.uri;
    case "path":
      return reference.path;
    case "assetId":
    case "bytes":
    case "none":
      return null;
  }
}

// ── D-13 — data-driven rule application ─────────────────────────────────────

/** The address a fired rule applies its style to. The engine decided WHICH
 *  records fired (`evaluate_rule`); the target names WHERE — a story range, a
 *  paragraph per record, or a table column over the fired rows (the engine's
 *  rule writer reads the same shape, `paged_merge::lowered`). Caller-supplied
 *  (resolved from the bound region's lowered geometry), never inferred here. */
export type RuleTarget =
  | { kind: "storyRange"; storyId: string; start: number; end: number }
  | { kind: "storyParagraphs"; storyId: string; firstParagraph: number }
  | {
      kind: "tableColumn";
      storyId: string;
      tableId: string;
      col: number;
      headerRows: number;
    };
