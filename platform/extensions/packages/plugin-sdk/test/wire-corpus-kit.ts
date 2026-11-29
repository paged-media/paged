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

// The recorded wire corpus (test/fixtures/wire-corpus/): real worker <->
// engine exchanges, one JSON file each, held to the CURRENT wire types.
//
//   - Recorded entries come from the engine itself: the recorder
//     (platform/shared/test-kit/test/record-wire-corpus.ts) drives the
//     headless engine the editor's tests run and writes each request with
//     the reply the engine answered.
//   - Hand-written entries (`"source": "hand-written"`) are kinds the
//     recorder's engine did not produce, written from the vendored typings
//     (plugin-api/src/wire.d.ts) and the engine source named in `from`. The
//     recorder keeps them as they are.
//
// Two checks hold the corpus to the wire (test/wire-corpus.spec.ts):
//   - at compile time, corpus.generated.ts (written from the JSON by
//     `renderCorpusTypes`) states every request as `satisfies MainToWorker`
//     and every reply as `satisfies WorkerToMain` (or `DetachedReply`), so
//     `bun run typecheck` fails when a recorded message no longer fits;
//   - at run time, every mutation a request carries is validated against
//     the engine's JSON Schema (engine/core/crates/paged-wire/schema/
//     mutation.schema.json).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { WorkerToMain } from "@paged-media/plugin-api";

export const CORPUS_DIR = fileURLToPath(
  new URL("./fixtures/wire-corpus/", import.meta.url),
);
export const CORPUS_TYPES = join(CORPUS_DIR, "corpus.generated.ts");
export const MUTATION_SCHEMA = fileURLToPath(
  new URL(
    "../../../../../engine/core/crates/paged-wire/schema/mutation.schema.json",
    import.meta.url,
  ),
);

/** The byte fields a detached reply names (paged-canvas-wasm
 *  `dispatch.rs`, `detach_reply_bytes`). */
export type DetachedField =
  "pdfBytes" | "idmlBytes" | "bytes" | "aseBytes" | "pngBytes" | "rgba";

/**
 * A reply of `handleMessageDetached` (`CanvasWorker.handleMessageDetached`
 * in wire.d.ts): the envelope `handleMessage` answers, its byte field
 * EMPTY, and a top-level `detached` naming that field and its length; the
 * bytes are handed out by `takeDetachedBytes`. The generated typings carry
 * it only in a comment, so its shape is stated here.
 */
export type DetachedReply = WorkerToMain & {
  detached: { field: DetachedField; len: number };
};

/** One exchange of the corpus. */
export interface CorpusEntry {
  /** Its file's name without `.json`. */
  name: string;
  source: "recorded" | "hand-written";
  /** Recorded: the engine package version that answered. */
  engine?: string;
  /** Hand-written: the typings and engine source it was written from. */
  from?: string;
  /** The door the request went through. */
  door: "handleMessage" | "handleMessageDetached";
  request: { seq: number; protocol: number; kind: string; payload?: unknown };
  /** null: the engine answers nothing (a notification). */
  reply:
    | ({ kind: string; seq: number | null; protocol: number } & Record<
        string,
        unknown
      >)
    | null;
  /** Byte fields the recorder cut to their first bytes, as paths
   *  (`reply.payload.pdfBytes`): the corpus holds shapes, not files. */
  trimmed?: string[];
}

/** Every entry, in file-name order. */
export function readCorpus(dir: string = CORPUS_DIR): CorpusEntry[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const entry = JSON.parse(
        readFileSync(join(dir, f), "utf8"),
      ) as CorpusEntry;
      return entry;
    });
}

const HEADER = `// GENERATED from the JSON files beside it by renderCorpusTypes
// (test/wire-corpus-kit.ts); do not edit. The recorder
// (platform/shared/test-kit/test/record-wire-corpus.ts) rewrites it, and
// PAGED_UPDATE_WIRE_CORPUS=1 bun test test/wire-corpus.spec.ts writes it
// from the JSON as it is.
//
// The compile-time half of the corpus check: \`bun run typecheck\` fails
// when a recorded message no longer fits the vendored wire types.
`;

