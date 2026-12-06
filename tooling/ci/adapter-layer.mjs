#!/usr/bin/env node
/**
 * The adapter layer's dependency rule (docs/adr/PM-0022 §2, engine ADR
 * 1325): compatibility adapters are crates named `paged-compat-*`; they
 * build on paged's generic core and the core never depends on them. This
 * check reads the engine workspace's declared dependencies (`cargo metadata
 * --no-deps`, every kind: normal, build, dev) and fails when a crate
 * outside the layer names a crate inside it.
 *
 * The one exception is the composition root: the `paged` binary
 * (`paged-cli`) assembles the adapter's commands (`paged ids`, PM-0022 §4).
 * It is named below with its reason; an exception that names no workspace
 * crate fails the check, so the list cannot rot.
 *
 *   node tooling/ci/adapter-layer.mjs     run in any directory of the repository
 */

import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = join(HERE, "..", "..", "engine", "core");

/** A crate of the adapter layer, by name. */
export const ADAPTER = /^paged-compat-/;

/** Crates outside the layer that may depend on it, each with why. */
export const COMPOSITION_ROOTS = {
  "paged-cli":
    "the `paged` binary assembles the adapter's commands (`paged ids serve/run/wsdl`, PM-0022 §4)",
};

/**
 * The violations in `metadata` (the JSON of `cargo metadata --no-deps`):
 * `{ crate, dependency, kind }` for every crate outside the layer and not a
 * composition root that names a crate of the layer.
 */
export function violations(metadata) {
  const members = new Set(metadata.workspace_members);
  const out = [];
  for (const pkg of metadata.packages) {
    if (!members.has(pkg.id)) continue;
    if (ADAPTER.test(pkg.name) || Object.hasOwn(COMPOSITION_ROOTS, pkg.name))
      continue;
    for (const dep of pkg.dependencies ?? []) {
      if (ADAPTER.test(dep.name))
        out.push({
          crate: pkg.name,
          dependency: dep.name,
          kind: dep.kind ?? "normal",
        });
    }
  }
  return out;
}

/** Problems with the check itself: no adapter crate found (the pattern
 *  matches nothing), an exception for a crate that does not exist. */
export function staleness(metadata) {
  const names = new Set(
    metadata.packages
      .filter((p) => metadata.workspace_members.includes(p.id))
      .map((p) => p.name),
  );
  const problems = [];
  if (![...names].some((n) => ADAPTER.test(n)))
    problems.push(
      "no `paged-compat-*` crate in the workspace: the check would pass on anything",
    );
  for (const root of Object.keys(COMPOSITION_ROOTS))
    if (!names.has(root))
      problems.push(`the exception ${root} names no workspace crate`);
  return problems;
}

function main() {
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--format-version", "1", "--no-deps", "--locked"],
      { cwd: ENGINE, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    ),
  );
  const problems = staleness(metadata);
  for (const v of violations(metadata))
    problems.push(
      `${v.crate} depends on the adapter crate ${v.dependency} (${v.kind}): the core never depends on an adapter (PM-0022 §2)`,
    );
  if (problems.length) {
    for (const p of problems) console.error(`adapter-layer: ${p}`);
    process.exit(1);
  }
  console.log(
    `adapter-layer: no crate outside paged-compat-* depends on it (exceptions: ${Object.keys(COMPOSITION_ROOTS).join(", ")})`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
