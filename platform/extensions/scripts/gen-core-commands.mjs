#!/usr/bin/env node
// Typed CORE COMMANDS, generated from the engine wire's JSON Schema (ADR 323
// §21.12, engine ADR 187): every arm of `Mutation` in
// engine/core/crates/paged-wire/schema/mutation.schema.json becomes one row —
// the op name and its argument STRUCT as a plugin-api `ValueType`, derived
// from the arm's schema, never a hand list.
//
//   node scripts/gen-core-commands.mjs           # write the generated file
//   node scripts/gen-core-commands.mjs --check   # fail if it drifted
//
// The schema is written by the engine (`schemars`, next to the `Tsify` derive
// that writes the vendored wire.d.ts) and checked there twice: the committed
// file against the Rust types, and every op's fields and optionality against
// tsify's own declaration. So this script reads plain JSON and needs no
// TypeScript parser. CORE_REPO=<engine/core checkout> points it elsewhere.
//
// Type mapping (JSON Schema → ValueType):
//   string → text, or `ref` when the field is an id position (the wire
//   spells ids `…Id` / `page` / `master` / `from` / `to` / …; the ref's
//   `to` names the ADR 131 address kind the command also accepts there —
//   `frame` for a page item's raw id);
//   integer / number → number; boolean → bool; a fixed-length array of
//   numbers (a Rust tuple or `[f32; N]`) of 2 / 4 / 6 → point / bounds /
//   transform; any other array → list; a string enum of two or more members
//   (`enum`, or `oneOf` of `const`s) → enum; a named struct (a `$defs` object
//   with `properties`) / an inline object → struct (open, `shape` = its
//   `$defs` name); `ElementId` → ref to `item` (the wire's {kind, id}
//   object; the command takes an address);
//   any other union (`FieldKind`, `ZOrderTarget`, `Value`, `Mutation`) → an
//   OPAQUE struct (`shape` named, no fields): core validates it.
//   Not `required` → optional. A field the wire takes absent but whose
//   TypeScript type is `X | null` without `?` (an `Option` with no serde
//   default: nullable, not required, no `default`) → optional and listed in
//   `nullFill`, sent as null.
// A schema form this mapping does not know fails the run rather than
// guessing.
//
// Which ops are not commands and why, and what each one creates, live in
// core-command-table.json beside this script (the guard spec fails a catalog
// op that is neither a command nor there with a reason).
//
// The same rows go to the native host as JSON (engine ADR 1539), so a command
// has one argument schema wherever it is run.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const ROOT = new URL("..", import.meta.url).pathname;
const SCHEMA_IN_CORE = "crates/paged-wire/schema/mutation.schema.json";
export const SCHEMA = process.env.CORE_REPO
  ? resolve(process.env.CORE_REPO, SCHEMA_IN_CORE)
  : resolve(ROOT, "../../engine/core", SCHEMA_IN_CORE);
export const TARGET = resolve(
  ROOT,
  "packages/plugin-sdk/src/core-commands.generated.ts",
);

/** The same table for the native host. */
export const NATIVE_TARGET = resolve(
  ROOT,
  "../../engine/core/crates/paged-host/src/modules/core-commands.json",
);

const TABLE = JSON.parse(
  readFileSync(new URL("core-command-table.json", import.meta.url), "utf8"),
);

/** Id positions: field name → ADR 131 address kind (`item` = any page item). */
const ID_FIELDS = {
  storyId: "story",
  tableId: "table",
  pageId: "page",
  page: "page",
  afterPageId: "page",
  atPage: "page",
  after: "page",
  masterId: "master",
  master: "master",
  layerId: "layer",
  spreadId: "spread",
  guideId: "guide",
  sectionId: "section",
  variableId: "textVariable",
  listId: "numberingList",
  swatchId: "swatch",
  spotId: "swatch",
  gradientId: "gradient",
  styleId: "style",
  frameId: "frame",
  elementId: "frame",
  childId: "frame",
  containerId: "frame",
  from: "frame",
  to: "frame",
  frame: "frame",
  groupId: "frame",
  condition: "condition",
  set: "conditionSet",
};

function idKind(op, field) {
  if (field === "groupId" && /ColorGroup/.test(op)) return "colorGroup";
  return ID_FIELDS[field] ?? null;
}

