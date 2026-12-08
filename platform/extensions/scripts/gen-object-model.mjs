#!/usr/bin/env node
// paged's object model for plug-ins (extensions ADR 1112), GENERATED from the
// engine's description of it, engine/core/docs/reference/object-model.json
// (engine ADR 1322; `cargo run -p paged-script --example emit-object-model`),
// so `host.model` grows with the scripting catalog without a hand edit:
//
//   packages/plugin-api/src/model.generated.ts — the types: every kind's
//     properties (the catalog's rows: what a read answers, what a write
//     takes), collections and methods, the units and origins;
//   packages/plugin-sdk/src/model-table.generated.ts — what the runtime needs
//     to know of a kind: its collections (a member that is a collection, and
//     the kind of its items), its methods and whether each reads or writes
//     (the catalog's kind of the `paged.*` function it calls), the address
//     kinds, the defaults, and the members the description lists for every
//     object, collection and document (a spec holds the runtime to them).
//
//   node scripts/gen-object-model.mjs           # write both files
//   node scripts/gen-object-model.mjs --check   # fail if either drifted
//
// Nothing here interprets the model: the engine's object model answers every
// call (`object_model.js`), so these files only type it and route it.
// CORE_REPO=<engine/core checkout> reads the description from elsewhere.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const ROOT = new URL("..", import.meta.url).pathname;
const MODEL_IN_CORE = "docs/reference/object-model.json";
export const MODEL = process.env.CORE_REPO
  ? resolve(process.env.CORE_REPO, MODEL_IN_CORE)
  : resolve(ROOT, "../../engine/core", MODEL_IN_CORE);
/** The vendored scripting catalog (`sync-catalog.mjs`): the `paged.*`
 *  functions' kinds and parameters. */
export const CATALOG = resolve(ROOT, "packages/plugin-api/src/catalog.json");
export const TYPES = resolve(
  ROOT,
  "packages/plugin-api/src/model.generated.ts",
);
export const TABLE = resolve(
  ROOT,
  "packages/plugin-sdk/src/model-table.generated.ts",
);

const pascal = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const IDENT = /^[A-Za-z_$][\w$]*$/;
const key = (s) => (IDENT.test(s) ? s : JSON.stringify(s));
const doc = (text, indent = "") =>
  text
    ? `${indent}/** ${text.replace(/\*\//g, "*\\/").replace(/\s+/g, " ").trim()} */\n`
    : "";

/** What a `paged.*` function is, for the gate: a read, or a write (a
 *  document function, a history step and an authoring call write). */
function effectOf(fn) {
  return fn.kind === "read" || fn.kind === "console" ? "read" : "write";
}

/** How many of a function's parameters a method fills with the object. */
const LEAD = {
  address: 1,
  id: 1,
  addressList: 1,
  range: 3,
  none: 0,
  // A find's scope fills none of the function's parameters (it joins the
  // options); a text's story and start two; a table's two; a cell's four.
  scope: 0,
  at: 2,
  table: 2,
  cell: 4,
};

