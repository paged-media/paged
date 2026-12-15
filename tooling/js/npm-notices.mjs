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
// macOS (apps/desktop/scripts/third-party.mjs, from the editor's source maps and
// the main process's inputs) both use it.
//
// A bundle's input is a file path. The package a path belongs to is the
// directory after its LAST `node_modules/` (`@scope/name` or `name`), which
// is right for Bun's isolated store (node_modules/.bun/<key>/node_modules/
// <name>) and for a hoisted layout alike. A path outside node_modules is the
// workspace's own code.
//
// It also holds the two Markdown helpers every notices file uses: `fenced`
// (packages/paged/scripts/third-party-notices.mjs fences its crate licence
// texts with it too) and `demote`, which nests one file inside another.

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
      ...(p.text ? [fenced(p.text), ""] : []),
    ]),
  ].join("\n");
}

/**
 * `text` as a fenced block, its fence one backtick longer than any run of
 * backticks in it, so a licence that quotes code cannot close it early.
 */
export function fenced(text, info = "text") {
  const longest = Math.max(
    2,
    ...(text.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  return [`${fence}${info}`, text, fence].join("\n");
}

/**
 * Every ATX heading of `md` one level down (to at most six), outside fenced
 * blocks, so a whole notices file becomes a section of another. A fence
 * closes only on the same character, at least as long and with nothing
 * after it (CommonMark), so a longer fence's text may hold a shorter one.
 */
export function demote(md) {
  let open;
  return md
    .split("\n")
    .map((line) => {
      const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (fence) {
        const [, run, rest] = fence;
        if (!open) {
          // A backtick fence's info string has no backtick.
          if (!(run[0] === "`" && rest.includes("`"))) open = run;
        } else if (
          run[0] === open[0] &&
          run.length >= open.length &&
          !rest.trim()
        ) {
          open = undefined;
        }
        return line;
      }
      return !open && /^ {0,3}#{1,5}( |$)/.test(line)
        ? line.replace("#", "##")
        : line;
    })
    .join("\n");
}
