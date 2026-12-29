#!/usr/bin/env node
/**
 * The composites ratchet: no new TypeScript code that assembles a document
 * change out of several, unseen.
 *
 * A capability belongs in the engine, once, where every surface reaches it
 * (the editor, a script, the command line, the server). TypeScript that
 * builds a batch of mutations is either glue of the interface — one undo
 * step over a selection, a form's draft, a gesture — or a capability that
 * only that one surface has. `tooling/composites.json` lists every such
 * builder as one or the other, and this check holds the tree to the list:
 *
 *   - a builder that is not listed FAILS: call the core function, add the
 *     missing one, or list the builder with its reason;
 *   - a listed builder that is gone FAILS: take its entry out;
 *   - a declaration with more or fewer builders than listed FAILS;
 *   - an entry that says its core function is missing FAILS once the
 *     scripting catalog has it, and one that names a function the catalog
 *     does not have FAILS unless it says so.
 *
 *   node tooling/ci/composites.mjs          the check
 *   node tooling/ci/composites.mjs --list   the totals, and the builders by
 *                                           the core function they stand for
 *   node tooling/ci/composites.mjs --root <dir>   check another tree (the test)
 *
 * What counts as a builder, in first-party TypeScript outside tests:
 *
 *   1. the literal `op: "batch"` (not in a type);
 *   2. a call of a batch door, `….batch(…)`;
 *   3. a call of a batch helper: a declaration listed as `helper`, which
 *      wraps the operations it is given, so what is composed is composed by
 *      its caller.
 *
 * An entry is one top-level declaration (`in`) of one file. `count` is how
 * many builders it holds, 1 when absent; two entries may share a
 * declaration when its builders are of different kinds. The kinds:
 *
 *   ui         interface glue; `why` says which
 *   core       stands in for `function`, a name of the scripting catalog;
 *              `missing: true` when the catalog has no such function yet
 *   helper     wraps the operations its caller composed; its callers are
 *              listed themselves
 *   door       passes on the batch it is handed (the object model, the
 *              script bridge), or only writes about one
 *   undecided  read, and not settled; `why` says what is open
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export const LIST = "tooling/composites.json";
export const CATALOG = "engine/core/crates/paged-introspect/catalog.json";
export const KINDS = ["ui", "core", "helper", "door", "undecided"];

const SOURCE = /\.(ts|tsx|mts|mjs)$/;
const NOT_SOURCE = [
  /(^|\/)(tests?|__tests__|e2e|scripts|fixtures|dist|vendor|generated|benches|examples|conformance|web-conformance|test-kit|wasm)\//,
  /^tooling\//,
  /\.(test|spec)\.[a-z]+$/,
  /\.d\.m?ts$/,
  /\.generated\.[a-z]+$/,
];

/** Whether a repository-relative path is TypeScript this check reads. */
export function counted(path) {
  return SOURCE.test(path) && !NOT_SOURCE.some((re) => re.test(path));
}

const DECLARATION =
  /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|enum|interface|type|namespace)\s+([A-Za-z_$][\w$]*)/;