/** corpus.generated.ts for `entries`. */
export function renderCorpusTypes(entries: readonly CorpusEntry[]): string {
  const lit = (v: unknown) => JSON.stringify(v, null, 2).replace(/\n/g, "\n  ");
  const requests = entries.map(
    (e) =>
      `  ${JSON.stringify(e.name)}: ${lit(e.request)} satisfies MainToWorker,`,
  );
  const replies = entries
    .filter((e) => e.reply !== null)
    .map(
      (e) =>
        `  ${JSON.stringify(e.name)}: ${lit(e.reply)} satisfies ${
          e.door === "handleMessageDetached" && e.reply && "detached" in e.reply
            ? "DetachedReply"
            : "WorkerToMain"
        },`,
    );
  return [
    HEADER,
    `import type { MainToWorker, WorkerToMain } from "@paged-media/plugin-api";`,
    "",
    `import type { DetachedReply } from "../../wire-corpus-kit";`,
    "",
    "export const REQUESTS = {",
    ...requests,
    "};",
    "",
    "export const REPLIES = {",
    ...replies,
    "};",
    "",
  ].join("\n");
}

/** The mutations a request carries (`mutate`, `mutateCoalesced`,
 *  `amendMutation`); none for any other kind. */
export function mutationsOf(request: CorpusEntry["request"]): unknown[] {
  const p = request.payload as Record<string, unknown> | undefined;
  switch (request.kind) {
    case "mutate":
      return [p];
    case "mutateCoalesced":
    case "amendMutation":
      return [p?.["mutation"]];
    default:
      return [];
  }
}

// ---------------------------------------------------------- the validator

type Schema = boolean | Record<string, unknown>;

/** Keywords that say nothing about validity. */
const ANNOTATIONS = new Set([
  "$schema",
  "$defs",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
]);
/** Keywords `validateSchema` checks. Any other is an error, not a pass: a
 *  schema form this validator does not know must not let a value through. */
const ASSERTIONS = new Set([
  "$ref",
  "type",
  "const",
  "enum",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "prefixItems",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "anyOf",
  "oneOf",
  "allOf",
  "format",
]);

/** The integer range a schemars `format` names. */
const INT_FORMATS: Record<string, [number, number]> = {
  uint8: [0, 255],
  uint16: [0, 65535],
  uint32: [0, 4294967295],
  uint64: [0, Number.MAX_SAFE_INTEGER],
  uint: [0, Number.MAX_SAFE_INTEGER],
  int8: [-128, 127],
  int16: [-32768, 32767],
  int32: [-2147483648, 2147483647],
  int64: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};
const NUMBER_FORMATS = new Set(["float", "double"]);

const typeOf = (v: unknown): string =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : typeof v === "number"
        ? Number.isInteger(v)
          ? "integer"
          : "number"
        : typeof v;

/**
 * The problems of `value` against `schema` (the JSON Schema 2020-12 subset
 * schemars writes: local `$ref`s into `$defs`, types, consts, enums,
 * objects, tuples, arrays, numeric bounds, the combinators and the integer
 * formats); empty when it is valid. `root` resolves `$ref`.
 */
