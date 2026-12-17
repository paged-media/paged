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
 * THE DIRECT LAYOUT INVENTORY GUARD (editor ADR 1249; the brief is adopted
 * by ADR 1247). `direct-layout-inventory.json` lists every id the brief
 * (apps/editor/docs/design/direct-layout/) defines, one entry each:
 *
 *   study           DL-07.01 … DL-31.04, the 388 studies of catalogue.json
 *                   (also the acceptance test sheet)
 *   stop-release    DL-R01 … DL-R10, the stop-release tests of §06
 *   release-check   DL-RC1 … DL-RC5, the release checks of §33
 *   state           DL-S-<state>, the 26 states of the matrix in §32
 *   configuration   DL-C-<source id>, the 57 entries of §34
 *
 * The brief's fields (kind, name, chapter, group, source, registration id,
 * storage) are written by --sync from the brief, never by hand. The plan's
 * fields are curated here: `track` (a track of direct-layout-plan.md),
 * `phase` (A–F), `status` (what the code does today: missing, partial,
 * engine-gap, verify; `done` once a test claims it, set by dl-coverage.mjs
 * --update), and the notes `observed` (where the capability is today) and
 * `delta` (what changes). `notApplicable` (a reason) resolves an entry no
 * test can claim; the brief's test record allows it.
 *
 * FAIL-OPEN IS THE REAL RISK: a parser that stops matching would sync the
 * inventory down to nothing and pass. So each kind has a floor (FLOORS), and
 * the catalogue, the test sheet and the README must agree on the studies.
 *
 *   bun scripts/direct-layout-inventory.mjs           the guard (also --check)
 *   bun scripts/direct-layout-inventory.mjs --sync    rewrite the brief's fields, then check
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { formatFiles, readJson } from "./interaction-inventory.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, "../../..");
export const INVENTORY = join(HERE, "direct-layout-inventory.json");
export const BRIEF_DIR = "apps/editor/docs/design/direct-layout";
export const PLAN_PATH = "apps/editor/docs/direct-layout-plan.md";

/** Anti-fail-open floors: the brief as adopted on 2026-12-17. Lower one
 *  only on purpose, in the commit that shrinks what it counts. */
export const FLOORS = {
  study: 388,
  "stop-release": 10,
  "release-check": 5,
  state: 26,
  configuration: 57,
};
export const KINDS = Object.keys(FLOORS);

export const PHASES = [
  { id: "A", title: "Ground" },
  { id: "B", title: "Common controls" },
  { id: "C", title: "Reference scene" },
  { id: "D", title: "Live surfaces" },
  { id: "E", title: "Modules and hosts" },
  { id: "F", title: "Release candidate" },
];
export const PHASE_IDS = PHASES.map((p) => p.id);

/** The tracks of the plan (its `### XX · …` headings). */
export const TRACKS = [
  { id: "PP", title: "Protect the publication" },
  { id: "CL", title: "Cleanup" },
  { id: "VS", title: "Visual system" },
  { id: "FC", title: "Fields and shared controls" },
  { id: "SH", title: "Shell and workspace" },
  { id: "CB", title: "Control bar and tool rail" },
  { id: "MN", title: "Menus, commands and search" },
  { id: "ST", title: "Settings and stored choices" },
  { id: "DG", title: "Dialogs, files and recovery" },
  { id: "PN", title: "Panels and output" },
  { id: "MC", title: "Module contexts, tools and panels" },
  { id: "EM", title: "Embedded editors" },
  { id: "MD", title: "Multi-document" },
  { id: "EN", title: "Engine and protocol" },
  { id: "AP", title: "Accessibility, i18n, performance and release" },
];
export const TRACK_IDS = TRACKS.map((t) => t.id);

/** What the code does for an entry no test claims yet, and `done`. */
export const STATUSES = ["missing", "partial", "engine-gap", "verify", "done"];

/** The fields --sync owns; everything else is curated. */
const BRIEF_FIELDS = [
  "id",
  "kind",
  "name",
  "chapter",
  "group",
  "source",
  "reg",
  "storage",
];
const CURATED_FIELDS = [
  "track",
  "phase",
  "status",
  "observed",
  "delta",
  "notApplicable",
];
const MIN_REASON = 40;

// ── the brief ────────────────────────────────────────────────────────