const DEFS = "#/$defs/";
const OPAQUE = () => ({ kind: "struct", fields: {}, open: true });

/** One row per `Mutation` arm. `schemaText`: the JSON text of
 *  mutation.schema.json. */
function rowsOf(schemaText) {
  const schema = JSON.parse(schemaText);
  const defs = schema.$defs ?? {};

  /** The `$defs` name a `$ref` points at (the schema is self-contained). */
  function refName(s, at) {
    if (!s.$ref.startsWith(DEFS))
      throw new Error(`${at}: $ref ${s.$ref} does not point into $defs`);
    const name = s.$ref.slice(DEFS.length);
    if (!(name in defs))
      throw new Error(`${at}: $ref ${s.$ref} names no definition`);
    return name;
  }
  const isNullSchema = (s) =>
    s.type === "null" || (s.const === null && Object.keys(s).length === 1);
  /** A named struct: what tsify writes as an `interface`. */
  const isStruct = (s) =>
    s.type === "object" &&
    s.properties !== undefined &&
    !s.oneOf &&
    !s.anyOf &&
    !s.allOf;
  /** The members of a string enum schema (`enum` / `const`), else null. */
  function stringMembers(s) {
    if (Array.isArray(s.enum) && s.enum.every((m) => typeof m === "string"))
      return s.enum;
    if (typeof s.const === "string") return [s.const];
    return null;
  }

  /** Split `X | null` → { rest: X, nullable }. */
  function stripNull(s) {
    if (Array.isArray(s.type) && s.type.includes("null")) {
      const types = s.type.filter((t) => t !== "null");
      const rest = { ...s, type: types.length === 1 ? types[0] : types };
      if (Array.isArray(rest.enum))
        rest.enum = rest.enum.filter((m) => m !== null);
      return { rest, nullable: true };
    }
    for (const key of ["anyOf", "oneOf"]) {
      if (!Array.isArray(s[key]) || !s[key].some(isNullSchema)) continue;
      const arms = s[key].filter((x) => !isNullSchema(x));
      const { [key]: _drop, ...annotations } = s;
      const rest =
        arms.length === 1
          ? { ...annotations, ...arms[0] }
          : { ...annotations, [key]: arms };
      return { rest, nullable: true };
    }
    return { rest: s, nullable: false };
  }

  function members(node, depth, at) {
    const fields = {};
    const nullFill = [];
    const required = new Set(node.required ?? []);
    for (const [name, prop] of Object.entries(node.properties)) {
      const { type, nullable } = typeOf(prop, depth + 1, `${at}.${name}`);
      const field = { ...type };
      if (!required.has(name)) {
        field.optional = true;
        if (nullable && !("default" in prop)) nullFill.push(name);
      } else if (nullable) {
        field.optional = true;
        nullFill.push(name);
      }
      fields[name] = field;
    }
    return { fields, nullFill };
  }

  /** → { type: ValueType, nullable } */
  function typeOf(input, depth, at) {
    // Any JSON at all: a schema that only describes and defaults.
    if (Object.keys(input).every((k) => k === "description" || k === "default"))
      return { type: OPAQUE(), nullable: input.default === null };
    const { rest: s, nullable } = stripNull(input);
    if (typeof s.$ref === "string") {
      const name = refName(s, at);
      if (name === "ElementId")
        return { type: { kind: "ref", to: "item" }, nullable };
      const d = defs[name];
      if (isStruct(d)) {
        if (depth > 4)
          return {
            type: { kind: "struct", fields: {}, shape: name, open: true },
            nullable,
          };
        const { fields } = members(d, depth, name);
        return {
          type: { kind: "struct", fields, shape: name, open: true },
          nullable,
        };
      }
      const inner = typeOf(d, depth, name);
      if (inner.type.kind === "struct" && inner.type.shape === undefined)
        inner.type = { ...inner.type, shape: name };
      return { type: inner.type, nullable: nullable || inner.nullable };
    }
    const union = s.oneOf ?? s.anyOf;
    if (union) {
      if (!Array.isArray(union) || s.allOf)
        throw new Error(`${at}: unsupported union schema`);
      const lits = union.map(stringMembers);
      const all = lits.every((l) => l !== null) ? lits.flat() : null;
      if (all && all.length > 1)
        return { type: { kind: "enum", members: all }, nullable };
      return { type: OPAQUE(), nullable };
    }
    const lits = stringMembers(s);
    if (lits)
      return {
        type: lits.length > 1 ? { kind: "enum", members: lits } : OPAQUE(),
        nullable,
      };
    switch (s.type) {
      case "string":
        return { type: { kind: "text" }, nullable };
      case "integer":
      case "number":
        return { type: { kind: "number" }, nullable };
      case "boolean":
        return { type: { kind: "bool" }, nullable };
      case "array": {
        const fixed = s.minItems !== undefined && s.minItems === s.maxItems;
        if (fixed || s.prefixItems) {
          // A tuple: `prefixItems` (a Rust tuple) or `items` of a fixed length (`[T; N]`).
          const elems =
            s.prefixItems ?? Array.from({ length: s.minItems }, () => s.items);
          const numeric = elems.every(
            (e) => e && (e.type === "number" || e.type === "integer"),
          );
          const n = elems.length;
          if (numeric && n === 2) return { type: { kind: "point" }, nullable };
          if (numeric && n === 4) return { type: { kind: "bounds" }, nullable };
          if (numeric && n === 6)
            return { type: { kind: "transform" }, nullable };
          return { type: OPAQUE(), nullable };
        }
        if (!s.items) throw new Error(`${at}: an array schema without items`);
        return {
          type: { kind: "list", of: typeOf(s.items, depth, `${at}[]`).type },
          nullable,
        };
      }
      case "object":
        if (s.properties === undefined)
          throw new Error(`${at}: an object schema without properties`);
        if (depth > 4) return { type: OPAQUE(), nullable };
        return {
          type: {
            kind: "struct",
            fields: members(s, depth, at).fields,
            open: true,
          },
          nullable,
        };
      default:
        throw new Error(
          `${at}: unsupported schema ${JSON.stringify(s).slice(0, 200)}`,
        );
    }
  }

  const mutation = schema.$ref ? defs[refName(schema, "Mutation")] : null;
  if (!mutation || !Array.isArray(mutation.oneOf))
    throw new Error("the schema's root is not the `Mutation` union");

  const rows = [];
  for (const arm of mutation.oneOf) {
    const op = arm.properties?.op?.const;
    let argsNode = arm.properties?.args;
    // A newtype arm (`AlignItems(AlignItems)`): its arguments are the struct
    // it names.
    if (typeof argsNode?.$ref === "string")
      argsNode = defs[refName(argsNode, `${op}.args`)];
    // A struct without fields has no `properties`.
    if (argsNode?.type === "object" && !argsNode.additionalProperties)
      argsNode = { properties: {}, ...argsNode };
    if (typeof op !== "string" || !argsNode || !isStruct(argsNode)) {
      throw new Error(`Mutation arm ${op}: no literal op / args`);
    }
    const { fields, nullFill } = members(argsNode, 0, op);
    // Id positions become refs (the command also takes an address there).
    for (const [name, f] of Object.entries(fields)) {
      const k = idKind(op, name);
      if (k && f.kind === "text")
        fields[name] = {
          kind: "ref",
          to: k,
          ...(f.optional ? { optional: true } : {}),
        };
      else if (k && f.kind === "list" && f.of.kind === "text")
        fields[name] = { ...f, of: { kind: "ref", to: k } };
    }
    rows.push({ op, args: { kind: "struct", fields }, nullFill });
  }
  return rows;
}