export function validateSchema(
  schema: Schema,
  value: unknown,
  root: Record<string, unknown> = schema as Record<string, unknown>,
  at = "$",
): string[] {
  if (schema === true) return [];
  if (schema === false) return [`${at}: nothing is allowed here`];
  for (const k of Object.keys(schema))
    if (!ANNOTATIONS.has(k) && !ASSERTIONS.has(k))
      throw new Error(`validateSchema: unknown keyword "${k}" at ${at}`);
  const out: string[] = [];
  const s = schema as Record<string, any>;
  if (typeof s["$ref"] === "string") {
    const ref = s["$ref"] as string;
    const m = /^#\/\$defs\/(.+)$/.exec(ref);
    if (!m) throw new Error(`validateSchema: $ref ${ref} is not local`);
    const target = (root["$defs"] as Record<string, Schema> | undefined)?.[
      m[1]!
    ];
    if (target === undefined)
      throw new Error(`validateSchema: $ref ${ref} names nothing`);
    out.push(...validateSchema(target, value, root, at));
  }
  if (s["type"] !== undefined) {
    const types = (
      Array.isArray(s["type"]) ? s["type"] : [s["type"]]
    ) as string[];
    const t = typeOf(value);
    const ok = types.some(
      (want) => want === t || (want === "number" && t === "integer"),
    );
    if (!ok) return [...out, `${at}: is ${t}, expected ${types.join(" | ")}`];
  }
  if ("const" in s && JSON.stringify(value) !== JSON.stringify(s["const"]))
    out.push(
      `${at}: is ${JSON.stringify(value)}, expected ${JSON.stringify(s["const"])}`,
    );
  if (
    Array.isArray(s["enum"]) &&
    !s["enum"].some((e: unknown) => JSON.stringify(e) === JSON.stringify(value))
  )
    out.push(
      `${at}: ${JSON.stringify(value)} is not one of ${JSON.stringify(s["enum"])}`,
    );
  if (typeof value === "number") {
    if (typeof s["minimum"] === "number" && value < s["minimum"])
      out.push(`${at}: ${value} < minimum ${s["minimum"]}`);
    if (typeof s["maximum"] === "number" && value > s["maximum"])
      out.push(`${at}: ${value} > maximum ${s["maximum"]}`);
    const range = INT_FORMATS[s["format"] as string];
    if (range) {
      if (!Number.isInteger(value))
        out.push(`${at}: ${value} is not an integer (${s["format"]})`);
      else if (value < range[0] || value > range[1])
        out.push(`${at}: ${value} is outside ${s["format"]}`);
    } else if (
      s["format"] !== undefined &&
      !NUMBER_FORMATS.has(s["format"] as string)
    )
      throw new Error(
        `validateSchema: unknown numeric format ${s["format"]} at ${at}`,
      );
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const r of (s["required"] as string[] | undefined) ?? [])
      if (!(r in obj)) out.push(`${at}: missing "${r}"`);
    const props = (s["properties"] as Record<string, Schema> | undefined) ?? {};
    for (const [k, v] of Object.entries(obj)) {
      if (k in props)
        out.push(...validateSchema(props[k]!, v, root, `${at}.${k}`));
      else if (s["additionalProperties"] !== undefined)
        out.push(
          ...validateSchema(
            s["additionalProperties"] as Schema,
            v,
            root,
            `${at}.${k}`,
          ),
        );
    }
  }
  if (Array.isArray(value)) {
    const prefix = (s["prefixItems"] as Schema[] | undefined) ?? [];
    value.forEach((v, i) => {
      if (i < prefix.length)
        out.push(...validateSchema(prefix[i]!, v, root, `${at}[${i}]`));
      else if (s["items"] !== undefined)
        out.push(
          ...validateSchema(s["items"] as Schema, v, root, `${at}[${i}]`),
        );
    });
    if (typeof s["minItems"] === "number" && value.length < s["minItems"])
      out.push(`${at}: ${value.length} items < minItems ${s["minItems"]}`);
    if (typeof s["maxItems"] === "number" && value.length > s["maxItems"])
      out.push(`${at}: ${value.length} items > maxItems ${s["maxItems"]}`);
  }
  for (const sub of (s["allOf"] as Schema[] | undefined) ?? [])
    out.push(...validateSchema(sub, value, root, at));
  if (Array.isArray(s["anyOf"])) {
    const tries = (s["anyOf"] as Schema[]).map((sub) =>
      validateSchema(sub, value, root, at),
    );
    if (!tries.some((t) => t.length === 0))
      out.push(...closest(tries, at, "anyOf"));
  }
  if (Array.isArray(s["oneOf"])) {
    const tries = (s["oneOf"] as Schema[]).map((sub) =>
      validateSchema(sub, value, root, at),
    );
    const passed = tries.filter((t) => t.length === 0).length;
    if (passed === 0) out.push(...closest(tries, at, "oneOf"));
    else if (passed > 1)
      out.push(`${at}: matches ${passed} branches of a oneOf`);
  }
  return out;
}

/** The problems of the branch that came closest (a tagged union's branch
 *  whose tag matched fails on its payload, not on its tag). */
function closest(tries: string[][], at: string, combinator: string): string[] {
  const tagMiss = (t: string[]) =>
    t.some((p) =>
      ["op", "kind", "type"].some((tag) => p.startsWith(`${at}.${tag}: `)),
    );
  const ranked = [...tries].sort(
    (a, b) => Number(tagMiss(a)) - Number(tagMiss(b)) || a.length - b.length,
  );
  const best = ranked[0] ?? [];
  return best.length > 0 && !tagMiss(best)
    ? best
    : [`${at}: matches no branch of the ${combinator}`];
}