const COMMENT = /^\s*(\/\/|\*|\/\*)/;
const LITERAL = /["']?\bop["']?:\s?["']batch["']/;
/** The same literal as a type: a member that ends in `;`, or the object
 *  type of a type argument. */
const TYPE = /["']?\bop["']?:\s?["']batch["']\s*(;|\}\s*>)/;
const DOOR = /\.batch(\?\.)?\(/;

/** The builders of one file: `{ in, line, form }`. `helpers` lists the
 *  batch helpers as `{ name, file, exported }`: one that is not exported
 *  has its callers in its own file. */
export function builders(path, text, helpers = []) {
  const names = helpers
    .filter((h) => h.exported || h.file === path)
    .map((h) => h.name.replaceAll("$", "\\$"));
  const call =
    names.length > 0
      ? new RegExp(`(?<!function\\s)(?<![\\w$.])(?:${names.join("|")})\\(`)
      : null;
  const out = [];
  let top = "(module)";
  text.split("\n").forEach((line, i) => {
    const d = DECLARATION.exec(line);
    if (d) top = d[2];
    if (COMMENT.test(line)) return;
    const form =
      LITERAL.test(line) && !TYPE.test(line)
        ? "literal"
        : DOOR.test(line)
          ? "door"
          : call?.test(line)
            ? "helper"
            : null;
    if (form) out.push({ in: top, line: i + 1, form });
  });
  return out;
}

/** Whether `text` exports its top-level declaration `name`. */
export function exportsName(text, name) {
  return text.split("\n").some((line) => {
    const d = DECLARATION.exec(line);
    return d?.[2] === name && Boolean(d[1]);
  });
}

const keyOf = (file, name) => `${file}#${name}`;

/** What is wrong with the list itself. */
export function malformed(entries) {
  const out = [];
  for (const e of entries) {
    const at = `${e.file} ${e.in}`;
    if (!e.file || !e.in) out.push(`${at}: an entry needs "file" and "in"`);
    if (!KINDS.includes(e.kind))
      out.push(`${at}: kind "${e.kind}" is none of ${KINDS.join(", ")}`);
    if (e.kind === "core" ? !e.function : !e.why)
      out.push(
        `${at}: ${e.kind === "core" ? 'a core entry names its "function"' : `${e.kind === "undecided" ? "an" : "a"} ${e.kind} entry needs its "why"`}`,
      );
    if (e.count != null && !(Number.isInteger(e.count) && e.count > 0))
      out.push(`${at}: "count" is a positive whole number`);
  }
  return out;
}

/**
 * The tree's builders against the list: one message per violation.
 * `found` maps a file to its builders; `catalog` is the set of the
 * scripting catalog's function names.
 */
export function judge(entries, found, catalog) {
  const out = malformed(entries);
  const listed = new Map();
  for (const e of entries) {
    const key = keyOf(e.file, e.in);
    listed.set(key, (listed.get(key) ?? 0) + (e.count ?? 1));
  }
  const here = new Map();
  for (const [file, list] of found) {
    for (const b of list) {
      const key = keyOf(file, b.in);
      here.set(key, [...(here.get(key) ?? []), b]);
    }
  }
  for (const [key, list] of here) {
    const [file, name] = key.split("#");
    const want = listed.get(key);
    const at = list.map((b) => b.line).join(", ");
    if (want == null)
      out.push(
        `${file}:${at}: ${name} builds a batch and is not listed. Call the core function that does this; or list it in ${LIST} as "ui" with the reason, or as "core" with the function it stands in for`,
      );
    else if (list.length !== want)
      out.push(
        `${file}:${at}: ${name} holds ${list.length} batch builder(s), ${LIST} lists ${want}: ${list.length > want ? "a new one needs its reason" : "lower its count"}`,
      );
  }
  for (const key of listed.keys()) {
    if (here.has(key)) continue;
    const [file, name] = key.split("#");
    out.push(
      `${file}: ${name} builds no batch any more (or moved): take its entry out of ${LIST}`,
    );
  }
  for (const e of entries) {
    if (e.kind !== "core" || !e.function) continue;
    const has = catalog.has(e.function);
    if (e.missing && has)
      out.push(
        `${e.file}: ${e.in} stands in for ${e.function}, which the scripting catalog has now: call it, or take "missing" off the entry`,
      );
    if (!e.missing && !has)
      out.push(
        `${e.file}: ${e.in} names ${e.function}, which is not in the scripting catalog: correct the name, or mark it "missing": true`,
      );
  }
  return out;
}

/** The tree at `root`: its list, its builders and its catalog's names. */
export function read(root) {
  const { builders: entries } = JSON.parse(
    readFileSync(join(root, LIST), "utf8"),
  );
  const catalog = new Set(
    JSON.parse(readFileSync(join(root, CATALOG), "utf8")).hostFunctions.map(
      (f) => f.name,
    ),
  );
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  )
    .split("\n")
    .filter(counted);
  const texts = new Map();
  for (const file of files) {
    try {
      const text = readFileSync(join(root, file), "utf8");
      if (/batch/i.test(text)) texts.set(file, text);
    } catch {
      // Deleted in the working tree, still in the index.
    }
  }
  const helpers = entries
    .filter((e) => e.kind === "helper")
    .map((e) => ({
      name: e.in,
      file: e.file,
      exported: exportsName(texts.get(e.file) ?? "", e.in),
    }));
  // A caller need not say "batch" anywhere else: read those files too.
  const names = helpers.filter((h) => h.exported).map((h) => h.name);
  for (const file of files) {
    if (texts.has(file) || names.length === 0) continue;
    try {
      const text = readFileSync(join(root, file), "utf8");
      if (names.some((n) => text.includes(`${n}(`))) texts.set(file, text);
    } catch {
      // As above.
    }
  }
  const found = new Map();
  for (const [file, text] of texts) {
    const list = builders(file, text, helpers);
    if (list.length > 0) found.set(file, list);
  }
  return { entries, found, catalog };
}

/** The totals of the list, as `--list` prints them. */
export function totals(entries) {
  const out = Object.fromEntries(
    KINDS.map((k) => [k, { entries: 0, builders: 0 }]),
  );
  for (const e of entries) {
    out[e.kind].entries += 1;
    out[e.kind].builders += e.count ?? 1;
  }
  return out;
}

function print(entries) {
  for (const [kind, n] of Object.entries(totals(entries)))
    console.log(
      `${kind.padEnd(10)} ${n.entries} entries, ${n.builders} builders`,
    );
  const by = Map.groupBy(
    entries.filter((e) => e.kind === "core"),
    (e) => `${e.function}${e.missing ? " (missing)" : ""}`,
  );
  for (const name of [...by.keys()].sort()) {
    console.log(`\n${name}`);
    for (const e of by.get(name)) console.log(`  ${e.file} ${e.in}`);
  }
  console.log("\nundecided");
  for (const e of entries.filter((e) => e.kind === "undecided"))
    console.log(`  ${e.file} ${e.in}: ${e.why}`);
}

function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--root");
  const root = at < 0 ? resolve(HERE, "../..") : resolve(args[at + 1]);
  const { entries, found, catalog } = read(root);
  if (args.includes("--list")) return print(entries);
  const wrong = judge(entries, found, catalog);
  for (const w of wrong) console.error(w);
  if (wrong.length > 0) {
    console.error(`\ncomposites: ${wrong.length} violation(s)`);
    process.exit(1);
  }
  const all = [...found.values()].reduce((n, l) => n + l.length, 0);
  console.log(
    `composites: ${all} batch builders in ${found.size} files, all listed`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
