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

// The main process, bundled into one file (dist/main.cjs) with everything it
// imports but Electron, so the packaged app carries no node_modules.
//
//   bun scripts/build.mjs [--update-feed=public|<static feed URL>]
//
// --update-feed decides which feed the build's updater asks (src/update.ts):
// `public` for the release (Electron's update service over this repository's
// GitHub releases), a static feed's base URL for a staged-update test, and
// nothing otherwise: a build without it never updates itself.

import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Bundles src/main.ts into dist/main.cjs. Returns the absolute paths of the
 * modules the bundle inlined (scripts/third-party.mjs lists the npm packages
 * among them).
 */
export async function buildMain(feed = "") {
  rmSync(join(ROOT, "dist"), { recursive: true, force: true });
  const result = await Bun.build({
    entrypoints: [join(ROOT, "src/main.ts")],
    outdir: join(ROOT, "dist"),
    naming: "main.cjs",
    target: "node",
    format: "cjs",
    external: ["electron"],
    define: { __PAGED_UPDATE_FEED__: JSON.stringify(feed) },
    metafile: true,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error("the main process did not bundle");
  }
  const metafile =
    typeof result.metafile === "string"
      ? JSON.parse(result.metafile)
      : result.metafile;
  // The metafile's paths are relative to the working directory.
  return Object.keys(metafile?.inputs ?? {}).map((input) =>
    resolve(process.cwd(), input),
  );
}

if (import.meta.main) {
  const feed =
    process.argv
      .find((a) => a.startsWith("--update-feed="))
      ?.slice("--update-feed=".length) ?? "";
  try {
    await buildMain(feed);
  } catch (error) {
    console.error(`build: ${error.message}`);
    process.exit(1);
  }
  console.log(`dist/main.cjs (update feed: ${feed || "none"})`);
}
