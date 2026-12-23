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

// THE RECIPE STORE — the seven draw libraries (graphic styles, symbols,
// live paint, pattern, repeat, blend, objects on a path): one read door
// for both write lanes, and an UNDOABLE write lane for the object model
// (the label-hash pattern, ADR 323 rule 2), InDesign-survivable (ADR 559).
//
// THE PROBLEM. Each library is ONE fixed-name `.paged` part
// (`paged/media.paged.draw/<name>.json`) overwritten in place. A part
// write is not an engine mutation, so undo never touched it (measured,
// the graphic-styles finding).
//
// TWO WRITE LANES, both undoable:
//   · the COMMAND lane (`writeRecipeBytes`) writes the same label, as a
//     write of the command's own undo step (`step-host.ts`, draw ADR 375):
//     the ids a recipe records are minted by the artwork's commit, and the
//     label joins that commit afterwards (engine ADR 1004). Content parts
//     are written only for a library the label has no room for inline. On
//     an engine without `amend` it overwrites the fixed-name part, outside
//     undo, as it always did (`writeRecipeInPlace`, which the migrations on
//     open use: they are no step of the user's);
//   · the OBJECT-MODEL lane (`planRecipeWrites`, `host.objects`) is the
//     label-hash pattern: the library bytes into a CONTENT-ADDRESSED part
//     `recipes/<name>/<hash>.json` (never overwritten), and the DOCUMENT
//     label `x-paged:media.paged.draw` (designmap `<Document>` label,
//     protocol 69 `setDocumentMetadata`) naming that hash. It is a
//     `state` write hosted on `doc` under the sub-key
//     `x-paged:media.paged.draw.recipes`: the REGISTRY writes the parts
//     and merges `data.recipes` into the label inside its ONE commit ⇒
//     one undo step. Undo reverts the label, and the read follows it
//     back. Every library a batch writes is planned together (the
//     plugin-level `objectModel.batch`), so they share one label write.
//
// ONE READ reconciles the two. Every write also leaves the fixed-name
// part as the latest state, stamped `_base` = the label hash it was
// written against (absent while no label entry exists — every pre-label
// document, and every document only commands ever wrote, which therefore
// reads exactly as before: one part read, no label read):
//   · `_base` absent, or equal to the label's current hash ⇒ the part is
//     current;
//   · otherwise the label MOVED since (undo / redo of an object-model
//     write) ⇒ read the content-addressed part the label names, or —
//     the label having no entry any more — `recipes/<name>/origin.json`,
//     the state before the first labelled write.
// The document label is ONE key for this plugin, so it carries every
// library's entry:
//
//   { v: 1, data: { recipes: { "<name>": { h: "<16 hex>", inline?: "<json>" } } } }
//
// PARTS ARE A CACHE, NOT THE TRUTH (ADR 559). InDesign drops every unknown
// part on save and keeps the designmap label byte-exact, so a library
// small enough rides INLINE in the label too (the exact JSON text; the
// whole label stays under INLINE_BUDGET of the engine's 64 KiB cap). With
// every part gone, the inline copy is what reads. A library over budget,
// or one only commands ever wrote, does not survive an InDesign save —
// recorded as a gap.

import type {
  BundleHost,
  PluginMetadataEnvelope,
} from "@paged-media/plugin-api";
import { asciiJson, fnv1a32Utf16, labelKey } from "@paged-media/helpers";

import manifest from "../manifest.json";
import { linkIndex } from "./link-index";
import { hostHere } from "./open-document";
import { recipeStepName, reportRecipeDamage } from "./recipe-health";
import { stepOf } from "./step-host";

/** The host doors the store needs. `document` is optional so a spec's
 *  parts-only fake keeps the legacy lane. */
export type RecipeHost = Pick<BundleHost, "parts" | "supports" | "log"> & {
  bindings?: BundleHost["bindings"];
  document?: Partial<
    Pick<
      BundleHost["document"],
      "getDocumentMetadata" | "setDocumentMetadata" | "onDidChange" | "activeId"
    >
  >;
};

/** The label key — this plugin's own, the only one core lets it write.
 *  The object-model lane writes the SUB-KEY `x-paged:<id>.recipes`
 *  (`RECIPE_SUBKEY`), which the registry merges into this one label's
 *  `data` (plugin-sdk DESIGN.md §21.8) — core itself never sees a sub-key. */
export const RECIPE_LABEL_KEY = labelKey(manifest.id);

/** The label is capped at 64 KiB by the engine; inline copies stop well
 *  short of it so the hashes always fit. */
export const INLINE_BUDGET = 48 * 1024;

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

