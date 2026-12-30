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

// The npm build of this CLI: the `paged-node` bin of @paged-media/paged (PM-0008,
// amendment 3; PM-0021), bundled by scripts/bundle.mjs into one file that imports only
// node: builtins. Here it is built into a temporary directory and run with
// plain Node against the workspace engine: the command names itself `paged-node`,
// prints clean JSON, and its exit codes are the CLI's.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { VERBS } from "../src/verbs";
import { itNative, tempDir, writeFixture } from "./helpers";

const PKG = fileURLToPath(new URL("..", import.meta.url));
const REPO = join(PKG, "..", "..");

// The package's `paged` is the engine's native CLI (PM-0021); its launcher
// (packages/paged/bin/paged.js) names `paged-node` when a usage error comes
// from a verb only this CLI has. That list is this verb table minus the
// native command tree (engine/core/crates/paged-cli/cli.json).
describe("the launcher of the native paged points at paged-node", () => {
  it("for every verb paged-node has and the native paged does not", () => {
    const native = new Set(
      (
        JSON.parse(
          readFileSync(
            join(REPO, "engine/core/crates/paged-cli/cli.json"),
            "utf8",
          ),
        ) as { commands: { name: string }[] }
      ).commands.map((c) => c.name),
    );
    const expected = VERBS.map((v) => v.name)
      .filter((v) => !native.has(v))
      .sort();
    const launcher = readFileSync(
      join(REPO, "packages/paged/bin/paged.js"),
      "utf8",
    );
    const list = /const NODE_ONLY = \[([^\]]*)\]/.exec(launcher)?.[1] ?? "";
    const named = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(named).toEqual(expected);
  });
});

const NODE = process.env["PAGED_TEST_NODE"] ?? "node";

const LATE = `--plugins=${join(PKG, "test/fixtures/late-plugin.mjs")}`;

describe("the npm bundle (dist/paged-node.js of @paged-media/paged)", () => {
  let tmp: ReturnType<typeof tempDir>;
  let fx: Awaited<ReturnType<typeof writeFixture>>;
  let bin = "";
  const run = (args: string[]) =>
    spawnSync(NODE, [bin, ...args, "--engine-from", PKG], {
      encoding: "utf8",
    });
  beforeAll(async () => {
    tmp = tempDir();
    execFileSync(
      process.execPath,
      [
        join(PKG, "scripts/bundle.mjs"),
        join(tmp.dir, "dist"),
        "--bin",
        "paged-node",
      ],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
    bin = join(tmp.dir, "dist", "paged-node.js");
    fx = await writeFixture(tmp.dir);
  }, 120_000);
  afterAll(() => tmp.done());

  it("is one file that imports only node: builtins, with the notices of what it inlines", () => {
    expect(existsSync(bin)).toBe(true);
    const code = readFileSync(bin, "utf8");
    expect(code.startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(code).not.toMatch(/from\s*["']@paged-media\//);
    const notices = readFileSync(
      join(tmp.dir, "dist", "THIRD-PARTY-NOTICES.md"),
      "utf8",
    );
    expect(notices).toContain("## @anthropic-ai/sdk");
  });

  it("names itself paged-node in its help, usage and error lines", () => {
    const help = spawnSync(NODE, [bin, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/^paged-node \S+ — the paged Node CLI/);
    expect(help.stdout).toContain("usage: paged-node <verb> [args] [options]");
    const usage = spawnSync(NODE, [bin, "run", "--text"], {
      encoding: "utf8",
    });
    expect(usage.status).toBe(2);
    expect(usage.stderr).toMatch(/^paged-node: usage: paged-node run /m);
  });

  it("does not end before the verb finishes (an await no handle holds)", () => {
    const r = run(["get", fx.paged, "swatch:Black", "value", LATE]);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout).value).toEqual([0, 0, 0, 100]);
  });

  it("reads through the engine and exits 0", () => {
    const r = run(["schema", fx.paged, "layer"]);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout).of).toBe("layer");
  });

  itNative(
    "runs the native paged for a shared verb, and over what a plug-in leaves",
    () => {
      const plain = join(tmp.dir, "plain.pdf");
      const native = spawnSync(NODE, [bin, "export", fx.paged, "-o", plain], {
        encoding: "utf8",
      });
      expect(native.status, native.stderr).toBe(0);
      const hosted = join(tmp.dir, "hosted.pdf");
      const r = run(["export", fx.paged, "-o", hosted, LATE]);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(readFileSync(hosted).equals(readFileSync(plain))).toBe(true);
      // The fixture's "Hello" is set, so the PDF embeds the face it is set in.
      const pdf = readFileSync(plain, "latin1");
      expect(pdf).toMatch(/\/FontFile2|\/FontFile3/);
      expect(pdf).toContain("<0048>"); // "H" in the ToUnicode map
    },
  );

  it("lays text out in the bundled Inter, and says so when told not to", () => {
    const r = run(["schema", fx.paged, "layer", "--no-default-font"]);
    expect(r.status, r.stdout).toBe(0);
    expect(r.stderr).toContain("--no-default-font");
    expect(run(["schema", fx.paged, "layer"]).stderr).not.toContain("font");
  });
});
