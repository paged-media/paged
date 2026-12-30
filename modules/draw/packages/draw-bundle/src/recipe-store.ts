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

// THE RECIPE LIBRARIES as they are read here: for Problems (`recipe-health.ts`)
// and for moving the symbols of an older Draw (`commands/symbols-migrate.ts`).
// The engine writes them, and reads them for every command (engine ADR 1551);
// this file follows the same rules.
//
// A library is one fixed-name `.paged` part (`paged/media.paged.draw/<name>.json`)
// and an entry in the document's label, which undo follows:
//
//   { v: 1, data: { recipes: { "<name>": { h: "<16 hex>", inline?: "<json>" } } } }
//
//   · the part's `_base` is absent, or equal to the label's current hash: the
//     part is current;
//   · otherwise the label moved since: the content-addressed part the label
//     names (`recipes/<name>/<h>.json`), or its inline copy; with no entry any
//     more, `recipes/<name>/origin.json`, the state before the first labelled
//     write.
//
// InDesign drops every part on save and keeps the label, so a library small
// enough rides inline in it (ADR 559).

import type {
  BundleHost,
  PluginMetadataEnvelope,
} from "@paged-media/plugin-api";

import { linkIndex } from "./link-index";
import { hostHere } from "./open-document";

/** The host doors the store needs. `document` is optional so a spec's
 *  parts-only fake keeps the legacy lane. */
export type RecipeHost = Pick<BundleHost, "parts" | "supports" | "log"> & {
  bindings?: BundleHost["bindings"];
  document?: Partial<
    Pick<
      BundleHost["document"],
      "getDocumentMetadata" | "onDidChange" | "activeId"
    >
  >;
};

