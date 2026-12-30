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

// The native `paged` ships for a list of platforms (docs/adr/PM-0021), and
// the list is written in several places that must agree: the table
// (packages/paged/scripts/platforms.mjs), the platform packages' manifests,
// @paged-media/paged's optionalDependencies, the launcher's lookup
// (packages/paged/bin/native.js), the build matrix
// (.github/workflows/paged-binaries.yml), the publish order (stage.mjs and
// release.yml's PACKAGES) and the version guard
// (engine/core/scripts/check-wasm-package-versions.mjs). A platform added to
// one and not another would be built and never installed, or installed and
// never built. Then the launcher itself, over a stand-in binary: it passes
// the arguments, the streams and the exit status through, and names
// `paged-node` for a verb only that has.

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, test } from "bun:test";

import {
  PLATFORMS,
  platformDir,
  platformPackage,
} from "../../packages/paged/scripts/platforms.mjs";
import { PUBLIC_PACKAGES } from "../release/stage.mjs";

const ROOT = join(import.meta.dir, "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const json = (path) => JSON.parse(read(path));
const yaml = (path) => Bun.YAML.parse(read(path));

const paged = json("packages/paged/package.json");
const lookup = read("packages/paged/bin/native.js");

describe("the platform packages of the native paged", () => {
  test.each(PLATFORMS.map((p) => [p.key, p]))(
    "%s: its manifest is its row's",
    (_, p) => {
      const m = json(`${platformDir(p.key)}/package.json`);
      expect(m.name).toBe(platformPackage(p.key));
      expect(m.version).toBe(paged.version);
      expect(m.license).toBe(paged.license);
      expect(m.repository).toEqual({
        ...paged.repository,
        directory: platformDir(p.key),
      });
      expect(m.private).toBeUndefined();
      // os and cpu under publishConfig: the workspace links every platform's
      // package, the packed manifest carries them (tooling/js/pack.mjs).
      expect(m.publishConfig).toEqual({
        access: "public",
        os: [p.os],
        cpu: [p.cpu],
      });
      expect(m.os).toBeUndefined();
      expect(m.cpu).toBeUndefined();
      expect(m.files).toContain(p.binary);
      expect(m.files).toContain("THIRD-PARTY-NOTICES.md");
      for (const field of [
        "bin",
        "scripts",
        "dependencies",
        "optionalDependencies",
        "peerDependencies",
      ])
        expect(m[field]).toBeUndefined();
      // The binary and the copied licences are build outputs.
      const ignored = read(`${platformDir(p.key)}/.gitignore`).split("\n");
      for (const line of [
        "/bin/",
        "/LICENSE",
        "/LICENSE.md",
        "/THIRD-PARTY-NOTICES.md",
      ])
        expect(ignored).toContain(line);
      expect(p.binary).toBe(p.os === "win32" ? "bin/paged.exe" : "bin/paged");
    },
  );

  test("@paged-media/paged names each, from the workspace, and nothing else", () => {
    expect(paged.optionalDependencies).toEqual(
      Object.fromEntries(
        PLATFORMS.map((p) => [platformPackage(p.key), "workspace:*"]),
      ),
    );
    expect(paged.bin).toEqual({
      paged: "./bin/paged.js",
      "paged-node": "./dist/paged-node.js",
    });
    for (const f of ["bin/native.js", "bin/paged.js", "dist/paged-node.js"])
      expect(paged.files).toContain(f);
  });

  test("the lookup finds each by Node's platform and arch", () => {
    const table = /const PACKAGES = \{([^}]*)\}/.exec(lookup)?.[1] ?? "";
    const pairs = Object.fromEntries(
      [...table.matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]),
    );
    expect(pairs).toEqual(
      Object.fromEntries(PLATFORMS.map((p) => [p.key, platformPackage(p.key)])),
    );
    // bin/paged, bin/paged.exe on Windows: each row's `binary`.
    expect(lookup).toMatch(
      /join\(\s*dir,\s*"bin",\s*process\.platform === "win32" \? "paged\.exe" : "paged",?\s*\)/,
    );
  });

  test("the launcher and paged-node share the lookup", () => {
    // One file finds the binary; a second table or a second search of
    // node_modules is a second answer.
    expect(read("packages/paged/bin/paged.js")).toContain('from "./native.js"');
    expect(read("apps/cli/src/native.ts")).toContain(
      'from "../../../packages/paged/bin/native.js"',
    );
    for (const f of ["packages/paged/bin/paged.js", "apps/cli/src/native.ts"])
      expect(read(f)).not.toMatch(/@paged-media\/paged-|PAGED_BINARY_PATH/);
  });

  test("the build matrix builds each for its target", () => {
    const wf = yaml(".github/workflows/paged-binaries.yml");
    const rows = wf.jobs.build.strategy.matrix.include.map((r) => ({
      key: r.platform,
      target: r.target,
      binary: `bin/${r.binary}`,
    }));
    expect(rows).toEqual(
      PLATFORMS.map((p) => ({
        key: p.key,
        target: p.target,
        binary: p.binary,
      })),
    );
  });

  test("the release publishes them before @paged-media/paged, and calls the build", () => {
    const names = PUBLIC_PACKAGES.map((p) => p.name);
    const paged = names.indexOf("@paged-media/paged");
    for (const p of PLATFORMS)
      expect(names.indexOf(platformPackage(p.key))).toBeLessThan(paged);
    expect(
      PUBLIC_PACKAGES.filter((p) => p.dir.startsWith("packages/paged-")),
    ).toEqual(
      PLATFORMS.map((p) => ({
        name: platformPackage(p.key),
        dir: platformDir(p.key),
      })),
    );

    const release = yaml(".github/workflows/release.yml");
    expect(release.jobs.npm.env.PACKAGES.split(" ")).toEqual(
      names.map((n) => n.replace("@paged-media/", "")),
    );
    expect(release.jobs.npm.needs).toBe("binaries");
    expect(release.jobs.binaries.uses).toBe(
      "./.github/workflows/paged-binaries.yml",
    );

    const dry = yaml(".github/workflows/release-dry-run.yml");
    expect(dry.jobs.binaries.uses).toBe(
      "./.github/workflows/paged-binaries.yml",
    );
    expect(dry.jobs["dry-run"].needs).toContain("binaries");
  });

  test("their versions are held to the protocol with the others'", () => {
    const guard = read("engine/core/scripts/check-wasm-package-versions.mjs");
    for (const p of PLATFORMS)
      expect(guard).toContain(
        `"../../${platformDir(p.key)}": "${platformPackage(p.key)}"`,
      );
  });
});

