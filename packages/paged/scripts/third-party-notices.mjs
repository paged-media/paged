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

// THIRD-PARTY-NOTICES.md for the engine wasm this package ships.
//
// The three wasm modules (canvas, introspect, repo) are Rust, linked from
// several hundred crates of other authors. Their licences (MIT, Apache-2.0,
// BSD, ISC, Zlib, MPL-2.0, …; engine/core/deny.toml is the allowlist, checked
// by the `core / licenses` workflow) ask that the copyright notice and the
// licence text travel with a binary. This script writes that file:
//
//   1. `cargo metadata` over engine/core's workspace, resolved for
//      wasm32-unknown-unknown with the features the wasm is built with
//      (engine/core/scripts/build-wasm-packages.sh);
//   2. the crates the three wasm crates reach through normal dependencies.
//      Build scripts, dev-dependencies and proc-macro crates are left out:
//      they run at build time and are not in the binary. First-party crates
//      (no registry or git source) are the package's own licence; a patched
//      copy of another author's crate under engine/core/vendor has no source
//      either and is listed like a registry crate;
//   3. for each crate its name, version, licence expression and repository,
//      and the licence and notice files in its source directory, each
//      distinct text printed once with the crates it belongs to. The data a
//      crate carries (fonts, CMaps, profiles) has its own: the licence files
//      of its assets/, or the text under scripts/notices/ (DATA) where the
//      crate names the licence without shipping it.
//
// What it cannot promise: features are resolved for the whole workspace, so
// the list may name a crate that no shipped module links (never fewer); and
// a crate that ships no licence file is listed under "No licence file" with
// its declared expression only. The JavaScript in the `paged-node` bin has its
// own file, dist/THIRD-PARTY-NOTICES.md (apps/cli/scripts/bundle.mjs).
//
//   bun scripts/third-party-notices.mjs [out file]    default: ../THIRD-PARTY-NOTICES.md
//   bun scripts/third-party-notices.mjs --list        the crate table only, to stdout
//
// Another package that ships engine wasm writes its own file with the same
// walk (@paged-media/viewer: engine/core/web/idml-viewer/scripts/third-party-notices.mjs):
//
//   --crate=<name>[:<feature>+<feature>]   a shipped wasm crate (repeatable); replaces the three above
//   --workspace=<dir>                      another Cargo workspace of the repository (default engine/core)
//   --target=<triple>                      the target it is built for (default wasm32-unknown-unknown)
//   --title=<text>                         the file's heading
//   --intro=<text>                         the paragraphs under the heading
//
// The native `paged` of each platform package gets its file the same way
// (scripts/assemble-platforms.mjs: --crate=paged-cli and the platform's
// --target).
//
// It needs cargo and the crates' sources (cargo fetches what is missing).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { fenced } from "../../../tooling/js/npm-notices.mjs";

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repository = resolve(pkg, "..", "..");
const engine = join(repository, "engine", "core");

const args = process.argv.slice(2);
/** The values of every `--<name>=<value>` argument. */
const option = (name) =>
  args
    .filter((a) => a.startsWith(`--${name}=`))
    .map((a) => a.slice(name.length + 3));

// The Cargo workspace to walk: engine/core's, or another of the repository's
// (--workspace, relative to the repository root).
const workspace = option("workspace")[0]
  ? resolve(repository, option("workspace")[0])
  : engine;

/** The crates whose wasm this package ships, with their build features. */
const PAGED = [
  { crate: "paged-canvas-wasm", features: ["gpu"] },
  { crate: "paged-introspect-wasm", features: [] },
  { crate: "paged-repo-wasm", features: [] },
];
const named = option("crate").map((spec) => {
  const [crate, features = ""] = spec.split(":");
  return { crate, features: features.split("+").filter(Boolean) };
});
const SHIPPED = named.length > 0 ? named : PAGED;
const TARGET = option("target")[0] ?? "wasm32-unknown-unknown";
const LICENCE_FILE = /^(licen[sc]e|copying|copyright|notice|unlicense)/i;
const ASSET_LICENCE = /licen[sc]e|copying|copyright|notice/i;
/** Licences of data a crate carries without the text, by crate. */
const DATA = { "hayro-font": "hayro-font-foxit.txt" };
// A licence file larger than this is not a licence text.
const MAX_LICENCE_BYTES = 200_000;

function fail(message) {
  console.error(`third-party-notices: ${message}`);
  process.exit(1);
}

const listOnly = args.includes("--list");
const out = resolve(
  args.find((a) => !a.startsWith("--")) ?? join(pkg, "THIRD-PARTY-NOTICES.md"),
);

// A crate built with its default features names none.
const featureList = SHIPPED.flatMap((s) =>
  s.features.map((f) => `${s.crate}/${f}`),
).join(",");
const features = featureList ? ["--features", featureList] : [];

let metadata;
try {
  metadata = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version",
        "1",
        "--locked",
        "--filter-platform",
        TARGET,
        ...features,
      ],
      {
        cwd: workspace,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        stdio: ["ignore", "pipe", "inherit"],
      },
    ),
  );
} catch (error) {
  fail(`cargo metadata failed in ${workspace}: ${error.message}`);
}

const packages = new Map(metadata.packages.map((p) => [p.id, p]));
const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
const isProcMacro = (p) =>
  p.targets.length > 0 && p.targets.every((t) => t.kind.includes("proc-macro"));

const roots = SHIPPED.map(({ crate }) => {
  const found = metadata.packages.find(
    (p) => p.name === crate && p.source === null,
  );
  if (!found) fail(`${crate} is not a crate of ${workspace}`);
  return found.id;
});

