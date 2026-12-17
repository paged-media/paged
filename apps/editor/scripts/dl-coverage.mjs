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

/**
 * THE DIRECT LAYOUT COVERAGE REPORT (editor ADR 1249): which ids of the
 * brief a test in the repository claims, in which layers, by phase and
 * track. The ids are in direct-layout-inventory.json.
 *
 * WHAT COUNTS AS A CLAIM. A test claims an id in its TITLE, statically read
 * (surface/title-claims.mjs, the reader the UXI report uses too):
 *
 *   TS / JS   test("DL-07.01 — Stroke reopens its tab …")   the title starts with the id
 *             it("… @dl:DL-R01 @dl:DL-S-stale")            tags anywhere in the title
 *             describe("DL-RC2 — …", …)                     a describe claims for its tests
 *   Rust      fn dl_r05_a_late_result_cannot_clear()       dl_NN_NN_, dl_rNN_, dl_rcN_
 *             /// DL-R05 — …   (or /// … @dl:DL-R05)       a doc line above the fn
 *
 * The ids: DL-<nn.nn> (a study), DL-R01…R10, DL-RC1…RC5, DL-S-<state>,
 * DL-C-<source id>. A skipped or quarantined test claims nothing, and
 * neither does a test under a visual folder or in a `.visual.` or
 * `.screenshot.` file: the brief says that image capture and layout
 * measurements never count as a pass (§32, "Test record").
 *
 * THE RATCHET RUNS BOTH WAYS, through the inventory's `status`. An entry a
 * counting test claims must be `done` (--update writes it); a `done` entry
 * that loses its last claim fails until a test claims it again or its status
 * is set back by hand, in the commit that explains why. A claimed id the
 * inventory does not know is an error, not a quiet zero.
 *
 * GATES. `--gate` fails when an entry of a phase listed in the inventory's
 * enforcedPhases is neither done nor notApplicable.
 *
 *   bun scripts/dl-coverage.mjs                  the ratchet and the report
 *   bun scripts/dl-coverage.mjs --gate           also the enforced phases
 *   bun scripts/dl-coverage.mjs --summary        the report to $GITHUB_STEP_SUMMARY
 *   bun scripts/dl-coverage.mjs --json [path]    the report as JSON (default docs/reference/dl-coverage.json)
 *   bun scripts/dl-coverage.mjs --update         set status done on the entries claimed now
 *   bun scripts/dl-coverage.mjs --quiet          no markdown on stdout
 */

import { appendFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  FLOORS,
  INVENTORY,
  KINDS,
  PHASES,
  ROOT,
  TRACKS,
} from "./direct-layout-inventory.mjs";
import { formatFiles, readJson } from "./interaction-inventory.mjs";
import {
  CLAIM_LAYERS,
  quarantinedTests,
  readRepositoryTitleClaims,
  readTitleClaims,
} from "./surface/title-claims.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPORT_JSON = join(HERE, "../docs/reference/dl-coverage.json");