// A stand-in for the native binary: it prints its arguments and exits with
// the status its first argument names (POSIX only: a shell script).
describe.skipIf(process.platform === "win32")("the launcher", () => {
  const dir = mkdtempSync(join(tmpdir(), "paged-launcher-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fake = join(dir, "paged");
  writeFileSync(
    fake,
    '#!/bin/sh\necho "args: $*"\necho "to stderr" >&2\ncase "$1" in\n  exit-*) exit "${1#exit-}" ;;\nesac\nexit 0\n',
  );
  chmodSync(fake, 0o755);
  const run = (args, binary = fake) =>
    spawnSync(
      process.execPath,
      [join(ROOT, "packages/paged/bin/paged.js"), ...args],
      {
        encoding: "utf8",
        env: { ...process.env, PAGED_BINARY_PATH: binary },
      },
    );

  test("passes the arguments, both streams and the exit status through", () => {
    const ok = run(["render", "a b.paged", "-o", "x.png"]);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe("args: render a b.paged -o x.png\n");
    expect(ok.stderr).toBe("to stderr\n");
    expect(run(["exit-1"]).status).toBe(1);
    expect(run(["exit-3"]).status).toBe(3);
  });

  test("a usage error of a verb only paged-node has, or of --plugins, names paged-node", () => {
    const ai = run(["exit-2", "ai"]);
    expect(ai.status).toBe(2);
    expect(ai.stderr).not.toContain("paged-node");
    const verb = spawnSync(
      process.execPath,
      [join(ROOT, "packages/paged/bin/paged.js"), "ai", "doc.paged", "brief"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PAGED_BINARY_PATH: join(dir, "usage"),
        },
      },
    );
    expect(verb.status).toBe(2);
    expect(verb.stderr).toContain("`ai` is the Node command line's");
    expect(verb.stderr).toContain("paged-node");
    const plugins = spawnSync(
      process.execPath,
      [join(ROOT, "packages/paged/bin/paged.js"), "get", "--plugins=./p.mjs"],
      {
        encoding: "utf8",
        env: { ...process.env, PAGED_BINARY_PATH: join(dir, "usage") },
      },
    );
    expect(plugins.status).toBe(2);
    expect(plugins.stderr).toContain("--plugins is the Node command line's");
  });

  test("a binary that is not there is a usage error that says so", () => {
    const r = run(["--version"], join(dir, "nope"));
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("PAGED_BINARY_PATH names");
  });

  // The stand-in of a native usage error: clap's exit 2.
  writeFileSync(
    join(dir, "usage"),
    '#!/bin/sh\necho "error: unrecognized" >&2\nexit 2\n',
  );
  chmodSync(join(dir, "usage"), 0o755);
});
