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

// The engine's Cargo workspace has members outside engine/core (PM-0017):
// crates under modules/ and platform/shared/. Three places repeat that list
// in a form Cargo does not check, and each went stale without a sign:
//
//   - core-ci.yml's path filters: `core / ci` lints and tests every member,
//     yet a change to one outside engine/core did not start it;
//   - apps/server/server/engine/Dockerfile: it copied engine/core alone, so
//     Cargo could not load the workspace and the image could not be built;
//   - the cache keys of .github/actions/paged-cli and engine-wasm: a crate
//     the build links and the key does not hash would hand out a stale build.
//
// All three are derived here from the manifests.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { expect, test } from "bun:test";

const ROOT = join(import.meta.dir, "..", "..");
const ENGINE = join(ROOT, "engine", "core");
const read = (...p) => readFileSync(join(ROOT, ...p), "utf8");
const toml = (path) => Bun.TOML.parse(readFileSync(path, "utf8"));

const workspace = toml(join(ENGINE, "Cargo.toml")).workspace;

/** The crates scripts/build-wasm-packages.sh builds. */
const WASM_CRATES = [
  "paged-canvas-wasm",
  "paged-introspect-wasm",
  "paged-repo-wasm",
  "paged-sdk",
];

/** A directory of the repository, as a path from its root. */
const fromRoot = (dir) => relative(ROOT, dir);
const outsideEngine = (dir) => !fromRoot(dir).startsWith("engine/core/");

const members = workspace.members.map((m) => resolve(ENGINE, m));
const outside = members.filter(outsideEngine).map(fromRoot);

/** What a crate's build script reads outside the crate. */
function buildInputs(dir) {
  const script = join(dir, "build.rs");
  if (!existsSync(script)) return [];
  return [
    ...readFileSync(script, "utf8").matchAll(
      /rerun-if-changed=(\.\.\/[^"{}]+)"/g,
    ),
  ].map((m) => fromRoot(resolve(dir, m[1])));
}

/** The local crates `dir` builds with: its path dependencies, followed. */
function linked(dir, seen = new Set()) {
  if (seen.has(dir)) return seen;
  seen.add(dir);
  const manifest = toml(join(dir, "Cargo.toml"));
  const tables = [manifest, ...Object.values(manifest.target ?? {})];
  for (const t of tables)
    for (const kind of ["dependencies", "build-dependencies"])
      for (const [name, dep] of Object.entries(t[kind] ?? {})) {
        if (typeof dep.path === "string") linked(resolve(dir, dep.path), seen);
        else if (dep.workspace === true) {
          const shared = workspace.dependencies[name];
          if (typeof shared?.path === "string")
            linked(resolve(ENGINE, shared.path), seen);
        }
      }
  return seen;
}

/** A file to try a pattern on: the path itself, or one in the directory. */
const fileOf = (path) =>
  statSync(join(ROOT, path)).isDirectory() ? `${path}/any` : path;

/** Whether a change to `path` passes a workflow's `paths`: the last pattern
 *  that matches decides, and `!` excludes. */
function filtered(patterns, path) {
  let runs = false;
  for (const p of patterns) {
    const no = p.startsWith("!");
    if (new Bun.Glob(no ? p.slice(1) : p).match(fileOf(path))) runs = !no;
  }
  return runs;
}

test("the workspace has members outside engine/core, and each is there", () => {
  expect(outside.length).toBeGreaterThan(40);
  expect(outside.filter((d) => !existsSync(join(ROOT, d)))).toEqual([]);
});

const triggers = Bun.YAML.parse(read(".github", "workflows", "core-ci.yml")).on;

for (const event of ["push", "pull_request"]) {
  const patterns = triggers[event].paths;

  test(`core / ci runs on a ${event} that changes any member`, () => {
    const inputs = members
      .flatMap(buildInputs)
      .filter((d) => outsideEngine(join(ROOT, d)));
    expect(inputs).toContain("modules/sheet/registry/functions");
    const missed = [...outside, ...new Set(inputs)].filter(
      (d) => !filtered(patterns, d),
    );
    expect(missed).toEqual([]);
  });

  test(`core / ci's ${event} filters name nothing that left the workspace`, () => {
    // Test data of members, which no manifest names.
    const DATA = ["modules/data/conformance/**"];
    const known = [...outside, ...members.flatMap(buildInputs)];
    const stale = patterns
      .filter((p) => /^(modules|platform)\//.test(p) && !DATA.includes(p))
      .filter((p) => !known.some((d) => filtered([p], d)));
    expect(stale).toEqual([]);
  });
}

test("the engine image copies every member, where the workspace expects it", () => {
  const dockerfile = read("apps", "server", "server", "engine", "Dockerfile");
  const build = dockerfile.split(/^FROM /m)[1];
  const copies = [...build.matchAll(/^COPY (\S+) (\S+)$/gm)];
  // A tree copied elsewhere would break the members' relative paths.
  expect(copies.filter(([, src, dest]) => src !== dest)).toEqual([]);
  const trees = copies.map(([, src]) => `${src}/`);
  const missed = members
    .map(fromRoot)
    .filter((d) => !trees.some((t) => `${d}/`.startsWith(t)));
  expect(missed).toEqual([]);
});

test("the engine image builds with the engine's toolchain", () => {
  const { channel } = toml(join(ENGINE, "rust-toolchain.toml")).toolchain;
  expect(read("apps", "server", "server", "engine", "Dockerfile")).toContain(
    `FROM rust:${channel}-`,
  );
});

/** The vendored crates that stand in for a registry crate. */
const vendored = Object.values(
  toml(join(ENGINE, "Cargo.toml")).patch?.["crates-io"] ?? {},
)
  .filter((dep) => typeof dep.path === "string")
  .map((dep) => fromRoot(resolve(ENGINE, dep.path)));

for (const [action, built] of Object.entries({
  "paged-cli": ["paged-cli"],
  "engine-wasm": WASM_CRATES,
}))
  test(`the ${action} cache key hashes every crate it builds from`, () => {
    const source = read(".github", "actions", action, "action.yml");
    const hashed = [
      ...source
        .slice(source.indexOf("hashFiles("), source.indexOf(") }}"))
        .matchAll(/'([^']+)'/g),
    ].map((m) => m[1]);
    const crates = built.flatMap((c) => [...linked(join(ENGINE, "crates", c))]);
    const needed = [
      ...crates.map(fromRoot),
      ...crates.flatMap(buildInputs),
      ...vendored,
    ];
    expect(vendored.length).toBeGreaterThan(0);
    expect(needed.filter((d) => !filtered(hashed, d))).toEqual([]);
  });

test("the paged-cli key's crates include the sheet module's", () => {
  const crates = [...linked(join(ENGINE, "crates", "paged-cli"))];
  expect(crates.map(fromRoot)).toContain("modules/sheet/sheet-core");
  expect(crates.flatMap(buildInputs)).toContain(
    "modules/sheet/registry/functions",
  );
});