// The closure over normal dependencies that apply to the target.
const linked = new Set();
const queue = [...roots];
while (queue.length > 0) {
  const id = queue.pop();
  if (linked.has(id)) continue;
  linked.add(id);
  const node = nodes.get(id);
  if (!node) fail(`${id} has no node in cargo's resolve`);
  for (const dep of node.deps) {
    // `kind: null` is a normal dependency; "build" and "dev" are not linked.
    if (!dep.dep_kinds.some((k) => k.kind === null)) continue;
    const target = packages.get(dep.pkg);
    if (!target) fail(`${dep.pkg} is not in cargo's package list`);
    if (isProcMacro(target)) continue;
    queue.push(dep.pkg);
  }
}

// A path crate is first-party unless it is a vendored copy (engine/core/vendor,
// or the walked workspace's own vendor/).
const vendorDirs = [...new Set([engine, workspace])].map(
  (w) => join(w, "vendor") + sep,
);
const thirdParty = (p) =>
  p.source !== null ||
  vendorDirs.some((v) => resolve(p.manifest_path).startsWith(v));
const crates = [...linked]
  .map((id) => packages.get(id))
  .filter(thirdParty)
  .sort(
    (a, b) =>
      a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
if (crates.length === 0) fail("no third-party crate found: the walk is wrong");

const label = (p) => `${p.name} ${p.version}`;
const table = [
  "| Crate | Version | Licence | Source |",
  "| --- | --- | --- | --- |",
  ...crates.map(
    (p) =>
      `| ${p.name} | ${p.version} | ${p.license ?? (p.license_file ? `see ${p.license_file}` : "not declared")} | ${p.repository ?? p.homepage ?? (p.source === null || p.source.startsWith("registry+") ? `https://crates.io/crates/${p.name}` : p.source)} |`,
  ),
];

if (listOnly) {
  console.log(table.join("\n"));
  process.exit(0);
}

// The licence and notice files of each crate, each distinct text once.
const texts = new Map(); // hash -> { text, name, users: string[] }
const without = [];
for (const p of crates) {
  const dir = dirname(p.manifest_path);
  let files;
  try {
    const assets = join(dir, "assets");
    files = [
      ...readdirSync(dir)
        .filter((n) => LICENCE_FILE.test(n))
        .sort()
        .map((n) => join(dir, n)),
      ...(existsSync(assets) ? readdirSync(assets) : [])
        .filter((n) => ASSET_LICENCE.test(n))
        .sort()
        .map((n) => join(assets, n)),
      ...(DATA[p.name] ? [join(pkg, "scripts", "notices", DATA[p.name])] : []),
    ];
  } catch (error) {
    fail(
      `the source of ${label(p)} is not readable (${dir}): ${error.message}`,
    );
  }
  let found = 0;
  for (const file of files) {
    const name = basename(file);
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > MAX_LICENCE_BYTES) continue;
    const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
    if (text.length === 0) continue;
    const hash = createHash("sha256").update(text).digest("hex");
    const entry = texts.get(hash) ?? { text, name, users: [] };
    entry.users.push(label(p));
    texts.set(hash, entry);
    found++;
  }
  if (found === 0) without.push(p);
}

const title = option("title")[0] ?? "Third-party notices: the engine wasm";
const intro = option("intro")[0]?.split("\n") ?? [
  "`@paged-media/paged` ships the paged engine as three WebAssembly modules",
  "(`paged_canvas_wasm_bg.wasm`, `introspect/paged_introspect_wasm_bg.wasm`,",
  "`repo/paged_repo_wasm_bg.wasm`). They are built from the Rust crates below,",
  "which belong to their authors and are used under the licences named. The",
  "package itself is AGPL-3.0-only OR LicenseRef-PMEL (`LICENSE.md`).",
  "",
  "Generated by `scripts/third-party-notices.mjs` from the engine's",
  "`Cargo.lock`: do not edit. The list is resolved for the whole workspace, so",
  "it may name a crate that no shipped module links. The JavaScript in the",
  "`paged-node` command has its own file, `dist/THIRD-PARTY-NOTICES.md`; the",
  "native `paged` comes in the platform packages, each with its own notices;",
  "the bundled face is Inter, under the SIL Open Font License 1.1",
  "(`fonts/OFL-inter.txt`).",
];
const lines = [
  `# ${title}`,
  "",
  ...intro,
  "",
  `## Crates (${crates.length})`,
  "",
  ...table,
  "",
];
if (without.length > 0) {
  lines.push(
    "## No licence file",
    "",
    "These crates publish no licence or notice file; the licence expression",
    "they declare is in the table above.",
    "",
    ...without.map((p) => `- ${label(p)} (${p.license ?? "not declared"})`),
    "",
  );
}
lines.push("## Licence texts", "");
const ordered = [...texts.values()].sort(
  (a, b) => b.users.length - a.users.length || a.text.localeCompare(b.text),
);
for (const entry of ordered) {
  lines.push(
    `### ${entry.name}: ${entry.users.length === 1 ? entry.users[0] : `${entry.users.length} crates`}`,
    "",
    ...(entry.users.length > 1 ? [entry.users.join(", "), ""] : []),
    fenced(entry.text),
    "",
  );
}
writeFileSync(out, lines.join("\n"));
console.log(
  `third-party-notices: ${crates.length} crates, ${texts.size} licence texts, ${without.length} without a licence file -> ${out} (${(statSync(out).size / 1024).toFixed(0)} KiB)`,
);
