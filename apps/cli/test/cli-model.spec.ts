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
// paged's object model under the Node CLI (extensions ADR 1112): a plug-in
// loaded with --plugins reaches it as `host.model`, a `run` module as
// `paged.model`, and both are the model a `paged.*` script holds — the same
// reads, and writes that save.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { openSession } from "../src/session";
import { cli, FIXTURES, tempDir, writeFixture } from "./helpers";
import { LABEL_FRAMES } from "./fixtures/model-plugin";

const MODEL_PLUGIN = `--plugins=${join(FIXTURES, "model-plugin.ts")}`;
const NP = "--no-plugins";

let tmp: ReturnType<typeof tempDir>;
let fx: Awaited<ReturnType<typeof writeFixture>>;
beforeAll(async () => {
  tmp = tempDir();
  fx = await writeFixture(tmp.dir);
});
afterAll(() => tmp.done());

describe("paged's object model under paged-node", () => {
  it("a plug-in's typed command works through host.model, and the write saves", async () => {
    const out = join(tmp.dir, "labelled.paged");
    const r = await cli([
      "invoke",
      fx.paged,
      LABEL_FRAMES,
      '{"label":"seen"}',
      "-o",
      out,
      MODEL_PLUGIN,
    ]);
    expect(r.code).toBe(0);
    const result = r.json.result as {
      frames: string[];
      labels: string[];
      bounds: number[][];
    };
    expect(result.frames.length).toBe(2);
    expect(result.labels).toEqual(["seen", "seen"]);
    // The saved document holds what the model wrote.
    for (const frame of result.frames) {
      const got = await cli(["get", out, frame, "label", NP]);
      expect(got.json.value).toBe("seen");
    }
    // Read through a paged.* script of the same session, the same frames in
    // the same units.
    const s = await openSession(out, { cwd: tmp.dir });
    try {
      const run = await s.h.runScript(
        `paged.units = "mm"; const p = paged.activeDocument().pages[0];
         console.log("R " + JSON.stringify([p.frames.toArray().map((f) => f.address), p.frames.everyItem().frameBounds]))`,
      );
      expect(run.error).toBeNull();
      const line = run.output.find((l) => l.includes("R "))!;
      expect(JSON.parse(line.slice(line.indexOf("R ") + 2))).toEqual([
        result.frames,
        result.bounds,
      ]);
    } finally {
      s.h.dispose();
    }
  });

  it("a run module reaches it as paged.model; its writes save", async () => {
    const script = join(tmp.dir, "model.mjs");
    writeFileSync(
      script,
      `export default async function (paged) {
        const doc = await paged.model.activeDocument();
        const page = await doc.pages.item(0);
        const frame = await page.insertFrame([10, 10, 50, 50]);
        await frame.set("label", "from run");
        return { kind: frame.kind, address: frame.address, frames: await doc.frames.length, label: await frame.get("label") };
      }`,
    );
    const out = join(tmp.dir, "ran-model.paged");
    const r = await cli(["run", fx.paged, script, "-o", out, NP]);
    expect(r.code).toBe(0);
    expect(r.json.result).toMatchObject({
      kind: "frame",
      frames: 3,
      label: "from run",
    });
    expect(r.json.writes).toBe(2);
    const got = await cli(["get", out, r.json.result.address, "label", NP]);
    expect(got.json.value).toBe("from run");
  });
});