/** The native host's table. */
export function generateNative(schemaText) {
  const lines = (entries) =>
    entries
      .map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
      .join(",\n");
  const ops = rowsOf(schemaText).map((r) => [
    r.op,
    { args: r.args, nullFill: r.nullFill },
  ]);
  return `{
  "ops": {
${lines(ops)}
  },
  "exclusions": {
${lines(Object.entries(TABLE.exclusions))}
  },
  "creates": {
${lines(Object.entries(TABLE.creates))}
  }
}
`;
}

/** The rows' argument types as source text, and the constants they name: the
 *  fields of a named struct that is used more than once are written once
 *  (every page load reads this table). */
function sharedSource(rows) {
  const uses = new Map();
  const walk = (node, visit) => {
    if (node === null || typeof node !== "object") return;
    for (const v of Object.values(node)) walk(v, visit);
    if (node.kind === "struct" && node.shape && Object.keys(node.fields).length)
      visit(node);
  };
  for (const r of rows)
    walk(r.args, (s) => {
      const text = JSON.stringify(s.fields);
      const seen = uses.get(text) ?? { shape: s.shape, fields: s.fields, n: 0 };
      uses.set(text, { ...seen, n: seen.n + 1 });
    });
  const taken = new Set();
  const names = new Map();
  for (const [text, { shape, n }] of uses) {
    if (n < 2) continue;
    // One struct cut at different depths has different fields.
    let name = shape;
    for (let i = 2; taken.has(name); i++) name = `${shape}${i}`;
    taken.add(name);
    names.set(text, name);
  }
  const source = (node) => {
    if (Array.isArray(node)) return `[${node.map(source).join(",")}]`;
    if (node === null || typeof node !== "object") return JSON.stringify(node);
    const entries = Object.entries(node).map(([k, v]) => {
      const name =
        k === "fields" && node.kind === "struct"
          ? names.get(JSON.stringify(v))
          : undefined;
      return `${JSON.stringify(k)}:${name ?? source(v)}`;
    });
    return `{${entries.join(",")}}`;
  };
  // Insertion order is inner structs first, so a constant follows those it
  // names.
  const constants = [...names].map(
    ([text, name]) =>
      `const ${name}: Fields = ${source(uses.get(text).fields)};`,
  );
  return { source, constants };
}

