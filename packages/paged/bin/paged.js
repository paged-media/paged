#!/usr/bin/env node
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

// The `paged` bin of @paged-media/paged (docs/adr/PM-0021): it finds the
// native `paged` npm installed for this platform, one of the package's
// optional dependencies @paged-media/paged-<platform>, and runs it with this
// process's arguments, standard streams and exit status. It does nothing
// else: every command is the native program's.
//
// PAGED_BINARY_PATH names another binary to run (a local build of
// engine/core's paged-cli, or a platform npm has no package for).
//
// The Node CLI ships beside it as `paged-node` (dist/paged-node.js): the one
// that hosts JavaScript plugin bundles (--plugins), and the verbs that need
// Node (ai, ml, run, …). A command only it has fails here as a usage error,
// and this says where it lives.

import { spawn } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** `${process.platform}-${process.arch}` → the package with its binary
 *  (packages/paged/scripts/platforms.mjs; tooling/ci/paged-platforms.test.mjs
 *  holds this table to it). */
const PACKAGES = {
  "darwin-arm64": "@paged-media/paged-darwin-arm64",
  "darwin-x64": "@paged-media/paged-darwin-x64",
  "linux-arm64": "@paged-media/paged-linux-arm64",
  "linux-x64": "@paged-media/paged-linux-x64",
  "win32-x64": "@paged-media/paged-win32-x64",
};

/** paged-node's verbs the native `paged` does not have (apps/cli's
 *  npm-bundle spec holds this list to its verb table and cli.json). */
const NODE_ONLY = [
  "ai",
  "apply",
  "batch",
  "commands",
  "create",
  "delete",
  "generate",
  "merge",
  "ml",
  "plugins",
  "preflight",
  "run",
  "schema",
];

const platform = `${process.platform}-${process.arch}`;

function fail(message) {
  process.stderr.write(`paged: ${message}\n`);
  process.exit(2);
}

function binary() {
  const given = process.env["PAGED_BINARY_PATH"];
  if (given) {
    if (!existsSync(given))
      fail(`PAGED_BINARY_PATH names ${given}, which does not exist`);
    return given;
  }
  const name = PACKAGES[platform];
  if (!name) {
    fail(
      `there is no native paged for ${platform} (it ships for ${Object.keys(PACKAGES).join(", ")}). ` +
        "`paged-node`, the Node command line in this package, runs everywhere Node does; " +
        "PAGED_BINARY_PATH runs a paged built for this machine (cargo build -p paged-cli).",
    );
  }
  let dir;
  try {
    dir = dirname(
      createRequire(import.meta.url).resolve(`${name}/package.json`),
    );
  } catch {
    fail(
      `${name} is not installed. It is an optional dependency of @paged-media/paged that the ` +
        "package manager installs for this platform, unless optional dependencies were left out " +
        "(npm --omit=optional or --no-optional, pnpm --no-optional, yarn --ignore-optional) or the " +
        "install was copied from another platform: install @paged-media/paged again here, with them.",
    );
  }
  const file = join(
    dir,
    "bin",
    process.platform === "win32" ? "paged.exe" : "paged",
  );
  if (!existsSync(file)) fail(`${name} is installed but has no ${file}`);
  if (process.platform !== "win32") {
    try {
      accessSync(file, constants.X_OK);
    } catch {
      // A tarball unpacked without its modes; the binary is ours to fix.
      try {
        chmodSync(file, 0o755);
      } catch {
        fail(`${file} is not executable`);
      }
    }
  }
  return file;
}

const args = process.argv.slice(2);
const file = binary();
const child = spawn(file, args, { stdio: "inherit" });

// The signal a terminal or a supervisor sends this process reaches the
// binary; this process waits for it to end and ends as it did.
const forward = ["SIGINT", "SIGTERM", "SIGHUP"];
for (const signal of forward) process.on(signal, () => child.kill(signal));

child.on("error", (error) => fail(`could not run ${file}: ${error.message}`));
child.on("exit", (code, signal) => {
  if (signal) {
    for (const s of forward) process.removeAllListeners(s);
    process.kill(process.pid, signal);
    return;
  }
  const verb = args.find((a) => !a.startsWith("-"));
  const plugins = args.some(
    (a) => a === "--plugins" || a.startsWith("--plugins="),
  );
  if (code === 2 && (plugins || NODE_ONLY.includes(verb ?? ""))) {
    process.stderr.write(
      `paged: ${plugins ? "--plugins" : `\`${verb}\``} is the Node command line's: run the same arguments with \`paged-node\`, from the same package (\`paged-node --help\` lists its verbs)\n`,
    );
  }
  process.exitCode = code ?? 1;
});
