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

// The Direct Layout inventory guard's and coverage report's own tests: the
// brief is read in full (a parser that reads less passes everything), the
// inventory is held to it, every form of claim is read, and the ratchet runs
// both ways.

import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  FLOORS,
  INVENTORY,
  ROOT,
  checkInventory,
  defaultPlacement,
  parseBrief,
  parseCsv,
  planTracks,
  readBrief,
  stateSlug,
  syncInventory,
} from "./direct-layout-inventory.mjs";
import { claimsInTitle, computeCoverage, readClaims } from "./dl-coverage.mjs";
import { readJson } from "./interaction-inventory.mjs";

const brief = readBrief(ROOT);
const inventory = readJson(INVENTORY);

describe("the brief", () => {
  it("yields every id the brief defines, at or above the floors", () => {
    expect(brief.problems).toEqual([]);
    const count = (k) => brief.entries.filter((e) => e.kind === k).length;
    for (const [kind, floor] of Object.entries(FLOORS))
      expect(count(kind)).toBeGreaterThanOrEqual(floor);
    const ids = new Set(brief.entries.map((e) => e.id));
    for (const id of [
      "DL-07.01",
      "DL-09.77",
      "DL-31.04",
      "DL-R01",
      "DL-R10",
      "DL-RC1",
      "DL-RC5",
      "DL-S-ready",
      "DL-S-removed-target",
      "DL-C-paged.theme",
      "DL-C-view.textThreads",
      "DL-C-url.solo",
    ])
      expect(ids.has(id)).toBe(true);
    expect(brief.revision).toMatch(/^[0-9a-f]{40}$/);
  });

  it("reports a brief that lost its tables instead of yielding less", () => {
    const thin = parseBrief({
      readme: "# nothing here\n",
      catalogue: { revision: "x", studies: [] },
      csv: "Study,Name\n",
    });
    expect(thin.entries).toEqual([]);
    expect(thin.problems.some((p) => p.includes("under the floor"))).toBe(true);
  });

  it("holds the test sheet and the README headings to the catalogue", () => {
    const one = {
      num: "07.01",
      name: "All panels",
      group: "Shell",
      srcpath: "a.ts",
    };
    const r = parseBrief({
      readme: "### 07.01 · All panels\n",
      catalogue: { revision: "x", studies: [one] },
      csv: "\uFEFFStudy,Name\n07.01,All the panels\n",
    });
    expect(r.problems).toContain(
      'acceptance-tests.csv: study 07.01 is "All the panels", the catalogue says "All panels"',
    );
    const noHeading = parseBrief({
      readme: "",
      catalogue: { revision: "x", studies: [one] },
      csv: "Study,Name\n07.01,All panels\n",
    });
    expect(noHeading.problems).toContain(
      'README.md: no heading "### 07.01 · All panels"',
    );
  });

  it("reads quoted CSV fields, doubled quotes and line breaks in a field", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nthere"\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"\nthere'],
    ]);
  });

  it("names a state by its words", () => {
    expect(stateSlug("Pressed or dragging")).toBe("pressed-or-dragging");
    expect(stateSlug("Offline or failed")).toBe("offline-or-failed");
  });
});

describe("the inventory", () => {
  it("is in sync with the brief and the plan", () => {
    expect(
      checkInventory(inventory, { brief, plan: planTracks(ROOT) }),
    ).toEqual([]);
  });

  it("fails on a hand-edited brief field, a bad track, phase or status", () => {
    const copy = structuredClone(inventory);
    copy.entries[0].name = "Every panel";
    copy.entries[1].track = "XX";
    copy.entries[2].phase = "G";
    copy.entries[3].status = "finished";
    copy.entries[4].notApplicable = "too short";
    copy.entries[5].colour = "red";
    const errors = checkInventory(copy, { brief });
    expect(errors.some((e) => e.includes("name is"))).toBe(true);
    expect(errors.some((e) => e.includes('track "XX"'))).toBe(true);
    expect(errors.some((e) => e.includes('phase "G"'))).toBe(true);
    expect(errors.some((e) => e.includes('status "finished"'))).toBe(true);
    expect(errors.some((e) => e.includes("notApplicable must"))).toBe(true);
    expect(errors.some((e) => e.includes('unknown field "colour"'))).toBe(true);
  });

  it("fails on a missing or an extra entry", () => {
    const copy = structuredClone(inventory);
    const dropped = copy.entries.shift();
    copy.entries.push({ ...dropped, id: "DL-99.99" });
    const errors = checkInventory(copy, { brief });
    expect(errors).toContain(
      `${dropped.id}: missing from the inventory (run --sync)`,
    );
    expect(
      errors.some((e) => e.startsWith("DL-99.99: the brief does not define")),
    ).toBe(true);
  });

  it("keeps curated fields across a sync and places a new entry by the plan", () => {
    const copy = structuredClone(inventory);
    copy.entries[0].delta = "kept";
    copy.entries = copy.entries.filter((e) => e.id !== "DL-09.40");
    const synced = syncInventory(copy, brief);
    expect(synced.entries[0].delta).toBe("kept");
    const back = synced.entries.find((e) => e.id === "DL-09.40");
    expect([back.track, back.phase, back.status]).toEqual([
      "MC",
      "E",
      "missing",
    ]);
  });

  it("places entries where the plan's tracks take them", () => {
    const at = (id) => Object.values(defaultPlacement(id)).join("");
    expect(at("DL-07.01")).toBe("SHC");
    expect(at("DL-07.05")).toBe("CBC");
    expect(at("DL-09.71")).toBe("PNC");
    expect(at("DL-10.07")).toBe("MCE");
    expect(at("DL-11.37")).toBe("MNC");
    expect(at("DL-16.05")).toBe("PNC");
    expect(at("DL-16.01")).toBe("PND");
    expect(at("DL-R01")).toBe("PPA");
    expect(at("DL-R04")).toBe("FCB");
    expect(at("DL-RC3")).toBe("MND");
  });
});

