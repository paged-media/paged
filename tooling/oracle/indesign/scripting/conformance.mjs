#!/usr/bin/env bun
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

/**
 * The InDesign half of the scripting conformance harness (engine ADR 1326):
 * records what InDesign does with each case under
 * engine/core/corpus/ids-scripts (or a private lane's folder), for the
 * replay in crates/paged-compat-ids-dom/tests/conformance/.
 *
 *   bun tooling/oracle/indesign/scripting/conformance.mjs record [--cases <dir>] [case ...]
 *   bun tooling/oracle/indesign/scripting/conformance.mjs hash <case dir>
 *
 * run-conformance.sh calls `record` holding InDesign's lock. Per case it
 * lays the job's folder out in a temporary directory (the case's files and
 * its mounts), runs the script through run-script.sh with the case's
 * arguments and dump-state.jsx, and writes `recorded/indesign.json` (the
 * result, its type, the console, the error, the state, the files the run
 * left and their digests) and a copy of each export the case compares by
 * content. The temporary folder's path never reaches a recording: it is
 * `{work}` there, as it is in the case's arguments.
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
export const PUBLIC_CASES = join(ROOT, "engine/core/corpus/ids-scripts");
export const DUMP_STATE = join(PUBLIC_CASES, "lib/dump-state.jsx");
export const SCHEMA = "paged.ids-conformance-recording/1";
export const WORK = "{work}";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The files below `dir`, as `/`-separated paths relative to it, sorted. */
export function files(dir, skip = () => false) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);
      const rel = relative(dir, path).split(sep).join("/");
      if (skip(rel)) continue;
      if (statSync(path).isDirectory()) walk(path);
      else out.push(rel);
    }
  };
  walk(dir);
  return out.sort();
}

/** A case: its folder, name and case.toml. */
export function loadCase(dir) {
  const config = Bun.TOML.parse(readFileSync(join(dir, "case.toml"), "utf8"));
  return { dir, name: basename(dir), config };
}

/** The case folders below `root` (any folder holding a case.toml). */
export function findCases(root) {
  return files(root)
    .filter((f) => f.endsWith("/case.toml"))
    .map((f) => join(root, dirname(f)))
    .sort();
}

/**
 * The digest of what a recording depends on: the case's files (not its
 * recordings), its mounts and dump-state.jsx, each as `name\nsha256\n`,
 * sorted by name. The replay computes the same and refuses a stale
 * recording.
 */
export function inputsHash(kase, dumpState = DUMP_STATE) {
  const entries = [];
  for (const f of files(kase.dir, (rel) => rel === "recorded")) {
    entries.push([f, sha256(readFileSync(join(kase.dir, f)))]);
  }
  for (const m of kase.config.mount ?? []) {
    const from = resolve(kase.dir, m.from);
    if (statSync(from).isDirectory()) {
      for (const f of files(from)) {
        entries.push([
          `mount:${m.to}/${f}`,
          sha256(readFileSync(join(from, f))),
        ]);
      }
    } else {
      entries.push([`mount:${m.to}`, sha256(readFileSync(from))]);
    }
  }
  entries.push(["dump-state.jsx", sha256(readFileSync(dumpState))]);
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return sha256(entries.map(([n, h]) => `${n}\n${h}\n`).join(""));
}

/** Lay the job's folder out: the case's files, then its mounts. */
export function layout(kase, work) {
  for (const f of files(kase.dir, (rel) => rel === "recorded")) {
    mkdirSync(dirname(join(work, f)), { recursive: true });
    copyFileSync(join(kase.dir, f), join(work, f));
  }
  for (const m of kase.config.mount ?? []) {
    const from = resolve(kase.dir, m.from);
    const to = join(work, m.to);
    if (statSync(from).isDirectory()) {
      for (const f of files(from)) {
        mkdirSync(dirname(join(to, f)), { recursive: true });
        copyFileSync(join(from, f), join(to, f));
      }
    } else {
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, to);
    }
  }
}

/** The digests of every file below `dir`, by relative path. */
export function inventory(dir) {
  return new Map(
    files(dir).map((f) => [f, sha256(readFileSync(join(dir, f)))]),
  );
}

/** The files a run made or changed: `[{path, bytes, sha256}]`, by path. */
export function exportsOf(before, dir) {
  const out = [];
  for (const [path, digest] of inventory(dir)) {
    if (before.get(path) === digest) continue;
    out.push({ path, bytes: statSync(join(dir, path)).size, sha256: digest });
  }
  return out;
}

/** The spellings of a folder's path a script may see. */
export function spellings(work) {
  const all = new Set([work]);
  if (work.startsWith("/private/")) all.add(work.slice("/private".length));
  else all.add(`/private${work}`);
  // Longest first, so `/private/x` is replaced before `/x` inside it.
  return [...all].sort((a, b) => b.length - a.length);
}

