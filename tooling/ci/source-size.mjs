#!/usr/bin/env node
/**
 * The size ratchet of oversized source files: they may only shrink.
 *
 * A source file past a couple of thousand lines is hard to read, to review
 * and to change without touching something else. The ones that exist are
 * recorded in `tooling/ci/source-size.json` with their line counts, and
 * this check holds the tree to the record:
 *
 *   - a recorded file that has more lines than its record FAILS;
 *   - a file that is not recorded and is over the limit FAILS: split it, or
 *     (for a file that arrives large for a stated reason) add it to the
 *     record by hand, where a reviewer sees the number;
 *   - a recorded file that has fewer lines, is at or under the limit, or is
 *     gone FAILS until the record follows it down: run `--write`, which
 *     only ever lowers and removes entries.
 *
 *   node tooling/ci/source-size.mjs            the check
 *   node tooling/ci/source-size.mjs --write    lower the record to the tree
 *   node tooling/ci/source-size.mjs --list     the recorded files, largest first
 *   node tooling/ci/source-size.mjs --init     record the tree as it is: the
 *                                              first record, or a raise made
 *                                              on purpose (the diff shows it)
 *
 * What counts: first-party Rust and TypeScript (`.rs`, `.ts`, `.tsx`,
 * `.mts`) that git tracks or would track. Not tests (a `tests`, `test`,
 * `__tests__`, `benches`, `fuzz` or `examples` directory; `*.test.*`,
 * `*.spec.*`, `tests.rs`, `*_tests.rs`), not generated files (`.d.ts`,
 * `*.generated.*`, a `generated` directory, or a `@generated` / "DO NOT
 * EDIT" marker in the first lines), not fixtures or vendored code. A Rust
 * file's inline `#[cfg(test)]` module counts with the file: moving it out
 * is one way to shrink. Lines are newline characters, as `wc -l` counts.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export const SOURCE = /\.(rs|ts|tsx|mts)$/;
const NOT_SOURCE = [
  /(^|\/)(tests?|__tests__|benches|fuzz|examples|fixtures|vendor|generated|node_modules|target|dist)\//,
  /(^|\/)[^/]*-fixtures\//,
  /[._](test|spec)\.[a-z]+$/,
  /(^|\/)tests\.rs$/,
  /_tests?\.rs$/,
  /\.d\.(ts|mts)$/,
  /\.generated\.[a-z]+$/,
];

/** Whether a repository-relative path is a first-party source file by name. */
export function counted(path) {
  return SOURCE.test(path) && !NOT_SOURCE.some((re) => re.test(path));
}

/** Whether a file says in its first lines that a tool wrote it. */
export function generated(text) {
  const head = text.slice(0, 2000).split("\n").slice(0, 12).join("\n");
  return /@generated\b|DO NOT EDIT|do not edit by hand|AUTO-?GENERATED/.test(
    head,
  );
}

/** Lines as `wc -l` counts them. */
export function lines(text) {
  let n = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

/**
 * Hold measured line counts to the record. `sizes` maps every counted file
 * over the limit, and every recorded file that still exists, to its lines.
 * Returns `[{ file, status, lines, recorded }]` with `status` one of "ok",
 * "grew", "new" (over the limit, not recorded), "shrank", "under" (recorded,
 * now at or under the limit) and "gone".
 */
export function judge(record, sizes) {
  const rows = [];
  const limit = record.limit;
  for (const [file, recorded] of Object.entries(record.files)) {
    const now = sizes.get(file);
    if (now === undefined) rows.push({ file, status: "gone", recorded });
    else if (now > recorded)
      rows.push({ file, status: "grew", lines: now, recorded });
    else if (now <= limit)
      rows.push({ file, status: "under", lines: now, recorded });
    else if (now < recorded)
      rows.push({ file, status: "shrank", lines: now, recorded });
    else rows.push({ file, status: "ok", lines: now, recorded });
  }
  for (const [file, now] of sizes) {
    if (now > limit && !(file in record.files))
      rows.push({ file, status: "new", lines: now });
  }
  return rows;
}

/** The record `--write` leaves: entries lowered or removed, never raised
 *  and never added. Largest first, then by path. */
export function lowered(record, rows) {
  const files = {};
  const kept = rows
    .filter((r) => ["ok", "grew", "shrank"].includes(r.status))
    .map((r) => [r.file, Math.min(r.lines, r.recorded)])
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [file, n] of kept) files[file] = n;
  return { ...record, files };
}

/** The line count of every file the check looks at under `root`. */
export function measure(root, record) {
  const tracked = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  )
    .split("\0")
    .filter(Boolean);
  const sizes = new Map();
  for (const file of new Set([...tracked, ...Object.keys(record.files)])) {
    const listed = file in record.files;
    if (!listed && !counted(file)) continue;
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    const n = lines(text);
    if (!listed && (n <= record.limit || generated(text))) continue;
    sizes.set(file, n);
  }
  return sizes;
}

function main() {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i !== -1 ? process.argv[i + 1] : null;
  };
  const root = resolve(arg("--root") ?? join(HERE, "..", ".."));
  const recordPath = arg("--file") ?? join(root, "tooling/ci/source-size.json");
  const record = JSON.parse(readFileSync(recordPath, "utf8"));
  if (process.argv.includes("--init")) {
    const files = {};
    const all = [...measure(root, { ...record, files: {} })].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
    );
    for (const [file, n] of all) files[file] = n;
    writeFileSync(
      recordPath,
      `${JSON.stringify({ ...record, files }, null, 2)}\n`,
    );
    console.log(
      `source size: ${all.length} files over ${record.limit} lines recorded`,
    );
    return;
  }
  const rows = judge(record, measure(root, record));

  if (process.argv.includes("--list")) {
    for (const [file, n] of Object.entries(record.files))
      console.log(`${String(n).padStart(6)}  ${file}`);
    return;
  }

  const gha = !!process.env.GITHUB_ACTIONS;
  const raised = rows.filter((r) => r.status === "grew" || r.status === "new");
  const stale = rows.filter((r) =>
    ["shrank", "under", "gone"].includes(r.status),
  );
  for (const r of raised)
    console.error(
      `${gha ? `::error file=${r.file}::` : ""}source size: ${r.file} has ${r.lines} lines, ${
        r.status === "grew"
          ? `${r.lines - r.recorded} more than its record (${r.recorded}). Oversized files only shrink: move the addition to another file.`
          : `over the limit of ${record.limit}. Split it; or, if it must arrive this large, add it to tooling/ci/source-size.json by hand and say why.`
      }`,
    );

  if (process.argv.includes("--write")) {
    const next = lowered(record, rows);
    writeFileSync(recordPath, `${JSON.stringify(next, null, 2)}\n`);
    console.log(
      `source size: ${Object.keys(next.files).length} files recorded, ${stale.length} lowered or removed`,
    );
    process.exit(raised.length > 0 ? 1 : 0);
  }

  for (const r of stale)
    console.error(
      `${gha ? "::error::" : ""}source size: ${r.file} ${
        r.status === "gone"
          ? "is gone"
          : r.status === "under"
            ? `is down to ${r.lines} lines, at or under the limit`
            : `shrank from ${r.recorded} to ${r.lines} lines`
      } — run \`node tooling/ci/source-size.mjs --write\` so the record follows it.`,
    );
  if (raised.length + stale.length > 0) process.exit(1);
  const total = Object.values(record.files).reduce((a, b) => a + b, 0);
  console.log(
    `source size: ${Object.keys(record.files).length} files over ${record.limit} lines (${total} lines), none grew and no new one`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main();
