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

// The notices of the npm packages a bundle inlines: the one implementation
// for every bundle the repository ships. The `paged-node` bin
// (apps/cli/scripts/bundle.mjs, from its bundler's inputs) and Paged for
// macOS (apps/desktop/scripts/notices.mjs, from the editor's source maps and
// the main process's inputs) both use it.
//
// A bundle's input is a file path. The package a path belongs to is the
// directory after its LAST `node_modules/` (`@scope/name` or `name`), which
// is right for Bun's isolated store (node_modules/.bun/<key>/node_modules/
// <name>) and for a hoisted layout alike. A path outside node_modules is the
// workspace's own code.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The package directory of a module path, or undefined for first-party code. */
export function npmPackageDir(path) {
  const p = path.split("\\").join("/");
  const at = p.lastIndexOf("node_modules/");
  if (at < 0) return undefined;
  const rest = p.slice(at + "node_modules/".length).split("/");
  const name = rest[0].startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
  if (!name || name.startsWith(".")) return undefined;
  return `${p.slice(0, at)}node_modules/${name}`;
}

/** Name, version, declared licence and licence text of the package in `dir`. */
export function readNpmPackage(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const licenceFile = existsSync(dir)
    ? readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\..*)?$/i.test(f))
    : undefined;
  return {
    name: manifest.name,
    version: manifest.version,
    // A declared licence: the SPDX string, or an old-style object as JSON;
    // none is null (not the string "null", which would pass the check).
    license:
      typeof manifest.license === "string"
        ? manifest.license
        : manifest.license
          ? JSON.stringify(manifest.license)
          : null,
    text: licenceFile
      ? readFileSync(join(dir, licenceFile), "utf8").trim()
      : null,
  };
}

/**
 * The packages of a bundle's inputs, one per directory, sorted by name.
 * Throws when one has neither a licence file nor a declared licence.
 */
export function npmPackages(paths) {
  const packages = new Map();
  for (const path of paths) {
    const dir = npmPackageDir(path);
    if (!dir || packages.has(dir)) continue;
    packages.set(dir, readNpmPackage(dir));
  }
  const sorted = [...packages.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
  const missing = sorted.filter((p) => !p.text && !p.license);
  if (missing.length) {
    throw new Error(
      `no licence found for ${missing.map((p) => p.name).join(", ")}`,
    );
  }
  return sorted;
}

/** THIRD-PARTY-NOTICES.md for `packages`, under `intro`. */
export function npmNotices(packages, intro, title = "Third-party notices") {
  return [
    `# ${title}`,
    "",
    intro,
    "",
    ...packages.flatMap((p) => [
      `## ${p.name} ${p.version}`,
      "",
      `Licence: ${p.license ?? "not declared (the text below)"}`,
      "",
      ...(p.text ? ["```text", p.text, "```", ""] : []),
    ]),
  ].join("\n");
}
