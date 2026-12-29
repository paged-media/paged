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

// @feat: plugin-platform.object-model.node-cli
//
// The SHIPPED bin (dist/bin.js, plain Node, no TypeScript): stdout carries
// only the verb's JSON (engine logs go to stderr), and the exit code is the
// process's. Skips when dist is absent (CI builds before the suite).

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { itNative, NOTES, tempDir, writeFixture } from "./helpers";

const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));

describe.skipIf(!existsSync(BIN))("dist/bin.js", () => {
  let tmp: ReturnType<typeof tempDir>;
  let fx: Awaited<ReturnType<typeof writeFixture>>;
  beforeAll(async () => {
    tmp = tempDir();
    fx = await writeFixture(tmp.dir);
  });
  afterAll(() => tmp.done());

  it("prints clean JSON on stdout and exits 0", () => {
    const out = execFileSync(
      process.execPath,
      [BIN, "get", fx.paged, "swatch:Black", "value", NOTES],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    expect(JSON.parse(out)).toEqual({
      address: "swatch:Black",
      path: "value",
      value: [0, 0, 0, 100],
    });
  });

  it("exits 1 on a refused write and 2 on a usage error", () => {
    const refused = spawnSync(
      process.execPath,
      [BIN, "set", fx.paged, "swatch:Black", "space", "X", NOTES],
      { encoding: "utf8" },
    );
    expect(refused.status).toBe(1);
    expect(JSON.parse(refused.stdout).error.exit).toBe(1);
    expect(
      spawnSync(process.execPath, [BIN, "nope"], { encoding: "utf8" }).status,
    ).toBe(2);
  });

  it("introduces itself as paged-node, the name package.json installs it under", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    expect(Object.keys(pkg.bin)).toEqual(["paged-node"]);
    expect(
      join(
        fileURLToPath(new URL("..", import.meta.url)),
        pkg.bin["paged-node"],
      ),
    ).toBe(BIN);
    const help = spawnSync(process.execPath, [BIN, "--help"], {
      encoding: "utf8",
    });
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/^paged-node \S+ — the paged Node CLI/);
    expect(help.stdout).toContain("usage: paged-node <verb> [args] [options]");
    const refused = spawnSync(
      process.execPath,
      [BIN, "set", fx.paged, "swatch:Black", "space", "X", "--text", NOTES],
      { encoding: "utf8" },
    );
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/^paged-node: swatch:Black space/m);
  });

  itNative(
    "exports a PDF: the native program's, with a plug-in and without",
    () => {
      for (const extra of [[], [NOTES]]) {
        const out = join(tmp.dir, `bin-${extra.length}.pdf`);
        const r = spawnSync(
          process.execPath,
          [BIN, "export", fx.paged, "-o", out, ...extra],
          { encoding: "utf8" },
        );
        expect(r.status, r.stderr).toBe(0);
        expect(r.stdout).toContain(`${out} — pdf`);
        expect(existsSync(out)).toBe(true);
      }
    },
  );
});