/** `value` with every spelling of the job's folder written `{work}`. */
export function normalize(value, names) {
  if (typeof value === "string") {
    let s = value;
    for (const n of names) s = s.split(n).join(WORK);
    return s;
  }
  if (Array.isArray(value)) return value.map((v) => normalize(v, names));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, normalize(v, names)]),
    );
  }
  return value;
}

/** The script arguments with `{work}` set to the job's folder. */
export function argsOf(kase, work) {
  return Object.entries(kase.config.args ?? {}).map(
    ([k, v]) => `${k}=${String(v).split(WORK).join(work)}`,
  );
}

/** The recording of one run, as `recorded/indesign.json` holds it. */
export function recording({ kase, indesign, date, raw, names, exports }) {
  const parsed = normalize(raw, names);
  let state = null;
  if (typeof parsed.state === "string") {
    state = normalize(JSON.parse(raw.state), names);
  }
  return {
    schema: SCHEMA,
    case: kase.name,
    indesign,
    date,
    inputs: inputsHash(kase),
    result: parsed.result,
    resultType: parsed.resultType,
    console: parsed.console,
    error: parsed.error,
    state,
    exports,
  };
}

function runScript(args) {
  const run = spawnSync("bash", [join(HERE, "run-script.sh"), ...args], {
    encoding: "utf8",
    env: { ...process.env, PAGED_INDESIGN_LOCK_HELD: "1" },
  });
  if (run.status !== 0) {
    throw new Error(`run-script.sh exited ${run.status}: ${run.stderr}`);
  }
}

/** InDesign's version and locale. */
function indesignInfo(scratch) {
  const probe = join(scratch, "version.jsx");
  writeFileSync(probe, "[app.version, String(app.locale)];\n");
  const out = join(scratch, "version.json");
  runScript(["--out", out, "--timeout", "120", probe]);
  const [version, locale] = JSON.parse(readFileSync(out, "utf8")).result;
  return { version, locale };
}

/** Record one case. */
function recordCase(kase, indesign, scratch) {
  const exportsDeclared = kase.config.export ?? [];
  const names = exportsDeclared.map((e) => basename(e.path));
  if (new Set(names).size !== names.length) {
    throw new Error(`${kase.name}: two exports share a file name`);
  }
  const work = realpathSync(mkdtempSync(join(scratch, "work-")));
  layout(kase, work);
  const before = inventory(work);
  const out = join(scratch, `${kase.name}.json`);
  runScript([
    "--out",
    out,
    "--state",
    DUMP_STATE,
    "--timeout",
    "300",
    join(work, kase.config.script),
    ...argsOf(kase, work),
  ]);
  const raw = JSON.parse(readFileSync(out, "utf8"));
  const exports = exportsOf(before, work);
  const recorded = join(kase.dir, "recorded");
  rmSync(recorded, { recursive: true, force: true });
  mkdirSync(recorded, { recursive: true });
  for (const e of exportsDeclared) {
    if (e.compare === "exists") continue;
    const from = join(work, e.path);
    if (existsSync(from)) copyFileSync(from, join(recorded, basename(e.path)));
  }
  const rec = recording({
    kase,
    indesign,
    date: new Date().toISOString().slice(0, 10),
    raw,
    names: spellings(work),
    exports,
  });
  writeFileSync(
    join(recorded, "indesign.json"),
    `${JSON.stringify(rec, null, 2)}\n`,
  );
  return rec;
}

function main(argv) {
  const [command, ...rest] = argv;
  let root = PUBLIC_CASES;
  const names = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--cases") root = resolve(rest[++i]);
    else names.push(rest[i]);
  }
  if (command === "hash") {
    for (const n of names) console.log(inputsHash(loadCase(resolve(n))));
    return;
  }
  if (command !== "record") {
    console.error(
      "usage: conformance.mjs record [--cases <dir>] [case ...] | hash <case dir>",
    );
    process.exit(2);
  }
  const cases = findCases(root)
    .map(loadCase)
    .filter((k) => names.length === 0 || names.includes(k.name));
  if (cases.length === 0) throw new Error(`no case under ${root}`);
  const scratch = mkdtempSync(join(tmpdir(), "paged-ids-conformance-"));
  try {
    const indesign = indesignInfo(scratch);
    for (const kase of cases) {
      const rec = recordCase(kase, indesign, scratch);
      const error = rec.error ? ` error ${rec.error.number}` : "";
      console.log(
        `==> ${kase.name}: ${rec.resultType}${error}, ${rec.exports.length} file(s)`,
      );
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) main(process.argv.slice(2));
