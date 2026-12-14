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

// A development run: the main process built, Electron started on this
// checkout with an editor build (default: the editor's own dist/, from
// `bun run --filter paged-canvas build`). Its profile is "Paged Development",
// never an installed app's. Other arguments pass through (`--smoke=<file>`).
//
//   bun run start [--editor=<dist>] [--smoke=<report.json>]

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const args = process.argv.slice(2);
const given = args
  .find((a) => a.startsWith("--editor="))
  ?.slice("--editor=".length);
const editor = resolve(given ?? join(ROOT, "../editor/apps/canvas/dist"));
if (
  !existsSync(join(editor, "index.html")) ||
  !existsSync(join(editor, "_headers"))
) {
  console.error(
    `no editor build at ${editor}: run \`bun run --filter paged-canvas build\` or pass --editor=<dist>`,
  );
  process.exit(2);
}

const built = spawnSync("bun", [join(ROOT, "scripts/build.mjs")], {
  stdio: "inherit",
});
if (built.status !== 0) process.exit(built.status ?? 1);

// The electron package answers the path of its binary, downloading it the
// first time (Electron 45 installs no binary at `bun install`).
const electron = require("electron");
const child = spawn(
  electron,
  [
    ROOT,
    `--editor=${editor}`,
    ...args.filter((a) => !a.startsWith("--editor=")),
  ],
  {
    stdio: "inherit",
  },
);
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