/** One id of the brief. */
export const DL_ID =
  /^DL-(?:\d{2}\.\d{2}|R\d{2}|RC\d|S-[a-z0-9]+(?:-[a-z0-9]+)*|C-[A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*)$/;
const LEAD =
  /^\s*(DL-(?:\d{2}\.\d{2}|R\d{2}|RC\d|S-[a-z0-9]+(?:-[a-z0-9]+)*|C-[A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*))(?![0-9A-Za-z_.-])/;

/** A file whose tests compare images: a claim there never counts. */
export const IMAGE_ONLY = /(^|\/)visual\/|\.(visual|screenshot)\.[^/]+$/;

/** The ids a title claims, and the malformed claims in it. */
export function claimsInTitle(title) {
  const ids = [];
  const bad = [];
  const lead = LEAD.exec(title);
  if (lead) ids.push(lead[1]);
  else if (/^\s*DL-/.test(title))
    bad.push(
      `a title that starts "${title.trim().slice(0, 14)}" is not a DL id (DL-nn.nn, DL-Rnn, DL-RCn, DL-S-…, DL-C-…)`,
    );
  for (const m of title.matchAll(/@dl:(\S*)/g)) {
    const id = m[1].replace(/[),.;:]+$/, "");
    if (DL_ID.test(id)) ids.push(id);
    else bad.push(`"@dl:${m[1]}" is not @dl:<a DL id>`);
  }
  return { ids: [...new Set(ids)], bad };
}

/** The Direct Layout claim dialect (surface/title-claims.mjs). */
export const DL_DIALECT = {
  grep: "DL-([0-9]{2}\\.[0-9]{2}|R[0-9]|RC[0-9]|S-|C-)|@dl:|fn dl_(r|rc)?[0-9]",
  quick: /DL-(\d{2}\.\d{2}|R\d|RC\d|S-|C-)|@dl:|fn dl_(r|rc)?\d/,
  inTitle: claimsInTitle,
  rustFn(name) {
    let m = /^dl_(\d{2})_(\d{2})(?=_|$)/.exec(name);
    if (m) return { ids: [`DL-${m[1]}.${m[2]}`], bad: [] };
    m = /^dl_rc(\d)(?=_|$)/.exec(name);
    if (m) return { ids: [`DL-RC${m[1]}`], bad: [] };
    m = /^dl_r(\d{2})(?=_|$)/.exec(name);
    if (m) return { ids: [`DL-R${m[1]}`], bad: [] };
    if (/^dl_(\d|r\d|rc\d)/.test(name))
      return {
        ids: [],
        bad: [
          `fn ${name} looks like a DL claim but is not dl_NN_NN_…, dl_rNN_… or dl_rcN_…`,
        ],
      };
    return { ids: [], bad: [] };
  },
};

export const readClaims = (root, files, { candidates = null } = {}) =>
  readTitleClaims(root, files, { dialect: DL_DIALECT, candidates });
export const readRepositoryClaims = (root = ROOT) =>
  readRepositoryTitleClaims(root, DL_DIALECT);

// ── the computation ──────────────────────────────────────────────────

/**
 * Grade every entry against the claims. Pure: the caller reads the files.
 */
export function computeCoverage({
  inventory,
  claims,
  readErrors = [],
  quarantine = [],
}) {
  const errors = [...readErrors];
  const entries = new Map(inventory.entries.map((e) => [e.id, e]));

  for (const c of claims) {
    if (
      !c.quarantined &&
      quarantine.some((q) => c.file.endsWith(q.file) && q.title === c.title)
    )
      c.quarantined = true;
    c.imageOnly = IMAGE_ONLY.test(c.file);
    c.counts = !c.quarantined && !c.notRun && !c.imageOnly;
    for (const id of c.ids)
      if (!entries.has(id))
        errors.push(
          `${c.file}:${c.line}: ${id} is not an id of the Direct Layout inventory (a typo, or the brief dropped it)`,
        );
  }
  const counted = claims.filter((c) => c.counts);

  const graded = inventory.entries.map((e) => {
    const by = counted.filter((c) => c.ids.includes(e.id));
    const layers = new Set(by.flatMap((c) => [...c.layers]));
    const claimed = by.length > 0;
    return {
      id: e.id,
      kind: e.kind,
      name: e.name,
      track: e.track,
      phase: e.phase,
      status: e.status,
      notApplicable: e.notApplicable ?? null,
      claims: by.map((c) => `${c.file}:${c.line}`),
      claimedLayers: CLAIM_LAYERS.filter((l) => layers.has(l)),
      claimed,
      resolved: claimed || Boolean(e.notApplicable),
    };
  });

  const promote = graded.filter((g) => g.claimed && g.status !== "done");
  const lost = graded.filter((g) => !g.claimed && g.status === "done");
  const both = graded.filter((g) => g.claimed && g.notApplicable);

  const enforced = new Set(inventory.enforcedPhases ?? []);
  const gateFailures = graded.filter(
    (g) => enforced.has(g.phase) && !g.resolved,
  );

  const floors = [];
  for (const kind of KINDS) {
    const n = inventory.entries.filter((e) => e.kind === kind).length;
    if (n < FLOORS[kind])
      floors.push(
        `the inventory lists ${n} ${kind} entries, under the floor of ${FLOORS[kind]}`,
      );
  }

  return {
    entries: graded,
    claims,
    errors,
    promote,
    lost,
    both,
    gateFailures,
    floors,
  };
}

// ── the report ───────────────────────────────────────────────────────

const tally = (rows) => ({
  entries: rows.length,
  claimed: rows.filter((g) => g.claimed).length,
  notApplicable: rows.filter((g) => !g.claimed && g.notApplicable).length,
  open: rows.filter((g) => !g.resolved).length,
});

export function buildReport(r, inventory) {
  return {
    schema: 1,
    totals: {
      ...tally(r.entries),
      claims: r.claims.length,
      claimsCounted: r.claims.filter((c) => c.counts).length,
    },
    enforcedPhases: inventory.enforcedPhases ?? [],
    kinds: KINDS.map((k) => ({
      id: k,
      ...tally(r.entries.filter((g) => g.kind === k)),
    })),
    phases: PHASES.map((p) => ({
      ...p,
      ...tally(r.entries.filter((g) => g.phase === p.id)),
    })),
    tracks: TRACKS.map((t) => ({
      ...t,
      ...tally(r.entries.filter((g) => g.track === t.id)),
    })),
    entries: r.entries.map((g) => ({
      id: g.id,
      kind: g.kind,
      track: g.track,
      phase: g.phase,
      status: g.claimed ? "done" : g.status,
      claimedLayers: g.claimedLayers,
      claims: g.claims,
      notApplicable: g.notApplicable ?? undefined,
    })),
    notCounted: r.claims
      .filter((c) => !c.counts)
      .map((c) => ({
        at: `${c.file}:${c.line}`,
        ids: c.ids,
        why: c.quarantined
          ? "quarantined"
          : c.imageOnly
            ? "image comparison"
            : "skipped",
      })),
  };
}

export function markdownReport(report) {
  const t = report.totals;
  const lines = [];
  const table = (title, rows) => {
    lines.push("");
    lines.push(`| ${title} | entries | claimed | not applicable | open |`);
    lines.push("| --- | ---: | ---: | ---: | ---: |");
    for (const x of rows)
      lines.push(
        `| ${x.title ? `${x.id} — ${x.title}` : x.id} | ${x.entries} | ${x.claimed} | ${x.notApplicable} | ${x.open} |`,
      );
  };
  lines.push("## Direct Layout coverage");
  lines.push("");
  lines.push(
    `**${t.claimed} of ${t.entries}** ids of the brief are claimed by a test; ` +
      `${t.notApplicable} not applicable, ${t.open} open. ` +
      `Enforced phases: ${report.enforcedPhases.join(", ") || "none"}.`,
  );
  table("kind", report.kinds);
  table("phase", report.phases);
  table("track", report.tracks);
  const claimed = report.entries.filter((x) => x.claims.length);
  if (claimed.length) {
    lines.push("");
    lines.push("| id | layers | claims |");
    lines.push("| --- | --- | --- |");
    for (const x of claimed)
      lines.push(
        `| ${x.id} | ${x.claimedLayers.join(", ")} | ${x.claims.slice(0, 3).join("<br>")}${x.claims.length > 3 ? ` (+${x.claims.length - 3})` : ""} |`,
      );
  }
  if (report.notCounted.length) {
    lines.push("");
    lines.push(
      "Claims that do not count (quarantined, skipped or an image comparison):",
    );
    for (const c of report.notCounted.slice(0, 50))
      lines.push(`- ${c.at}: ${c.ids.join(", ")} (${c.why})`);
  }
  return `${lines.join("\n")}\n`;
}

// ── run ──────────────────────────────────────────────────────────────

function main(argv) {
  const inventory = readJson(INVENTORY);
  const read = readRepositoryClaims(ROOT);
  const r = computeCoverage({
    inventory,
    claims: read.claims,
    readErrors: read.errors,
    quarantine: quarantinedTests(),
  });

  if (argv.includes("--update")) {
    const ids = new Set(r.promote.map((g) => g.id));
    for (const e of inventory.entries) if (ids.has(e.id)) e.status = "done";
    writeFileSync(INVENTORY, `${JSON.stringify(inventory, null, 2)}\n`);
    formatFiles([INVENTORY]);
    console.log(`dl-coverage --update: ${ids.size} entr(ies) set done.`);
    return 0;
  }

  const report = buildReport(r, inventory);
  const md = markdownReport(report);
  const at = argv.indexOf("--json");
  if (at >= 0) {
    const next = argv[at + 1];
    const path = next && !next.startsWith("--") ? next : REPORT_JSON;
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY && argv.includes("--summary"))
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  if (!argv.includes("--quiet")) console.log(md);

  let failed = false;
  const fail = (title, rows) => {
    if (!rows.length) return;
    failed = true;
    console.error(`\n✗ ${title}`);
    for (const row of rows.slice(0, 200)) console.error(`    ${row}`);
    if (rows.length > 200) console.error(`    … and ${rows.length - 200} more`);
  };
  fail(
    "the floors (an inventory that lost its entries would pass everything)",
    r.floors,
  );
  fail("claims the report cannot read, or that name no DL id", r.errors);
  fail(
    "ids a test claims now that the inventory does not mark done: bun scripts/dl-coverage.mjs --update",
    r.promote.map((g) => `${g.id}  (${g.claims.slice(0, 2).join(", ")})`),
  );
  fail(
    "ids marked done that no test claims any more (a claim was lost): claim it again, or set its status back in the commit that says why",
    r.lost.map((g) => `${g.id}  ${g.name.slice(0, 80)}`),
  );
  fail(
    "ids both claimed and marked notApplicable: drop notApplicable",
    r.both.map((g) => g.id),
  );
  if (argv.includes("--gate"))
    fail(
      "ids of an enforced phase that are neither claimed nor not applicable",
      r.gateFailures.map((g) => `${g.phase}: ${g.id}  ${g.name.slice(0, 70)}`),
    );
  if (failed) return 1;
  console.log(
    `dl coverage OK: ${report.totals.claimed}/${report.totals.entries} ids claimed, ` +
      `${report.totals.notApplicable} not applicable; enforced phases: ${report.enforcedPhases.join(", ") || "none"}.`,
  );
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