/** The top-level parameters of a catalog signature (`(a, [t,l,b,r], c?)`). */
function params(signature) {
  const inner = signature.trim().replace(/^\(/, "").replace(/\)$/, "");
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of inner) {
    if (ch === "[" || ch === "{" || ch === "(") depth++;
    if (ch === "]" || ch === "}" || ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The read type of a catalog value type. */
function readType(t, object, objectType) {
  switch (t.kind) {
    case "bool":
      return "boolean";
    case "number":
      return t.keywords?.length
        ? ["number", ...t.keywords.map((k) => JSON.stringify(k))].join(" | ")
        : "number";
    case "length":
      return "number";
    case "color":
    case "text":
    case "bytes":
    case "asset":
      return "string";
    case "enum":
      return t.members.map((m) => JSON.stringify(m)).join(" | ");
    case "ref":
      return object ? objectType(object) : "string";
    case "bounds":
      return "[number, number, number, number]";
    case "transform":
      return "[number, number, number, number, number, number]";
    case "point":
      return "[number, number]";
    case "list":
      return `Array<${readType(t.of, object, objectType)}>`;
    case "map":
      return `Record<string, ${readType(t.of, object, objectType)}>`;
    case "struct":
      return "Record<string, unknown>";
    default:
      throw new Error(
        `object-model.json: a value type this generator does not know: ${JSON.stringify(t)}`,
      );
  }
}

/** The type a write takes: an object where a read answers one (or its
 *  address), a length as a number or a string with its unit. */
function writeType(t, object) {
  switch (t.kind) {
    case "length":
      return "number | string";
    case "bounds":
      return "ModelBounds";
    case "ref":
      return "ModelObjectArgument";
    case "list":
      return `ReadonlyArray<${writeType(t.of, object)}>`;
    case "map":
      return `Readonly<Record<string, ${writeType(t.of, object)}>>`;
    case "struct":
      return "Readonly<Record<string, unknown>>";
    default:
      return readType(t, object, () => "never");
  }
}

/** The two files' text for the description's and the catalog's JSON text. */
export function generate(modelText, catalogText) {
  const model = JSON.parse(modelText);
  const catalog = JSON.parse(catalogText);
  const functions = new Map(catalog.hostFunctions.map((f) => [f.name, f]));
  const kinds = model.kinds;
  const names = new Set(kinds.map((k) => k.kind));
  const objectType = (kind) =>
    kind === "auto" || !names.has(kind)
      ? "ModelObject"
      : `Model${pascal(kind)}`;

  // ------------------------------------------------------------ the types
  const typeParts = [];
  const mapRows = [];
  for (const k of kinds) {
    const P = pascal(k.kind);
    const rows = k.properties.filter((p) => !p.name.includes("["));
    const reads = rows
      .map(
        (p) =>
          `  ${key(p.name)}: ${readType(p.type, p.object, objectType)}${p.nullable ? " | null" : ""};`,
      )
      .join("\n");
    const writes = rows
      .filter((p) => p.access === "readWrite")
      .map(
        (p) =>
          `  ${key(p.name)}: ${writeType(p.type, p.object)}${p.nullable ? " | null" : ""};`,
      )
      .join("\n");
    const body = (rows) => (rows ? `{\n${rows}\n}` : "{}");
    typeParts.push(
      `${doc(`What \`${k.kind}.get\` answers, by row (\`${k.schema}\` in the catalog's objectSchemas).`)}export interface Model${P}Properties ${body(reads)}\n`,
    );
    typeParts.push(
      `${doc(`What \`${k.kind}.set\` takes: the writable rows.`)}export interface Model${P}Writes ${body(writes)}\n`,
    );
    const members = [];
    for (const c of k.collections)
      members.push(
        `${doc(c.summary, "  ")}  readonly ${key(c.name)}: ModelCollection<${JSON.stringify(c.of)}>;`,
      );
    for (const m of k.methods) {
      const fn = functions.get(m.calls);
      if (!fn)
        throw new Error(`${k.kind}.${m.name}: the catalog has no ${m.calls}`);
      const all = params(fn.params).slice(LEAD[m.this] ?? 0);
      const named = all.length === m.args.length;
      const args = m.args.map((a, i) => {
        const raw = named ? all[i] : "";
        const optional = raw.endsWith("?");
        const bare = raw.replace(/\?$/, "");
        const name = IDENT.test(bare)
          ? bare
          : a === "pageBounds"
            ? "bounds"
            : `arg${i}`;
        const type =
          a === "pageBounds"
            ? "ModelBounds"
            : a === "length"
              ? "number"
              : a === "object"
                ? "ModelObjectArgument"
                : a === "objects"
                  ? "ReadonlyArray<ModelObjectArgument>"
                  : a === "change"
                    ? "ModelChange"
                    : a === "about"
                      ? "ModelAbout"
                      : "unknown";
        return `${name}${optional ? "?" : ""}: ${type}`;
      });
      const r = m.returns;
      const returns =
        r === "value" || r === "json"
          ? "unknown"
          : r.object
            ? `${objectType(r.object.kind)} | null`
            : r.objects
              ? `Array<${objectType(r.objects.kind)}>`
              : r.id
                ? `${objectType(r.id.kind)} | null`
                : r.hits
                  ? `Array<${objectType(r.hits.kind)}>`
                  : "unknown";
      members.push(
        `${doc(`${m.summary} (\`${m.calls}\`)`, "  ")}  ${key(m.name)}(${args.join(", ")}): Promise<${returns}>;`,
      );
    }
    const base =
      k.kind === "document"
        ? `ModelObjectBase<"document">, ModelDocumentLifecycle`
        : `ModelObjectBase<${JSON.stringify(k.kind)}>`;
    typeParts.push(
      `${doc(k.summary || `A ${k.kind} (the catalog's \`${k.schema}\` rows).`)}export interface Model${P} extends ${base} {${members.length ? `\n${members.join("\n")}\n` : ""}}\n`,
    );
    const methods = k.methods.map((m) => JSON.stringify(m.name)).join(" | ");
    mapRows.push(
      `  ${key(k.kind)}: {\n    object: Model${P};\n    properties: Model${P}Properties;\n    writes: Model${P}Writes;\n    methods: ${methods || "never"};\n  };`,
    );
  }
  const units = model.settings.units.map((u) => JSON.stringify(u)).join(" | ");
  const origins = model.settings.origins
    .map((o) => JSON.stringify(o))
    .join(" | ");
  const types = `// GENERATED by scripts/gen-object-model.mjs from the engine's
// docs/reference/object-model.json (engine ADR 1322) and the vendored catalog.
// Do not edit: run \`node scripts/gen-object-model.mjs\` (extensions ADR 1112).

import type {
  ModelAbout,
  ModelBounds,
  ModelChange,
  ModelCollection,
  ModelDocumentLifecycle,
  ModelObjectArgument,
  ModelObjectBase,
} from "./model.js";

/** A unit lengths are read and written in. */
export type ModelUnits = ${units};
/** What positions are relative to. */
export type ModelOrigin = ${origins};

${typeParts.join("\n")}
/** Every kind of the model: its object, its rows read and written, its
 *  methods. */
export interface ModelKindMap {
${mapRows.join("\n")}
}

export type ModelKindName = keyof ModelKindMap;
/** An object of any kind (a document included). */
export type ModelObject = ModelKindMap[ModelKindName]["object"];
`;

  // ------------------------------------------------------------ the table
  const byAddress = {};
  const tableRows = [];
  for (const k of kinds) {
    for (const a of k.addressKinds)
      if (!(a in byAddress)) byAddress[a] = k.kind;
    const collections = Object.fromEntries(
      k.collections.map((c) => [c.name, c.of]),
    );
    const methods = Object.fromEntries(
      k.methods.map((m) => [m.name, effectOf(functions.get(m.calls))]),
    );
    tableRows.push(
      `  ${JSON.stringify(k.kind)}: { collections: ${JSON.stringify(collections)}, methods: ${JSON.stringify(methods)} },`,
    );
  }
  const shared = {
    object: model.object.properties.concat(
      model.object.methods.map((m) => m.name),
    ),
    collection: model.collection.properties.concat(model.collection.methods),
    document: model.documents.document.properties.concat(
      model.documents.document.methods.map((m) => m.name),
    ),
    documents: model.documents.functions,
  };
  const table = `// GENERATED by scripts/gen-object-model.mjs from the engine's
// docs/reference/object-model.json (engine ADR 1322) and the vendored catalog.
// Do not edit: run \`node scripts/gen-object-model.mjs\` (extensions ADR 1112).

/** A kind's collections (name → the kind of its items) and methods (name →
 *  whether the \`paged.*\` function it calls reads or writes). */
export interface ModelKindRow {
  collections: Readonly<Record<string, string>>;
  methods: Readonly<Record<string, "read" | "write">>;
}

export const MODEL_KINDS: Readonly<Record<string, ModelKindRow>> = {
${tableRows.join("\n")}
};

/** An address kind's model kind (the first kind that lists it, as the
 *  engine's model reads it). */
export const MODEL_ADDRESS_KINDS: Readonly<Record<string, string>> = ${JSON.stringify(byAddress)};

export const MODEL_UNITS: readonly string[] = ${JSON.stringify(model.settings.units)};
export const MODEL_ORIGINS: readonly string[] = ${JSON.stringify(model.settings.origins)};
export const MODEL_DEFAULTS = ${JSON.stringify({
    units: model.settings.defaultUnits,
    origin: model.settings.defaultOrigin,
    dpi: model.settings.defaultDpi,
  })} as const;

/** The members the description lists for every object, collection and
 *  document, and the documents API's functions. */
export const MODEL_MEMBERS: Readonly<Record<string, readonly string[]>> = ${JSON.stringify(shared)};
`;
  return { types, table };
}

const isMain =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const { types, table } = generate(
    readFileSync(MODEL, "utf8"),
    readFileSync(CATALOG, "utf8"),
  );
  if (process.argv.includes("--check")) {
    let stale = false;
    for (const [file, text] of [
      [TYPES, types],
      [TABLE, table],
    ]) {
      if (readFileSync(file, "utf8") !== text) {
        console.error(
          `${file} is stale: run node scripts/gen-object-model.mjs`,
        );
        stale = true;
      }
    }
    if (stale) process.exit(1);
    console.log("object model up to date");
  } else {
    writeFileSync(TYPES, types);
    writeFileSync(TABLE, table);
    console.log(`wrote ${TYPES}\nwrote ${TABLE}`);
  }
}
