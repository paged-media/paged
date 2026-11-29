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
// What a test run's content security policies reported
// (docs/design/resource-policy.md, "Before the switch").
//
//   bun scripts/csp-reports.mjs <log>... [--md-out summary.md] [--json]
//
// The dev and preview servers append every report the browser posts to the
// report route to the file `PAGED_CSP_REPORT_LOG` names, one body a line
// (apps/canvas/vite.config.ts). This counts the reports per disposition
// (`enforce`: refused; `report`: the report-only policy's) and directive,
// and lists each distinct violation: what was blocked, from where, how
// often, and one page it happened on.

import { readFileSync, writeFileSync } from "node:fs";

/** The `csp-report` bodies of one log line: a `report-uri` body, or the
 *  Reporting API's list of reports. */
export function reportsOf(line) {
  let body;
  try {
    body = JSON.parse(line);
  } catch {
    return [];
  }
  if (Array.isArray(body))
    return body
      .filter((r) => r && r.type === "csp-violation" && r.body)
      .map((r) => ({
        disposition: r.body.disposition,
        directive: r.body.effectiveDirective,
        blocked: r.body.blockedURL,
        source: r.body.sourceFile,
        line: r.body.lineNumber,
        page: r.body.documentURL,
      }));
  const r = body && body["csp-report"];
  if (!r) return [];
  return [
    {
      disposition: r.disposition,
      directive: r["effective-directive"] || r["violated-directive"],
      blocked: r["blocked-uri"],
      source: r["source-file"],
      line: r["line-number"],
      page: r["document-uri"],
    },
  ];
}

/** A URL without the test server's origin, for reading. */
function local(url) {
  if (!url) return "";
  return String(url).replace(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/, "");
}

/** The counts and the distinct violations of `reports`. */
export function summarise(reports) {
  const byDirective = new Map();
  const distinct = new Map();
  for (const r of reports) {
    const head = `${r.disposition ?? "?"} ${r.directive ?? "?"}`;
    byDirective.set(head, (byDirective.get(head) ?? 0) + 1);
    const where = r.source ? `${local(r.source)}:${r.line ?? ""}` : "";
    const key = `${head}\u0000${local(r.blocked)}\u0000${where}`;
    const d = distinct.get(key) ?? {
      disposition: r.disposition ?? "?",
      directive: r.directive ?? "?",
      blocked: local(r.blocked),
      where,
      count: 0,
      page: local(r.page),
    };
    d.count++;
    distinct.set(key, d);
  }
  return {
    total: reports.length,
    byDirective: Object.fromEntries(
      [...byDirective].sort((a, b) => b[1] - a[1]),
    ),
    violations: [...distinct.values()].sort((a, b) => b.count - a.count),
  };
}

const cell = (s) => String(s).replace(/\|/g, "\\|").slice(0, 160);

export function markdown(s) {
  const out = ["### Content security policy reports", ""];
  if (s.total === 0) {
    out.push("No report: nothing was refused or reported.");
    return out.join("\n") + "\n";
  }
  out.push(
    `${s.total} ${s.total === 1 ? "report" : "reports"}.`,
    "",
    "| disposition, directive | reports |",
  );
  out.push("| --- | ---: |");
  for (const [k, n] of Object.entries(s.byDirective))
    out.push(`| ${cell(k)} | ${n} |`);
  out.push(
    "",
    "| disposition | directive | blocked | source | reports | page |",
  );
  out.push("| --- | --- | --- | --- | ---: | --- |");
  for (const v of s.violations.slice(0, 60))
    out.push(
      `| ${cell(v.disposition)} | ${cell(v.directive)} | ${cell(v.blocked)} | ${cell(v.where)} | ${v.count} | ${cell(v.page)} |`,
    );
  if (s.violations.length > 60)
    out.push("", `… and ${s.violations.length - 60} more distinct violations.`);
  return out.join("\n") + "\n";
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const mdAt = args.indexOf("--md-out");
  const mdOut = mdAt >= 0 ? args[mdAt + 1] : null;
  const json = args.includes("--json");
  const logs = args.filter(
    (a, i) => !a.startsWith("--") && (mdAt < 0 || i !== mdAt + 1),
  );
  const reports = [];
  for (const log of logs) {
    let text = "";
    try {
      text = readFileSync(log, "utf8");
    } catch {
      continue; // a shard that wrote no report wrote no file
    }
    for (const line of text.split("\n"))
      if (line.trim()) reports.push(...reportsOf(line));
  }
  const s = summarise(reports);
  const md = markdown(s);
  if (mdOut) writeFileSync(mdOut, md);
  process.stdout.write(json ? `${JSON.stringify(s, null, 2)}\n` : md);
}
