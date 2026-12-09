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

// The recorder's own parts (engine ADR 1326), without InDesign: the case
// layout, the inputs digest the Rust replay also computes, the
// normalisation of the job's folder, and the committed recordings' shape.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PUBLIC_CASES,
  SCHEMA,
  argsOf,
  exportsOf,
  files,
  findCases,
  inputsHash,
  inventory,
  layout,
  loadCase,
  normalize,
  spellings,
} from "./conformance.mjs";

const cases = findCases(PUBLIC_CASES).map(loadCase);

describe("the committed cases", () => {
  test("are the fifteen of Phase 1, the eleven of Phase 2B, the two of Phase 3A, the ten of Phase 4, the five of Phase 5, the nine of Phase 3B, the one of Phase 6 and the twelve of the census queue", () => {
    expect(cases.length).toBe(65);
  });

  for (const kase of cases) {
    test(`${kase.name}: its recording is current and holds no machine path`, () => {
      const text = readFileSync(
        join(kase.dir, "recorded/indesign.json"),
        "utf8",
      );
      const rec = JSON.parse(text);
      expect(rec.schema).toBe(SCHEMA);
      expect(rec.case).toBe(kase.name);
      expect(rec.inputs).toBe(inputsHash(kase));
      expect(text).not.toMatch(/\/(Users|private|var\/folders|home)\//);
      for (const e of kase.config.export ?? []) {
        if (e.compare === "exists") continue;
        const name = e.path.split("/").pop();
        expect(files(join(kase.dir, "recorded"))).toContain(name);
      }
    });
  }
});

describe("a run's folder", () => {
  test("holds the case's files and mounts, and names what the run left", () => {
    const kase = cases.find((k) => k.name === "include");
    const work = mkdtempSync(join(tmpdir(), "paged-conformance-test-"));
    layout(kase, work);
    expect(files(work)).toEqual([
      "case.toml",
      "data/values.txt",
      "lib/eval.jsx",
      "lib/format.jsxinc",
      "lib/helpers.jsxinc",
      "script.jsx",
    ]);
    const before = inventory(work);
    writeFileSync(join(work, "out.txt"), "x");
    writeFileSync(join(work, "script.jsx"), "changed");
    expect(exportsOf(before, work).map((e) => e.path)).toEqual([
      "out.txt",
      "script.jsx",
    ]);
    const pdf = cases.find((k) => k.name === "export-pdf");
    const work2 = mkdtempSync(join(tmpdir(), "paged-conformance-test-"));
    layout(pdf, work2);
    expect(files(work2)).toContain("input/basic.idml");
  });

  test("is {work} in arguments and recordings", () => {
    const kase = cases.find((k) => k.name === "contents-write");
    expect(argsOf(kase, "/tmp/w")).toEqual([
      "work=/tmp/w",
      "headline=Quarterly Report 2026",
    ]);
    const names = spellings("/private/var/folders/x/T/work-1");
    expect(names).toEqual([
      "/private/var/folders/x/T/work-1",
      "/var/folders/x/T/work-1",
    ]);
    expect(
      normalize(
        {
          a: ["/var/folders/x/T/work-1/out.pdf", 3],
          b: "/private/var/folders/x/T/work-1",
        },
        names,
      ),
    ).toEqual({ a: ["{work}/out.pdf", 3], b: "{work}" });
  });
});
