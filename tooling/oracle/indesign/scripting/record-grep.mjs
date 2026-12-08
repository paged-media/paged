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
 * Records InDesign's GREP find and change (engine ADR 1346) for the
 * adapter's comparison test, crates/paged-compat-ids-dom/tests/grep.rs:
 *
 *   bun tooling/oracle/indesign/scripting/record-grep.mjs [--date YYYY-MM-DD]
 *
 * Runs tests/grep/script.jsx once through run-script.sh with every pattern
 * of tests/grep/patterns.json and writes tests/grep/recorded/indesign.json:
 * InDesign's version, the date, the digests of the script and the patterns,
 * and one result per pattern in the patterns' order. Characters beyond
 * ASCII are written as \u escapes, so the file shows what InDesign answered
 * and nothing is invisible.
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const CASES = join(ROOT, "engine/core/crates/paged-compat-ids-dom/tests/grep");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ascii = (text) =>
  text.replace(
    /[^\x20-\x7e]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
const json = (value) => ascii(JSON.stringify(value));

const args = process.argv.slice(2);
const dateAt = args.indexOf("--date");
const date =
  dateAt >= 0 ? args[dateAt + 1] : new Date().toISOString().slice(0, 10);

const script = join(CASES, "script.jsx");
const patternsBytes = readFileSync(join(CASES, "patterns.json"));
const patterns = JSON.parse(patternsBytes.toString("utf8"));
const ids = new Set();
for (const p of patterns) {
  if (ids.has(p.id)) throw new Error(`pattern ${p.id} twice`);
  ids.add(p.id);
}

const scratch = mkdtempSync(join(tmpdir(), "paged-grep-"));
try {
  const raw = join(scratch, "raw.txt");
  const out = join(scratch, "result.json");
  const run = spawnSync(
    "bash",
    [
      join(HERE, "run-script.sh"),
      "--timeout",
      "1800",
      "--raw",
      raw,
      "--out",
      out,
      script,
      `patterns=${json(patterns)}`,
    ],
    { encoding: "utf8" },
  );
  if (run.status !== 0)
    throw new Error(`run-script.sh exited ${run.status}: ${run.stderr}`);
  const result = JSON.parse(readFileSync(out, "utf8"));
  if (result.error)
    throw new Error(`the script failed: ${JSON.stringify(result.error)}`);
  const recorded = JSON.parse(readFileSync(raw, "utf8"));
  const lines = patterns.map((p) => {
    const r = recorded.results[p.id];
    if (!r) throw new Error(`no result for ${p.id}`);
    return `    ${json(p.id)}: ${json(r)}`;
  });
  const text =
    "{\n" +
    `  "indesign": ${json(recorded.indesign)},\n` +
    `  "date": ${json(date)},\n` +
    `  "scriptSha256": "${sha256(readFileSync(script))}",\n` +
    `  "patternsSha256": "${sha256(patternsBytes)}",\n` +
    `  "results": {\n${lines.join(",\n")}\n  }\n}\n`;
  writeFileSync(join(CASES, "recorded/indesign.json"), text);
  console.log(
    `recorded ${patterns.length} patterns with InDesign ${recorded.indesign}`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
