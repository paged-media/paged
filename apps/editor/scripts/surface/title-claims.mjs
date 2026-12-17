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
 * TEST TITLES THAT CLAIM A CONTRACT ID, read statically: the reader the
 * contract coverage reports share (the interaction contract's UXI ids,
 * editor ADR 1202; the Direct Layout ids, editor ADR 1249). A report gives
 * its DIALECT, what its ids look like:
 *
 *   grep      the `git grep` pattern that finds the candidate files
 *   quick     a RegExp a file must match before it is parsed (no git)
 *   inTitle   (title) → { ids, bad }: the ids a test title claims, and the
 *             malformed claims in it (errors, never a quiet zero)
 *   rustFn    (name) → { ids, bad }: the same for a Rust test fn's name
 *
 * The forms: a `test`, `it` or `describe` title (a describe claims for its
 * tests), Playwright's `{ tag }`, a Rust fn name and the `///` doc lines above
 * it. A skipped test (`.skip`, `.fixme`, `.todo`, `.fail`, `#[ignore]`) and a
 * quarantined one (`@quarantine`, ADR 228) are read and listed, but count
 * for nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SOURCE_EXTENSIONS,
  gitGrepFiles,
  isSkippedPath,
  isTestFile,
  layersOf,
  rustCode,
} from "./covers-reader.mjs";
import { listFiles } from "./enumerate.mjs";
import { parseSource } from "./static-eval.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const QUARANTINE = join(HERE, "../../apps/canvas/tests/quarantine.json");

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** The journeys only the real-Chrome `journeys-gpu` project runs: the
 *  `journeys` project's testIgnore in apps/canvas/playwright.config.ts
 *  (uxi-coverage.test.mjs keeps the two equal). */
export const GPU_ONLY_JOURNEYS = new Set([
  "gpu-backend.journey.spec.ts",
  "gpu-reentrancy.journey.spec.ts",
  "snapshot-backends.journey.spec.ts",
  "gpu-device-loss.journey.spec.ts",
]);

/** The layers a claim can be attributed to from its file's path. */
export const CLAIM_LAYERS = [
  "unit",
  "component",
  "engine",
  "e2e",
  "journey-cpu",
  "journey-gpu",
];

// ── the layers ───────────────────────────────────────────────────────

/** The layers a claim in `file` counts in. */
export function claimLayers(file, text = "") {
  const tiers = layersOf(file, text);
  const out = new Set();
  if (tiers.has("rust") || tiers.has("headless")) out.add("engine");
  if (tiers.has("component")) out.add("component");
  if (tiers.has("unit")) out.add("unit");
  if (tiers.has("e2e")) {
    if (/(^|\/)tests\/journey\//.test(file)) {
      out.add("journey-gpu");
      if (!GPU_ONLY_JOURNEYS.has(basename(file))) out.add("journey-cpu");
    } else out.add("e2e");
  }
  return out;
}

// ── the claims ───────────────────────────────────────────────────────

const TEST_FNS = new Set(["test", "it", "describe"]);
const MODIFIERS = new Set([
  "describe",
  "only",
  "serial",
  "parallel",
  "concurrent",
  "skip",
  "fixme",
  "todo",
  "fail",
]);
const NOT_RUN = new Set(["skip", "fixme", "todo", "fail"]);
const SKIP_KEYS = new Set([
  "loc",
  "start",
  "end",
  "extra",
  "parent",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);

/** `test.describe.skip` → ["test", "describe", "skip"]; null for anything
 *  that is not a plain member chain on an identifier. */
function calleeChain(callee) {
  const names = [];
  let n = callee;
  while (
    n.type === "MemberExpression" &&
    !n.computed &&
    n.property.type === "Identifier"
  ) {
    names.unshift(n.property.name);
    n = n.object;
  }
  if (n.type !== "Identifier") return null;
  names.unshift(n.name);
  return names;
}

function titleOf(arg) {
  if (!arg) return null;
  if (arg.type === "StringLiteral") return arg.value;
  if (arg.type === "TemplateLiteral")
    return arg.quasis.map((q) => q.value.cooked ?? q.value.raw).join("${…}");
  return null;
}

/** The `tag` strings of Playwright's details argument ({ tag: "@x" } or
 *  { tag: ["@x", "@y"] }). */
function tagsOf(args) {
  const tags = [];
  for (const a of args) {
    if (a.type !== "ObjectExpression") continue;
    for (const p of a.properties) {
      if (p.type !== "ObjectProperty") continue;
      const key = p.key.type === "Identifier" ? p.key.name : p.key.value;
      if (key !== "tag") continue;
      const vals =
        p.value.type === "ArrayExpression" ? p.value.elements : [p.value];
      for (const v of vals) if (v?.type === "StringLiteral") tags.push(v.value);
    }
  }
  return tags;
}

function readTsClaims(file, text, out, dialect) {
  let program;
  try {
    program = parseSource(text, file).program;
  } catch (e) {
    out.errors.push(`${file}:0: cannot parse (${e.message})`);
    return;
  }
  const visit = (node, ctx) => {
    if (!node || typeof node.type !== "string") return;
    let inner = ctx;
    if (node.type === "CallExpression" && node.arguments.length > 0) {
      const chain = calleeChain(node.callee);
      const title =
        chain &&
        TEST_FNS.has(chain[0]) &&
        chain.slice(1).every((m) => MODIFIERS.has(m))
          ? titleOf(node.arguments[0])
          : null;
      if (title !== null) {
        const tags = tagsOf(node.arguments);
        inner = {
          quarantined:
            ctx.quarantined ||
            /@quarantine\b/.test(title) ||
            tags.includes("@quarantine"),
          notRun: ctx.notRun || chain.some((m) => NOT_RUN.has(m)),
        };
        const line = node.loc?.start.line ?? 0;
        const { ids, bad } = dialect.inTitle(title);
        for (const b of bad) out.errors.push(`${file}:${line}: ${b}`);
        if (ids.length) out.claims.push({ file, line, title, ids, ...inner });
      }
    }
    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key)) continue;
      const v = node[key];
      if (Array.isArray(v)) for (const c of v) visit(c, inner);
      else if (v && typeof v.type === "string") visit(v, inner);
    }
  };
  visit(program, { quarantined: false, notRun: false });
}