/** One library's entry in the document label. */
export interface RecipeLabelEntry {
  /** Content hash of the library bytes (`recipes/<name>/<h>.json`). */
  h: string;
  /** The exact JSON text, when it fits the label budget (ADR 559). */
  inline?: string;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** `graphic-styles.json` → `graphic-styles`. */
export const recipeNameOf = (legacyPart: string): string =>
  legacyPart.replace(/\.json$/, "");

/** The content-addressed part a hash names. */
export const recipePartPath = (name: string, h: string): string =>
  `recipes/${name}/${h}.json`;

/** The recipes map out of a document envelope (tolerant). */
export function recipeEntriesOf(
  env: PluginMetadataEnvelope | null,
): Record<string, RecipeLabelEntry> {
  const raw = (env?.data as { recipes?: unknown } | undefined)?.recipes;
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, RecipeLabelEntry> = {};
  for (const [name, e] of Object.entries(raw as Record<string, unknown>)) {
    const entry = e as Partial<RecipeLabelEntry> | null;
    if (!entry || typeof entry.h !== "string") continue;
    out[name] = {
      h: entry.h,
      ...(typeof entry.inline === "string" ? { inline: entry.inline } : {}),
    };
  }
  return out;
}

async function readLabel(
  host: RecipeHost,
): Promise<PluginMetadataEnvelope | null> {
  const read = async () =>
    (await host.document!.getDocumentMetadata!()) ?? null;
  try {
    // One read per revision, whichever libraries are asked for.
    return await ("bindings" in host && "selection" in host
      ? linkIndex(host as BundleHost).cached("document-label", read)
      : read());
  } catch {
    return null;
  }
}

interface LegacyRead {
  /** The fixed-name part's library bytes with `_base` removed. */
  bytes: Uint8Array | null;
  /** The label hash it was written against (null = none). */
  base: string | null;
}

/** The `_base` each fixed-name part carried when this host last read or
 *  wrote it, so a write that follows a read of the library costs no second
 *  part read to learn it. One map per document (`basesOf`); a stale entry can
 *  only drop a stamp, which makes the part read as current. */
const lastBase = new WeakMap<object, Map<string, string | null>>();

/** What is remembered for the document `host` addresses NOW: taken before
 *  a read is awaited. The host kept on a document stands for it, whichever
 *  host of it asks; a host with one document stands for itself. */
function basesOf(host: RecipeHost): Map<string, string | null> {
  const key: object = host.document?.activeId
    ? hostHere(host as BundleHost)
    : host;
  let m = lastBase.get(key);
  if (!m) lastBase.set(key, (m = new Map()));
  return m;
}

/** Read the fixed-name part and split off its `_base` stamp. */
async function readLegacy(
  host: RecipeHost,
  legacyPart: string,
): Promise<LegacyRead> {
  const bases = basesOf(host);
  const raw = await host.parts.read(legacyPart);
  const out = splitLegacy(raw);
  bases.set(legacyPart, out.base);
  return out;
}

function splitLegacy(raw: Uint8Array | null): LegacyRead {
  if (!raw || raw.byteLength === 0) return { bytes: null, base: null };
  const text = decoder.decode(raw);
  if (!text.includes('"_base"')) return { bytes: raw, base: null };
  try {
    const obj = JSON.parse(text) as Record<string, unknown>;
    const base = typeof obj._base === "string" ? obj._base : null;
    delete obj._base;
    return { bytes: encoder.encode(`${JSON.stringify(obj, null, 2)}\n`), base };
  } catch {
    return { bytes: raw, base: null };
  }
}

/** The fixed-name part's bytes, stamped with the label hash (pure). */
export function stampBase(bytes: Uint8Array, base: string | null): Uint8Array {
  if (base === null) return bytes;
  try {
    const obj = JSON.parse(decoder.decode(bytes)) as Record<string, unknown>;
    return encoder.encode(
      `${JSON.stringify({ _base: base, ...obj }, null, 2)}\n`,
    );
  } catch {
    return bytes;
  }
}

/** The state before the first labelled write. */
export const recipeOriginPath = (name: string): string =>
  `recipes/${name}/origin.json`;

const nonEmpty = (b: Uint8Array | null): Uint8Array | null =>
  b && b.byteLength > 0 ? b : null;

/** The newest version of each library the engine writes and reads. */
export const RECIPE_VERSIONS: Readonly<Record<string, number>> = {
  "graphic-styles.json": 2,
  "symbols.json": 1,
  "live-paint.json": 2,
  "pattern.json": 1,
  "repeat.json": 1,
  "blend.json": 1,
  "objects-on-path.json": 1,
  "perspective-grid.json": 1,
};

/** Why a library cannot be used: `newer`, a later version of Paged wrote
 *  it; `damaged`, it is not one; `gone`, the document names bytes it does
 *  not hold. Null: it can (and so can an absent one). */
export type RecipeDamage = "newer" | "damaged" | "gone";

export function recipeDamageOf(
  legacyPart: string,
  bytes: Uint8Array | null,
): RecipeDamage | null {
  if (!bytes || bytes.byteLength === 0) return null;
  let v: unknown;
  try {
    const lib = JSON.parse(decoder.decode(bytes)) as { v?: unknown } | null;
    if (!lib || typeof lib !== "object" || Array.isArray(lib)) return "damaged";
    v = lib.v;
  } catch {
    return "damaged";
  }
  // One written before versions, or by a module this list does not know.
  if (v === undefined) return null;
  if (typeof v !== "number") return "damaged";
  return v > (RECIPE_VERSIONS[legacyPart] ?? v) ? "newer" : null;
}

/** The library as it is, and what is wrong with it. */
export async function readRecipe(
  host: RecipeHost,
  legacyPart: string,
): Promise<{ bytes: Uint8Array | null; damage: RecipeDamage | null }> {
  let gone = false;
  const bytes = await reconcile(host, legacyPart, () => (gone = true));
  return {
    bytes,
    damage: gone ? "gone" : recipeDamageOf(legacyPart, bytes),
  };
}

/** Read a library's bytes — see the header. */
export const readRecipeBytes = async (
  host: RecipeHost,
  legacyPart: string,
): Promise<Uint8Array | null> => (await readRecipe(host, legacyPart)).bytes;

async function reconcile(
  host: RecipeHost,
  legacyPart: string,
  gone: () => void,
): Promise<Uint8Array | null> {
  const legacy = await readLegacy(host, legacyPart);
  // Only commands ever wrote it (or it predates labels): no label read.
  if (legacy.bytes && legacy.base === null) return legacy.bytes;
  const name = recipeNameOf(legacyPart);
  const entry = recipeEntriesOf(await readLabel(host))[name] ?? null;
  const current = entry?.h ?? null;
  if (legacy.bytes && legacy.base === current) return legacy.bytes;
  if (!legacy.bytes && !entry) return null;
  if (entry) {
    const bytes = nonEmpty(
      await host.parts.read(recipePartPath(name, entry.h)).catch(() => null),
    );
    if (bytes) return bytes;
    if (entry.inline !== undefined) return encoder.encode(entry.inline);
    host.log.warn(
      `${name}: the document label names recipe ${entry.h}, but its part is gone ` +
        "and the label carried no inline copy (over the label budget)",
    );
    gone();
    return null;
  }
  // The label lost its entry (the first labelled write was undone).
  return nonEmpty(
    await host.parts.read(recipeOriginPath(name)).catch(() => null),
  );
}

/** Refuse to write over a library that cannot be read: it stays as it is,
 *  byte for byte. */
async function assertUsable(
  host: RecipeHost,
  legacyPart: string,
): Promise<void> {
  const { damage } = await readRecipe(host, legacyPart);
  if (damage)
    throw new Error(
      `the recipe library cannot be read (${legacyPart}: ${damage})`,
    );
}

/**
 * Overwrite the fixed-name part, outside undo: what a migration on open does.
 * When a labelled write has stamped the part, the new state is stamped with
 * the label's current hash so the read keeps treating it as current.
 */
export async function writeRecipeInPlace(
  host: RecipeHost,
  legacyPart: string,
  bytes: Uint8Array,
): Promise<void> {
  await assertUsable(host, legacyPart);
  let base: string | null = null;
  const bases = basesOf(host);
  const known = bases.get(legacyPart);
  const stamped =
    known !== undefined ? known : (await readLegacy(host, legacyPart)).base;
  if (stamped !== null) {
    const entry = recipeEntriesOf(await readLabel(host))[
      recipeNameOf(legacyPart)
    ];
    base = entry?.h ?? null;
  }
  await host.parts.write(legacyPart, stampBase(bytes, base));
  bases.set(legacyPart, base);
}