/** The plugin SDK's table. */
export function generate(schemaText) {
  const rows = rowsOf(schemaText);
  const { source, constants } = sharedSource(rows);
  const body = rows
    .map(
      (r) =>
        `  ${JSON.stringify(r.op)}: { args: ${source(r.args)}, nullFill: ${JSON.stringify(r.nullFill)} },`,
    )
    .join("\n");
  // The header still names wire.d.ts: the output is plugin-contract source
  // (a changed byte needs a contract version bump), and it declares what
  // wire.d.ts declares (the engine's parity test). It moves with the next bump.
  return `// GENERATED by scripts/gen-core-commands.mjs from packages/plugin-api/src/wire.d.ts
// (the vendored engine wire). Do not edit: run \`node scripts/gen-core-commands.mjs\`.
// One row per \`Mutation\` arm: its argument struct as a plugin-api ValueType, and
// the fields the wire requires but takes null for (\`nullFill\`).

import type { ValueType } from "@paged-media/plugin-api";

export interface CoreWireOpRow {
  args: Extract<ValueType, { kind: "struct" }>;
  nullFill: readonly string[];
}

type Fields = CoreWireOpRow["args"]["fields"];

// The fields of each struct more than one operation takes.
${constants.join("\n")}

export const CORE_WIRE_OPS: Readonly<Record<string, CoreWireOpRow>> = {
${body}
};

/** Wire ops that are NOT typed commands, each with the reason. */
export const CORE_COMMAND_EXCLUSIONS: Readonly<Record<string, string>> = ${JSON.stringify(TABLE.exclusions, null, 2)};

/** What a creating command makes. \`element\`: the engine mints it (reported
 *  in \`minted\`, bindable by handle) — \`multi\` mints one per \`elementIds\`
 *  entry; \`page\` / \`layer\`: found by diffing the page / layer list;
 *  \`named\`: the address follows from the args (\`{path}\` is one of them). The
 *  Rust side of this table is paged-canvas \`created_element_id\` (and
 *  \`duplicate_roots\`). */
export type CoreCommandCreates =
  | { by: "element"; kind: "frame" | "table"; multi?: true }
  | { by: "page" }
  | { by: "layer" }
  | { by: "named"; address: string };

export const CORE_COMMAND_CREATES: Readonly<Record<string, CoreCommandCreates>> = ${JSON.stringify(TABLE.creates, null, 2)};
`;
}

const isMain =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const schema = readFileSync(SCHEMA, "utf8");
  for (const [target, out] of [
    [TARGET, generate(schema)],
    [NATIVE_TARGET, generateNative(schema)],
  ]) {
    if (process.argv.includes("--check")) {
      if (!existsSync(target) || readFileSync(target, "utf8") !== out) {
        console.error(
          `${target} is stale: run node scripts/gen-core-commands.mjs`,
        );
        process.exit(1);
      }
    } else {
      writeFileSync(target, out);
      console.log(`wrote ${target}`);
    }
  }
  if (process.argv.includes("--check")) console.log("core commands up to date");
}