const RUST_FN =
  /^(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/;

function readRustClaims(file, text, out, dialect) {
  const raw = text.split("\n");
  const code = rustCode(text).split("\n");
  let pending = [];
  raw.forEach((line, i) => {
    const c = code[i].trim();
    const r = line.trim();
    // Blank lines, comments and attributes lead up to the item they belong to.
    if (r === "" || (c === "" && r.startsWith("//")) || /^#!?\[/.test(c)) {
      pending.push(r);
      return;
    }
    const fn = RUST_FN.exec(c);
    if (fn) {
      const byName = dialect.rustFn(fn[1]);
      const ids = [...byName.ids];
      const bad = [...byName.bad];
      for (const p of pending) {
        if (!p.startsWith("///")) continue;
        const found = dialect.inTitle(p.replace(/^\/\/\/\s?/, ""));
        ids.push(...found.ids);
        bad.push(...found.bad);
      }
      for (const b of bad) out.errors.push(`${file}:${i + 1}: ${b}`);
      if (ids.length)
        out.claims.push({
          file,
          line: i + 1,
          title: fn[1],
          ids: [...new Set(ids)],
          quarantined: false,
          notRun: pending.some((p) => /^#\[ignore\b/.test(p)),
        });
    }
    pending = [];
  });
}

/**
 * Read the claims `dialect` names in `files` (repository-relative); with
 * `candidates`, only the files in it are read. Returns `{ claims, errors,
 * filesRead }`, each claim with its file, line, title, ids, layers and
 * whether it counts.
 */
export function readTitleClaims(root, files, { dialect, candidates = null }) {
  const out = { claims: [], errors: [], filesRead: 0 };
  for (const file of files) {
    if (isSkippedPath(file)) continue;
    const ext = file.slice(file.lastIndexOf(".") + 1);
    if (!SOURCE_EXTENSIONS.includes(ext)) continue;
    if (candidates && !candidates.has(file)) continue;
    let text;
    try {
      text = readFileSync(join(root, file), "utf8");
    } catch {
      continue;
    }
    if (!candidates && !dialect.quick.test(text)) continue;
    if (!isTestFile(file, text)) continue;
    out.filesRead++;
    const before = out.claims.length;
    if (ext === "rs") readRustClaims(file, text, out, dialect);
    else readTsClaims(file, text, out, dialect);
    const layers = claimLayers(file, text);
    for (let i = before; i < out.claims.length; i++)
      out.claims[i].layers = layers;
  }
  return out;
}

/** Every claim of `dialect` in the repository: `git grep` finds the
 *  candidate files, or without git the whole tree is walked. */
export function readRepositoryTitleClaims(root, dialect) {
  const candidates = gitGrepFiles(root, dialect.grep);
  const files = candidates ? [...candidates].sort() : listFiles(root, ["."]);
  return readTitleClaims(root, files, { dialect, candidates });
}

/** The quarantine list's entries as (file suffix, title) pairs: a claim
 *  whose test an entry names claims nothing, tag or not. */
export function quarantinedTests(file = QUARANTINE) {
  if (!existsSync(file)) return [];
  const { entries = [] } = readJson(file);
  return entries.map((e) => {
    const parts = String(e.id).split(" › ");
    return { file: parts[0], title: parts[parts.length - 1] };
  });
}