/** A state's id from its name: "Pressed or dragging" → "pressed-or-dragging". */
export const stateSlug = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The rows of a markdown table that starts after `heading`. */
function tableRows(text, heading) {
  const at = text.indexOf(heading);
  if (at < 0) return [];
  const rows = [];
  let started = false;
  for (const line of text.slice(at + heading.length).split("\n")) {
    if (line.startsWith("|")) {
      started = true;
      rows.push(
        line
          .replace(/^\|/, "")
          .replace(/\|\s*$/, "")
          .split("|")
          .map((c) => c.trim()),
      );
    } else if (started) break;
    else if (/^#{1,3} /.test(line)) break;
  }
  // The header and the separator.
  return rows.slice(2);
}

/** The records of a CSV text (RFC 4180 quoting). */
export function parseCsv(input) {
  // The sheet starts with a byte-order mark.
  const text = input.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    if (row.some((f) => f !== "")) rows.push(row);
  }
  return rows;
}

/**
 * Every id the brief defines, with the brief's fields, and the problems
 * found reading it. Pure: the caller reads the files.
 */
export function parseBrief({ readme, catalogue, csv }) {
  const problems = [];
  const entries = [];

  for (const s of catalogue.studies ?? []) {
    const entry = {
      id: `DL-${s.num}`,
      kind: "study",
      name: s.name,
      chapter: s.num.slice(0, 2),
      group: s.group,
    };
    if (s.srcpath) entry.source = s.srcpath;
    if (s.reg) entry.reg = s.reg;
    entries.push(entry);
  }

  // The test sheet lists the same studies under the same names.
  const sheet = parseCsv(csv);
  const header = sheet.shift() ?? [];
  const col = (name) => header.indexOf(name);
  if (col("Study") < 0 || col("Name") < 0)
    problems.push("acceptance-tests.csv: no Study and Name columns");
  else {
    const names = new Map(sheet.map((r) => [r[col("Study")], r[col("Name")]]));
    const studies = entries.filter((e) => e.kind === "study");
    for (const e of studies) {
      const num = e.id.slice(3);
      if (!names.has(num))
        problems.push(`acceptance-tests.csv: no row for study ${num}`);
      else if (names.get(num) !== e.name)
        problems.push(
          `acceptance-tests.csv: study ${num} is "${names.get(num)}", the catalogue says "${e.name}"`,
        );
    }
    if (names.size !== studies.length)
      problems.push(
        `acceptance-tests.csv lists ${names.size} studies, the catalogue ${studies.length}`,
      );
  }

  // The README has a heading for every study.
  for (const e of entries) {
    const num = e.id.slice(3);
    if (!readme.includes(`### ${num} · ${e.name}`))
      problems.push(`README.md: no heading "### ${num} · ${e.name}"`);
  }

  // §06: the stop-release tests.
  for (const m of readme.matchAll(/^\| (R\d{2}) \| (.+?) \| (.+?) \|$/gm))
    entries.push({
      id: `DL-${m[1]}`,
      kind: "stop-release",
      name: m[2],
      chapter: "06",
    });

  // §33: the release checks, a numbered list under "### Release checks".
  const rc = readme.indexOf("### Release checks");
  if (rc >= 0) {
    const rest = readme.slice(rc).split("\n").slice(1);
    for (const line of rest) {
      if (/^#{1,3} /.test(line)) break;
      const m = /^(\d)\. (.+)$/.exec(line);
      if (m)
        entries.push({
          id: `DL-RC${m[1]}`,
          kind: "release-check",
          name: m[2],
          chapter: "33",
        });
    }
  }

  // §32: the interaction states.
  for (const [name] of tableRows(readme, "## 32 · Interaction state matrix"))
    if (name)
      entries.push({
        id: `DL-S-${stateSlug(name)}`,
        kind: "state",
        name,
        chapter: "32",
      });

  // §34: the configuration entries.
  for (const [cell, storage] of tableRows(
    readme,
    "## 34 · Configuration inventory",
  )) {
    const m = /`([^`]+)`/.exec(cell ?? "");
    if (!m) {
      problems.push(`§34: a row without a source id: ${cell}`);
      continue;
    }
    entries.push({
      id: `DL-C-${m[1]}`,
      kind: "configuration",
      name: m[1],
      chapter: "34",
      storage,
    });
  }

  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.id)) problems.push(`the brief defines ${e.id} twice`);
    seen.add(e.id);
  }
  for (const kind of KINDS) {
    const n = entries.filter((e) => e.kind === kind).length;
    if (n < FLOORS[kind])
      problems.push(
        `the brief yields ${n} ${kind} entries, under the floor of ${FLOORS[kind]} (did a heading or table change?)`,
      );
  }
  return { revision: catalogue.revision, entries, problems };
}

export const readBrief = (root = ROOT) => {
  const at = (f) => readFileSync(join(root, BRIEF_DIR, f), "utf8");
  return parseBrief({
    readme: at("README.md"),
    catalogue: JSON.parse(at("catalogue.json")),
    csv: at("acceptance-tests.csv"),
  });
};

// ── the plan ─────────────────────────────────────────────────────────

/** Where a NEW entry starts in the plan (§4 of direct-layout-plan.md);
 *  afterwards `track` and `phase` are curated. */
export function defaultPlacement(id) {
  const study = /^DL-(\d{2})\.(\d{2})$/.exec(id);
  if (study) {
    const ch = Number(study[1]);
    const n = Number(study[2]);
    const num = `${study[1]}.${study[2]}`;
    if (ch === 7) {
      if ([5, 6, 7].includes(n)) return { track: "CB", phase: "C" };
      if (n === 8) return { track: "MC", phase: "E" };
      if (n === 9) return { track: "MN", phase: "D" };
      if (n === 11) return { track: "PN", phase: "C" };
      return { track: "SH", phase: "C" };
    }
    if (ch === 8) return { track: "MN", phase: "D" };
    if (ch === 9) {
      if (n >= 37 && n <= 70) return { track: "MC", phase: "E" };
      if (n >= 71 && n <= 74) return { track: "PN", phase: "C" };
      if (n === 76) return { track: "EM", phase: "E" };
      return { track: "CB", phase: "C" };
    }
    if (ch === 10)
      return n <= 6 ? { track: "CB", phase: "C" } : { track: "MC", phase: "E" };
    if (ch === 11)
      return n === 37
        ? { track: "MN", phase: "C" }
        : { track: "FC", phase: "B" };
    if (ch === 12) return { track: "ST", phase: "D" };
    if (ch === 13)
      return n === 5
        ? { track: "MN", phase: "C" }
        : { track: "DG", phase: "D" };
    if (ch === 14) return { track: "EM", phase: "E" };
    if (ch >= 15 && ch <= 23)
      return ["16.05", "16.06", "21.06", "21.07", "21.09"].includes(num)
        ? { track: "PN", phase: "C" }
        : { track: "PN", phase: "D" };
    return { track: "MC", phase: "E" };
  }
  const r = /^DL-R(\d{2})$/.exec(id);
  if (r)
    return (
      {
        1: { track: "PP", phase: "A" },
        2: { track: "PP", phase: "A" },
        3: { track: "PP", phase: "A" },
        4: { track: "FC", phase: "B" },
        5: { track: "PP", phase: "A" },
        6: { track: "MC", phase: "E" },
        7: { track: "EM", phase: "E" },
        8: { track: "MC", phase: "E" },
        9: { track: "AP", phase: "F" },
        10: { track: "EM", phase: "E" },
      }[Number(r[1])] ?? { track: "AP", phase: "F" }
    );
  if (/^DL-RC\d$/.test(id)) return { track: "MN", phase: "D" };
  if (id.startsWith("DL-S-")) return { track: "FC", phase: "D" };
  if (id.startsWith("DL-C-")) return { track: "ST", phase: "D" };
  return { track: "AP", phase: "F" };
}

/** The tracks the plan has headings for, or null when it is not there. */
export function planTracks(root = ROOT) {
  const file = join(root, PLAN_PATH);
  if (!existsSync(file)) return null;
  return new Set(
    [...readFileSync(file, "utf8").matchAll(/^### ([A-Z]{2}) · /gm)].map(
      (m) => m[1],
    ),
  );
}

// ── sync and check ───────────────────────────────────────────────────

/** The inventory with the brief's fields rewritten from `brief`; curated
 *  fields are kept, a new entry gets its default placement and `missing`. */
export function syncInventory(inv, brief) {
  const old = new Map((inv.entries ?? []).map((e) => [e.id, e]));
  const entries = brief.entries.map((b) => {
    const prev = old.get(b.id);
    const out = { ...b };
    if (prev) for (const f of CURATED_FIELDS) if (f in prev) out[f] = prev[f];
    if (!out.track || !out.phase) Object.assign(out, defaultPlacement(b.id));
    out.status ??= "missing";
    return out;
  });
  return {
    $comment:
      inv.$comment ??
      "Every id of the Direct Layout brief (editor ADR 1249). The brief's fields are written by `bun scripts/direct-layout-inventory.mjs --sync`; track, phase, status, observed, delta and notApplicable are curated, and dl-coverage.mjs --update sets status done.",
    schema: 1,
    brief: { path: BRIEF_DIR, revision: brief.revision },
    enforcedPhases: inv.enforcedPhases ?? [],
    phases: PHASES,
    tracks: TRACKS,
    entries,
  };
}

/** Every problem of the inventory against the brief and the plan. */
export function checkInventory(inv, { brief, plan = null }) {
  const errors = [...brief.problems];
  if (inv.schema !== 1) errors.push("schema must be 1");
  if (inv.brief?.revision !== brief.revision)
    errors.push(
      `brief.revision is ${inv.brief?.revision}, the catalogue says ${brief.revision}: run --sync`,
    );
  for (const p of inv.enforcedPhases ?? [])
    if (!PHASE_IDS.includes(p))
      errors.push(`enforcedPhases: ${p} is not a phase`);
  if (plan)
    for (const t of TRACK_IDS)
      if (!plan.has(t))
        errors.push(`track ${t} has no "### ${t} · …" heading in ${PLAN_PATH}`);

  const want = new Map(brief.entries.map((e) => [e.id, e]));
  const seen = new Set();
  for (const e of inv.entries ?? []) {
    const where = e.id ?? "(an entry without an id)";
    if (seen.has(e.id)) errors.push(`${where}: listed twice`);
    seen.add(e.id);
    const b = want.get(e.id);
    if (!b) {
      errors.push(`${where}: the brief does not define it (run --sync)`);
      continue;
    }
    for (const f of BRIEF_FIELDS)
      if ((e[f] ?? null) !== (b[f] ?? null))
        errors.push(
          `${where}: ${f} is ${JSON.stringify(e[f])}, the brief says ${JSON.stringify(b[f])} (run --sync)`,
        );
    for (const f of Object.keys(e))
      if (!BRIEF_FIELDS.includes(f) && !CURATED_FIELDS.includes(f))
        errors.push(`${where}: unknown field "${f}"`);
    if (!TRACK_IDS.includes(e.track))
      errors.push(`${where}: track ${JSON.stringify(e.track)} is not a track`);
    if (!PHASE_IDS.includes(e.phase))
      errors.push(`${where}: phase ${JSON.stringify(e.phase)} is not A–F`);
    if (!STATUSES.includes(e.status))
      errors.push(
        `${where}: status ${JSON.stringify(e.status)} is not one of ${STATUSES.join(", ")}`,
      );
    for (const f of ["observed", "delta"])
      if (f in e && (typeof e[f] !== "string" || !e[f].trim()))
        errors.push(`${where}: ${f} must be a non-empty string`);
    if (
      "notApplicable" in e &&
      (typeof e.notApplicable !== "string" ||
        e.notApplicable.trim().length < MIN_REASON)
    )
      errors.push(
        `${where}: notApplicable must give the reason (at least ${MIN_REASON} characters)`,
      );
  }
  for (const id of want.keys())
    if (!seen.has(id))
      errors.push(`${id}: missing from the inventory (run --sync)`);
  return errors;
}

// ── run ──────────────────────────────────────────────────────────────

function main(argv) {
  const brief = readBrief();
  let inv = existsSync(INVENTORY) ? readJson(INVENTORY) : {};
  if (argv.includes("--sync")) {
    inv = syncInventory(inv, brief);
    writeFileSync(INVENTORY, `${JSON.stringify(inv, null, 2)}\n`);
    formatFiles([INVENTORY]);
    console.log(
      `direct-layout-inventory --sync: ${inv.entries.length} entries from ${BRIEF_DIR}`,
    );
  }
  const errors = checkInventory(inv, { brief, plan: planTracks() });
  if (errors.length) {
    console.error(
      `\n✗ the Direct Layout inventory: ${errors.length} problem(s)`,
    );
    for (const e of errors.slice(0, 200)) console.error(`    ${e}`);
    if (errors.length > 200)
      console.error(`    … and ${errors.length - 200} more`);
    return 1;
  }
  const by = (f) => {
    const n = {};
    for (const e of inv.entries) n[e[f]] = (n[e[f]] ?? 0) + 1;
    return Object.entries(n)
      .map(([k, v]) => `${v} ${k}`)
      .join(", ");
  };
  console.log(
    `direct layout inventory OK: ${inv.entries.length} entries (${by("kind")}); status ${by("status")}; ` +
      `enforced phases: ${inv.enforcedPhases.join(", ") || "none"}.`,
  );
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
