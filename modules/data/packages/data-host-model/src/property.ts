// ADR 558 — the universal property binding's types and labels. The engine
// (data-js `resolve_properties_at`) has ALREADY evaluated and coerced every
// value against the target's schema row, and the engine's one property writer
// (`paged_merge::property`, PM-0023 D9) resolves the selectors, finds or mints
// each colour's swatch and writes the lot; the module hands it over.

import { asciiJson } from "@paged-media/helpers";

/** `data-core` `TargetRef`: `"host"` or `{ selector }`. */
export type TargetRef = "host" | { selector: string };

/** `data-core` `PropValue` (untagged). */
export type PropValue = null | boolean | number | string | number[];

/** A colour the host resolves to a swatch (`data-core` `ColorIntent`). */
export interface ColorIntent {
  name: string;
  spec?: { space: "RGB" | "CMYK" | string; value: number[] };
}

/** `data-core` `PropertyOutcome`. */
export type PropertyOutcome =
  | { outcome: "write"; value: PropValue; color?: ColorIntent }
  | { outcome: "keep"; reason: string }
  | { outcome: "fail"; message: string };

/** `data-lower` `LoweredProperty`. */
export interface LoweredProperty {
  target: TargetRef;
  path: string;
  outcome: PropertyOutcome;
}

/** One binding's lowering for an apply (`data-js` `PropertyApply`). */
export interface PropertyApply {
  binding: string;
  property: LoweredProperty;
}

/** The label key every paged.data label lives under (the engine's caller
 *  gate allows exactly one key per plugin, `x-paged:<plugin id>`). */
export const DATA_LABEL_KEY = "x-paged:media.paged.data";

/** The durable selector of the page item carrying object id `oid` in its
 *  label (ADR 559: never a raw `Self`, which InDesign renumbers). */
export function oidSelector(oid: string): string {
  return `frame[label.${DATA_LABEL_KEY}*="\\"oid\\":\\"${oid}\\""]`;
}

/** The oid an {@link oidSelector} names, or null. */
export function oidOfSelector(selector: string): string | null {
  const m = /\\"oid\\":\\"([A-Za-z0-9_-]+)\\"/.exec(selector);
  return m ? m[1]! : null;
}

// ── labels (ADR 559) ────────────────────────────────────────────────────────

/** `JSON.stringify` with every non-ASCII character as a `\uXXXX` escape: an
 *  ASCII-only value comes back from InDesign byte-exact (the 2026-10-06
 *  round-trip survey). The shared one (`@paged-media/helpers`). */
export { asciiJson };

/** Undo InDesign's label re-encoding: every `<?AID xxxx?>` (one UTF-16 code
 *  unit, hex) back to its character. Safe on any text. */
export function decodeAid(text: string): string {
  return text.replace(/<\?AID ([0-9a-fA-F]{4})\?>/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

/** The `data` object of one of our label values, or null. */
export function labelData(
  value: string | null | undefined,
): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(decodeAid(value)) as {
      v?: unknown;
      data?: unknown;
    };
    return typeof parsed.v === "number" &&
      parsed.data &&
      typeof parsed.data === "object"
      ? (parsed.data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The keys the binding persistence owns in an element label; every other
 *  key (a lowered content's `kind` / `binding` / `def` / `session`) is kept. */
export const PERSIST_KEYS = [
  "oid",
  "bind",
  "queries",
  "sources",
  "extra",
] as const;

/** Merge the persistence keys into an existing label's data (one label per
 *  element — ADR 559 point 3), or remove them (`patch` null). Returns the
 *  label value to write, or null when nothing of ours is left. */
export function mergeLabel(
  existing: Record<string, unknown> | null,
  patch: Record<string, unknown> | null,
): string | null {
  const data: Record<string, unknown> = { ...(existing ?? {}) };
  for (const k of PERSIST_KEYS) delete data[k];
  if (patch) Object.assign(data, patch);
  return Object.keys(data).length === 0 ? null : asciiJson({ v: 1, data });
}
