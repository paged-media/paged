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

// Where the native `paged` is and how it is run (docs/adr/PM-0021): the one
// lookup, used by the `paged` bin beside this file and by `paged-node`
// (apps/cli), which hands it the commands both have (docs/adr/PM-0026).
// npm installs the binary as one of the package's optional dependencies,
// @paged-media/paged-<platform>; PAGED_BINARY_PATH names another one to run
// (a local build of engine/core's paged-cli, or a platform npm has no
// package for). Plain Node, `node:` builtins only, no build step; its types
// are native.d.ts.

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

const BUILD =
  "PAGED_BINARY_PATH runs a paged built for this machine (cargo build -p paged-cli)";

/** The binary to run; throws an Error that says why there is none and what
 *  to do about it. */
export function nativeBinary() {
  const given = process.env["PAGED_BINARY_PATH"];
  if (given) {
    if (!existsSync(given))
      throw new Error(`PAGED_BINARY_PATH names ${given}, which does not exist`);
    return given;
  }
  const platform = `${process.platform}-${process.arch}`;
  const name = PACKAGES[platform];
  if (!name)
    throw new Error(
      `there is no native paged for ${platform} (it ships for ${Object.keys(PACKAGES).join(", ")}). ` +
        `${BUILD}; without one, only \`paged-node\`'s own verbs run here, and they write no .idml or .pdf.`,
    );
  let dir;
  try {
    dir = dirname(
      createRequire(import.meta.url).resolve(`${name}/package.json`),
    );
  } catch {
    throw new Error(
      `${name} is not installed. It is an optional dependency of @paged-media/paged that the ` +
        "package manager installs for this platform, unless optional dependencies were left out " +
        "(npm --omit=optional or --no-optional, pnpm --no-optional, yarn --ignore-optional) or the " +
        `install was copied from another platform: install @paged-media/paged again here, with them. ${BUILD}.`,
    );
  }
  const file = join(
    dir,
    "bin",
    process.platform === "win32" ? "paged.exe" : "paged",
  );
  if (!existsSync(file))
    throw new Error(`${name} is installed but has no ${file}. ${BUILD}.`);
  if (process.platform !== "win32") {
    try {
      accessSync(file, constants.X_OK);
    } catch {
      // A tarball unpacked without its modes; the binary is ours to fix.
      try {
        chmodSync(file, 0o755);
      } catch {
        throw new Error(`${file} is not executable`);
      }
    }
  }
  return file;
}

/** Run the binary with `args` on this process's standard streams, and
 *  answer its exit status. A signal a terminal or a supervisor sends this
 *  process reaches the binary; this process waits for it to end and, when a
 *  signal ended it, ends the same way. */
export async function runNative(args) {
  const file = nativeBinary();
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: "inherit" });
    const forward = ["SIGINT", "SIGTERM", "SIGHUP"].map((signal) => [
      signal,
      () => child.kill(signal),
    ]);
    const release = () => {
      for (const [signal, handler] of forward)
        process.removeListener(signal, handler);
    };
    for (const [signal, handler] of forward) process.on(signal, handler);
    child.on("error", (error) => {
      release();
      reject(new Error(`could not run ${file}: ${error.message}`));
    });
    child.on("exit", (code, signal) => {
      release();
      if (signal) process.kill(process.pid, signal);
      else resolve(code ?? 1);
    });
  });
}
