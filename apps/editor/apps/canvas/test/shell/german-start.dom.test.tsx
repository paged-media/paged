/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The page starts in German with no English first (the German catalogues
// are not in the editor's first load: each package registers a loader and
// `loadLocale` awaits them all before the editor mounts). Run in a process
// of its own (german-start.child.tsx), because this lane's preload registers
// the German at once for the tests that read it synchronously; there the
// catalogues load on demand, as in the editor.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";

interface Start {
  locale: string;
  problem: string | null;
  mountedInTurn: boolean;
  loaded: string[];
  probes: { file: string; key: string; german: string }[];
  renders: string[][];
  painted: string[];
}

const CANVAS = join(import.meta.dir, "../..");

/** Starts the page in `locale` in a fresh process and reads what it saw. */
async function start(locale: string): Promise<Start> {
  const child = Bun.spawn(
    [
      process.execPath,
      "--preload",
      "./test/happydom.ts",
      "test/shell/german-start.child.tsx",
      locale,
    ],
    { cwd: CANVAS, stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`the start exited ${code}: ${err}`);
  return JSON.parse(out.trim().split("\n").at(-1)!) as Start;
}

describe("the page starts in its language", () => {
  test("German: every catalogue of the first load is in before the first render, and nothing shows in English first", async () => {
    const run = await start("de-AT");
    expect(run.problem).toBeNull();
    expect(run.probes.map((p) => p.file)).toHaveLength(5);
    const german = run.probes.map((p) => p.german);
    // The first render, and every render and paint after it, is German.
    expect(run.renders.length).toBeGreaterThan(0);
    for (const words of run.renders) expect(words).toEqual(german);
    expect(run.painted.length).toBeGreaterThan(0);
    for (const text of run.painted) expect(text).toBe(german.join(""));
    // It waited for the catalogues: the mount came after they loaded.
    expect(run.mountedInTurn).toBe(false);
    expect(run.loaded).toEqual(["de"]);
  }, 60_000);

  test("English: the editor mounts at once and loads no German", async () => {
    const run = await start("en-US");
    expect(run.problem).toBeNull();
    expect(run.mountedInTurn).toBe(true);
    expect(run.loaded).toEqual([]);
    for (const words of run.renders)
      for (const p of run.probes) expect(words).not.toContain(p.german);
  }, 60_000);
});