const fixture = (files) => {
  const dir = mkdtempSync(join(tmpdir(), "dl-coverage-"));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return readClaims(dir, Object.keys(files));
};

describe("claims", () => {
  it("reads a leading id of every kind and the dl tags", () => {
    expect(claimsInTitle("DL-07.01 — Stroke reopens its tab")).toEqual({
      ids: ["DL-07.01"],
      bad: [],
    });
    expect(claimsInTitle("DL-R01 — B sees zero writes").ids).toEqual([
      "DL-R01",
    ]);
    expect(claimsInTitle("DL-RC2 — old paths reveal").ids).toEqual(["DL-RC2"]);
    expect(claimsInTitle("DL-S-removed-target — commits stop").ids).toEqual([
      "DL-S-removed-target",
    ]);
    expect(claimsInTitle("DL-C-paged.theme — kept").ids).toEqual([
      "DL-C-paged.theme",
    ]);
    expect(
      claimsInTitle("a late result @dl:DL-R05 @dl:DL-S-stale (@dl:DL-21.09)")
        .ids,
    ).toEqual(["DL-R05", "DL-S-stale", "DL-21.09"]);
    expect(claimsInTitle("regression for DL-07.01, not a claim").ids).toEqual(
      [],
    );
  });

  it("is an error, not a silent zero, for a claim it cannot read", () => {
    expect(claimsInTitle("DL-7.1 — short").bad).toHaveLength(1);
    expect(claimsInTitle("DL-07.011 — long").bad).toHaveLength(1);
    expect(claimsInTitle("x @dl:07.01").bad).toHaveLength(1);
  });

  it("reads TS titles and Rust names, and counts no skipped or image-only test", () => {
    const r = fixture({
      "apps/editor/apps/canvas/tests/e2e/dl.spec.ts": `
        test("DL-07.01 — reopens once", async () => {});
        test.describe("DL-RC2 — reveal", () => { test("inner", async () => {}); });
        test.skip("DL-07.02 — skipped", async () => {});
        test("DL-07.03 — quarantined", { tag: "@quarantine" }, async () => {});
      `,
      "apps/editor/apps/canvas/tests/visual/dl.spec.ts": `
        test("DL-07.04 — a screenshot is no pass", async () => {});
      `,
      "engine/core/crates/x/tests/dl.rs": `
        #[test]
        fn dl_r05_a_late_result_cannot_clear() {}
        /// DL-S-stale — the result says so
        #[test]
        fn stale_is_marked() {}
        #[test]
        #[ignore]
        fn dl_21_09_preflight() {}
        #[test]
        fn dl_rc1_snapshot() {}
      `,
    });
    expect(r.errors).toEqual([]);
    const r2 = computeCoverage({ inventory, claims: r.claims });
    const row = (id) => r2.entries.find((g) => g.id === id);
    expect(row("DL-07.01").claimed).toBe(true);
    expect(row("DL-RC2").claimed).toBe(true);
    expect(row("DL-R05").claimed).toBe(true);
    expect(row("DL-S-stale").claimed).toBe(true);
    expect(row("DL-RC1").claimed).toBe(true);
    for (const id of ["DL-07.02", "DL-07.03", "DL-07.04", "DL-21.09"])
      expect(row(id).claimed).toBe(false);
    expect(r2.claims.find((c) => c.ids.includes("DL-07.04")).imageOnly).toBe(
      true,
    );
  });
});

describe("the ratchet", () => {
  const claim = (ids, file = "a.test.ts") => ({
    file,
    line: 1,
    title: ids.join(" "),
    ids,
    layers: new Set(["unit"]),
    quarantined: false,
    notRun: false,
  });
  const small = () => ({
    enforcedPhases: [],
    entries: [
      {
        id: "DL-07.01",
        kind: "study",
        name: "a",
        track: "SH",
        phase: "C",
        status: "partial",
      },
      {
        id: "DL-07.02",
        kind: "study",
        name: "b",
        track: "SH",
        phase: "C",
        status: "done",
      },
      {
        id: "DL-R01",
        kind: "stop-release",
        name: "c",
        track: "PP",
        phase: "A",
        status: "missing",
      },
    ],
  });

  it("asks to mark a newly claimed id done, and fails on a lost claim", () => {
    const r = computeCoverage({
      inventory: small(),
      claims: [claim(["DL-07.01"])],
    });
    expect(r.promote.map((g) => g.id)).toEqual(["DL-07.01"]);
    expect(r.lost.map((g) => g.id)).toEqual(["DL-07.02"]);
  });

  it("is an error to claim an id the inventory does not know", () => {
    const r = computeCoverage({
      inventory: small(),
      claims: [claim(["DL-99.01"])],
    });
    expect(r.errors).toHaveLength(1);
  });

  it("gates an enforced phase on claimed or not applicable entries", () => {
    const inv = small();
    inv.enforcedPhases = ["A"];
    expect(
      computeCoverage({ inventory: inv, claims: [] }).gateFailures.map(
        (g) => g.id,
      ),
    ).toEqual(["DL-R01"]);
    inv.entries[2].notApplicable = "x".repeat(40);
    expect(
      computeCoverage({ inventory: inv, claims: [] }).gateFailures,
    ).toEqual([]);
  });
});