/** 16 hex chars — content addressing, not security. */
export function recipeHash(text: string): string {
  return (
    fnv1a32Utf16(text).toString(16).padStart(8, "0") +
    fnv1a32Utf16(text, 0x9dc5811c).toString(16).padStart(8, "0")
  );
}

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
 *  wrote it — so the COMMAND lane's write (which always follows its own
 *  read of the library) costs no second part read to learn it. One map
 *  per document (`basesOf`); a stale entry can only drop a stamp, which
 *  makes the part read as current (the command lane's own semantics). */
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

/** The newest version of each library this module writes and reads (each
 *  command module's own constant; the spec holds them together). */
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

const REFUSED = "the recipe library cannot be read";

/** Read a library's bytes — see the header for the reconciliation. A
 *  command that reads one it cannot use writes nothing from here on. */
export async function readRecipeBytes(
  host: RecipeHost,
  legacyPart: string,
): Promise<Uint8Array | null> {
  const { bytes, damage } = await readRecipe(host, legacyPart);
  const step = damage && stepOf(host);
  if (step && step.refused() === null) {
    step.refuse(`${REFUSED} (${legacyPart}: ${damage})`);
    reportRecipeDamage(host, legacyPart, damage);
  }
  return bytes;
}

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

/** The label envelope after setting `name` to `bytes` (pure). Every other
 *  data key and every other library's entry is preserved; inline copies
 *  are kept while the whole label stays under INLINE_BUDGET, the library
 *  being written first. */
export function withRecipeEntry(
  prev: PluginMetadataEnvelope | null,
  name: string,
  bytes: Uint8Array,
): { envelope: PluginMetadataEnvelope; h: string } {
  const text = decoder.decode(bytes);
  const h = recipeHash(text);
  const entries = recipeEntriesOf(prev);
  // Re-derive inline copies from scratch: the written one first, then the
  // others in name order, each kept only while the label fits.
  const full: Record<string, string | undefined> = {};
  for (const [n, e] of Object.entries(entries)) full[n] = e.inline;
  full[name] = text;
  const next: Record<string, RecipeLabelEntry> = {};
  for (const [n, e] of Object.entries(entries)) next[n] = { h: e.h };
  next[name] = { h };
  const order = [
    name,
    ...Object.keys(next)
      .filter((n) => n !== name)
      .sort(),
  ];
  const sizeOf = (r: Record<string, RecipeLabelEntry>) =>
    asciiJson({
      v: prev?.v ?? 1,
      data: { ...(prev?.data ?? {}), recipes: r },
    }).length;
  for (const n of order) {
    const inline = full[n];
    if (inline === undefined) continue;
    const candidate = { ...next, [n]: { h: next[n]!.h, inline } };
    if (sizeOf(candidate) <= INLINE_BUDGET)
      Object.assign(next, { [n]: candidate[n] });
  }
  return {
    envelope: {
      v: prev?.v ?? 1,
      data: { ...(prev?.data ?? {}), recipes: next },
      ...(prev?.engine ? { engine: prev.engine } : {}),
    },
    h,
  };
}

/** What a parts-only host, or an engine without `amend`, cannot do. */
const undoable = (host: RecipeHost): host is BundleHost =>
  host.supports("document.mutate.amend@1") &&
  host.document?.getDocumentMetadata !== undefined &&
  typeof (host.document as Partial<BundleHost["document"]>).mutate ===
    "function";

/** Refuse to write over a library that cannot be read: it stays as it is,
 *  byte for byte. */
async function assertUsable(
  host: RecipeHost,
  legacyPart: string,
): Promise<void> {
  const { damage } = await readRecipe(host, legacyPart);
  if (damage) throw new Error(`${REFUSED} (${legacyPart}: ${damage})`);
}

/**
 * Write a library (the COMMAND lane): its entry in the document label, into
 * the undo step `host` is a view of, or as a step of its own (a rename). The
 * content part is written first when the label cannot carry the bytes, the
 * fixed-name part last, as the latest state. Throws when it was not written.
 */
export async function writeRecipeBytes(
  host: RecipeHost,
  legacyPart: string,
  bytes: Uint8Array,
): Promise<void> {
  if (!undoable(host)) return writeRecipeInPlace(host, legacyPart, bytes);
  await assertUsable(host, legacyPart);
  const name = recipeNameOf(legacyPart);
  const label = await readLabel(host);
  const prior = recipeEntriesOf(label);
  if (!prior[name]) {
    // The state the label falls back to when this write is undone.
    const before = await readRecipeBytes(host, legacyPart);
    await host.parts.write(recipeOriginPath(name), before ?? new Uint8Array());
  }
  const { envelope, h } = withRecipeEntry(label, name, bytes);
  const next = recipeEntriesOf(envelope);
  if (next[name]?.inline === undefined)
    await host.parts.write(recipePartPath(name, h), bytes);
  // A library that lost its inline copy to this one's needs its part.
  for (const [other, entry] of Object.entries(prior))
    if (
      other !== name &&
      entry.inline !== undefined &&
      next[other]?.inline === undefined
    )
      await host.parts.write(
        recipePartPath(other, entry.h),
        encoder.encode(entry.inline),
      );
  const out = await linkIndex(host).aroundLabelWrite(() =>
    host.document.mutate(
      {
        op: "setDocumentMetadata",
        args: {
          key: RECIPE_LABEL_KEY,
          value: asciiJson(envelope),
          caller: manifest.id,
        },
      },
      // A step keeps the name of its first write; this is one when the
      // command changes nothing but the library (a rename).
      stepOf(host)?.seq() == null ? { label: recipeStepName(legacyPart) } : {},
    ),
  );
  if (!out.applied) throw new Error(JSON.stringify(out.error));
  await host.parts.write(legacyPart, stampBase(bytes, h));
  basesOf(host).set(legacyPart, h);
}

/**
 * Overwrite the fixed-name part, outside undo: what a migration on open
 * does, and every write on an engine without `amend`. When a labelled write
 * has stamped the part, the new state is stamped with the label's current
 * hash so the read keeps treating it as current.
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

// ------------------------------------------- the object-model lane

/** The SUB-KEY the library entries ride under (plugin-sdk DESIGN.md
 *  §21.8): the registry reads the document label, sets `data.recipes`,
 *  and writes ONE merged label — every other `data` key survives. */
export const RECIPE_SUBKEY = `${RECIPE_LABEL_KEY}.recipes`;

/** One library a batch writes. */
export interface RecipeWrite {
  legacyPart: string;
  bytes: Uint8Array;
}

/** A planned library write: a `state` write hosted on the document. The
 *  REGISTRY writes the parts (content-addressed, the origin snapshot,
 *  the stamped fixed-name part) and folds the label into its one commit;
 *  the store writes nothing itself. */
export interface RecipeStatePlan {
  host: "doc";
  labelKey: string;
  /** `data.recipes`, as JSON text (ASCII — non-ASCII escaped). */
  labelValue: string;
  parts: { path: string; bytes: Uint8Array }[];
  /** library name → the content hash the label will name. */
  hashes: Record<string, string>;
}

/**
 * Plan EVERY library a batch writes as ONE document-label write (the
 * label-hash pattern). The object model's plugin-level `batch` hands all
 * of a batch's library writes here together, so two libraries in one
 * batch land in one label (they share it). A later write of the same
 * library in the list wins. A string = refused.
 */
export async function planRecipeWrites(
  host: RecipeHost,
  writes: readonly RecipeWrite[],
): Promise<RecipeStatePlan | string> {
  if (writes.length === 0) return "no library to write";
  const last = new Map<string, RecipeWrite>();
  for (const w of writes) last.set(w.legacyPart, w);
  const label = await readLabel(host);
  const prior = recipeEntriesOf(label);
  let envelope: PluginMetadataEnvelope | null = label;
  const parts: { path: string; bytes: Uint8Array }[] = [];
  const hashes: Record<string, string> = {};
  for (const { legacyPart, bytes } of last.values()) {
    const name = recipeNameOf(legacyPart);
    if (!prior[name]) {
      // The state the label falls back to if this write is undone.
      const before = await readRecipeBytes(host, legacyPart);
      parts.push({
        path: recipeOriginPath(name),
        bytes: before ?? new Uint8Array(),
      });
    }
    const next = withRecipeEntry(envelope, name, bytes);
    envelope = next.envelope;
    hashes[name] = next.h;
    parts.push({ path: recipePartPath(name, next.h), bytes });
    parts.push({ path: legacyPart, bytes: stampBase(bytes, next.h) });
    // The stamp lands only if the registry commits; forget the cached
    // one so the command lane re-reads the part (never trusts a guess).
    basesOf(host).delete(legacyPart);
  }
  const recipes = (envelope!.data as { recipes: unknown }).recipes;
  return {
    host: "doc",
    labelKey: RECIPE_SUBKEY,
    labelValue: asciiJson(recipes),
    parts,
    hashes,
  };
}

/** One library alone (the single-write form of `planRecipeWrites`). */
export const planRecipeWrite = (
  host: RecipeHost,
  legacyPart: string,
  bytes: Uint8Array,
): Promise<RecipeStatePlan | string> =>
  planRecipeWrites(host, [{ legacyPart, bytes }]);
