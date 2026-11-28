#!/usr/bin/env node
/**
 * The generated-corpus fidelity diff under a freely licensed CMYK profile.
 *
 * The pixel gate of `core / fidelity` (engine/core/corpus/generated/diff.sh)
 * holds its thresholds for Coated FOGRA39, the profile the references were
 * exported with, and no public runner has that profile: there the gate reads
 * NOT MEASURED. This lane runs the same diff with a profile every runner can
 * fetch (Ghostscript's default_cmyk.icc, engine/core/scripts/fetch-profiles.sh)
 * on BOTH sides: `PAGED_CMYK_PROFILE` makes the renderer convert the
 * document's CMYK through it, and pdftoppm rasterises the reference's
 * DeviceCMYK through it. The colours are then not InDesign's, but the two
 * sides are in one colour space, so their difference is the engine's
 * geometry, text and paint against InDesign's: a regression signal.
 *
 * The numbers of that comparison are NOT the FOGRA39 numbers (the profile
 * moves ΔE and SSIM alike), so it has thresholds of its own, in
 * `engine/core/corpus/generated/fidelity-thresholds.default-cmyk.json`,
 * recorded from a measurement on a CI runner and bound to the profile's
 * SHA-256. This script never invents one:
 *
 *   check   reads the per-fixture `report.json` files a diff.sh run wrote.
 *           Always, with or without thresholds: every fixture of the manifest
 *           that has a reference PDF was measured on at least one gated page,
 *           with finite numbers (a fixture that measured nothing fails).
 *           With the thresholds file: every gated page within its fixture's
 *           thresholds, every measured fixture recorded, the profile's hash
 *           the recorded one. Without it: the measurement is written out and
 *           the exit status says "recorded, not gated".
 *   record  turns a measurement (the `measured` file of a check, downloaded
 *           from a CI run) into the thresholds file, by the sizing rule of
 *           fidelity-thresholds.json: worst page plus 20 %, SSIM worst minus
 *           0.005, p99 floored at 0.3 and the ink mean at 1.0; the page mean
 *           gets at least 0.01 of headroom.
 *
 *   node tooling/ci/fidelity-profile-lane.mjs check \
 *     --in <diff.sh output dir> --manifest <fidelity-thresholds.json> \
 *     --references <dir of the reference PDFs> --profile <the .icc> \
 *     --thresholds <thresholds file, may not exist> --out <measured.json>
 *   node tooling/ci/fidelity-profile-lane.mjs record \
 *     --measured <measured.json> --out <thresholds file>
 *
 * Exit status of `check`: 0 gated and within thresholds; 1 failed; 3
 * measured and recorded, but no thresholds file, so nothing was gated.
 */

import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The worst gated page of every fixture that has a reference.
 *
 * `fixtures` are the manifest's entries (`name`, `max_pages_with_pdf`);
 * `hasReference(name)` says whether the fixture has a reference PDF;
 * `readReport(name)` returns the parsed `report.json` or null.
 * Returns `{ fixtures: [{ name, pages, worst, perPage }], problems: [text] }`.
 */
export function measure(fixtures, hasReference, readReport) {
  const out = [];
  const problems = [];
  for (const spec of fixtures) {
    if (!hasReference(spec.name)) continue;
    const report = readReport(spec.name);
    if (!Array.isArray(report)) {
      problems.push(`${spec.name}: no report.json — nothing was measured`);
      continue;
    }
    const gated = report.filter((p) => p.page <= spec.max_pages_with_pdf);
    if (gated.length === 0) {
      problems.push(
        `${spec.name}: 0 gated pages (the report has ${report.length}) — nothing was measured`,
      );
      continue;
    }
    const broken = gated.find((p) =>
      ["mean_de", "p99_de", "ssim"].some((m) => !Number.isFinite(p[m])),
    );
    if (broken) {
      problems.push(
        `${spec.name}: page ${broken.page} has no finite mean_de / p99_de / ssim`,
      );
      continue;
    }
    const perPage = gated.map((p) => ({
      page: p.page,
      mean_de: p.mean_de,
      p99_de: p.p99_de,
      ssim: p.ssim,
      ink_mean_de: Number.isFinite(p.ink_mean_de) ? p.ink_mean_de : 0,
    }));
    const worst = {
      mean_de: Math.max(...perPage.map((p) => p.mean_de)),
      p99_de: Math.max(...perPage.map((p) => p.p99_de)),
      ssim: Math.min(...perPage.map((p) => p.ssim)),
      ink_mean_de: Math.max(...perPage.map((p) => p.ink_mean_de)),
    };
    out.push({ name: spec.name, pages: perPage.length, worst, perPage });
  }
  return { fixtures: out, problems };
}

const up = (value, digits) => {
  const f = 10 ** digits;
  return Math.ceil(value * f - 1e-9) / f;
};
const down = (value, digits) => {
  const f = 10 ** digits;
  return Math.floor(value * f + 1e-9) / f;
};

/** One fixture's thresholds from its worst page (the rule in the header). */
export function size(worst) {
  return {
    max_mean_de: up(Math.max(worst.mean_de * 1.2, worst.mean_de + 0.01), 3),
    max_p99_de: up(Math.max(worst.p99_de * 1.2, 0.3), 2),
    min_ssim: down(worst.ssim - 0.005, 4),
    max_ink_mean_de: up(Math.max(worst.ink_mean_de * 1.2, 1.0), 3),
  };
}

/** The thresholds file of a measurement. */
export function record(measured) {
  if (!measured.profile?.sha256) {
    throw new Error("the measurement does not name its profile's SHA-256");
  }
  if (measured.problems?.length) {
    throw new Error(
      `the measurement is incomplete (${measured.problems.length} fixture(s) measured nothing); thresholds are recorded from a complete one`,
    );
  }
  return {
    _comment: [
      "Per-fixture worst-page thresholds of the generated corpus under a freely licensed CMYK profile (the same profile on both sides), gated by the `default-cmyk` lane of .github/workflows/core-fidelity.yml through tooling/ci/fidelity-profile-lane.mjs.",
      "These are NOT the Coated FOGRA39 numbers of fidelity-thresholds.json and say nothing about colour accuracy against InDesign: they hold the engine's geometry, text and paint to the last recorded state.",
      "Written by `node tooling/ci/fidelity-profile-lane.mjs record` from a measurement on a CI runner; never edited by hand. Sizing: worst page x 1.20 (mean at least +0.01, p99 at least 0.3, ink mean at least 1.0), SSIM worst - 0.005.",
      "Re-record after a change that moves the numbers on purpose, in the same commit, from that commit's measurement.",
    ],
    profile: measured.profile,
    recorded_from: measured.source ?? null,
    fixtures: measured.fixtures.map((f) => ({
      name: f.name,
      pages: f.pages,
      worst: f.worst,
      ...size(f.worst),
    })),
  };
}

/**
 * The measurement against its thresholds.
 * Returns `[{ fixture, page?, violations: [text] }]`, empty when all hold.
 */
export function judge(measured, thresholds) {
  const failures = [];
  if (thresholds.profile?.sha256 !== measured.profile?.sha256) {
    failures.push({
      fixture: "(profile)",
      violations: [
        `the thresholds were recorded for a profile with SHA-256 ${thresholds.profile?.sha256}, this run used ${measured.profile?.sha256}: record them again for this profile`,
      ],
    });
    return failures;
  }
  const byName = new Map(thresholds.fixtures.map((f) => [f.name, f]));
  for (const fixture of measured.fixtures) {
    const spec = byName.get(fixture.name);
    if (!spec) {
      failures.push({
        fixture: fixture.name,
        violations: ["measured, but it has no recorded thresholds"],
      });
      continue;
    }
    for (const p of fixture.perPage) {
      const violations = [];
      if (p.mean_de > spec.max_mean_de)
        violations.push(`meanΔE ${p.mean_de.toFixed(3)} > ${spec.max_mean_de}`);
      if (p.p99_de > spec.max_p99_de)
        violations.push(`p99ΔE ${p.p99_de.toFixed(3)} > ${spec.max_p99_de}`);
      if (p.ssim < spec.min_ssim)
        violations.push(`ssim ${p.ssim.toFixed(4)} < ${spec.min_ssim}`);
      if (p.ink_mean_de > spec.max_ink_mean_de)
        violations.push(
          `inkΔE ${p.ink_mean_de.toFixed(3)} > ${spec.max_ink_mean_de}`,
        );
      if (violations.length)
        failures.push({ fixture: fixture.name, page: p.page, violations });
    }
  }
  const measuredNames = new Set(measured.fixtures.map((f) => f.name));
  for (const spec of thresholds.fixtures) {
    if (!measuredNames.has(spec.name))
      failures.push({
        fixture: spec.name,
        violations: ["has recorded thresholds, but was not measured"],
      });
  }
  return failures;
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || argv[i + 1] === undefined)
      throw new Error(`expected --name value pairs, got ${argv[i]}`);
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}

function need(opts, ...names) {
  for (const name of names)
    if (!opts[name]) throw new Error(`missing --${name}`);
}

const gha = !!process.env.GITHUB_ACTIONS;
function summary(lines) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `${lines.join("\n")}\n`);
}

function check(opts) {
  need(opts, "in", "manifest", "references", "profile", "thresholds", "out");
  const manifest = JSON.parse(readFileSync(opts.manifest, "utf8"));
  const { fixtures, problems } = measure(
    manifest.fixtures,
    (name) => existsSync(join(opts.references, `${name}.pdf`)),
    (name) => {
      const path = join(opts.in, name, "report.json");
      if (!existsSync(path)) return null;
      try {
        return JSON.parse(readFileSync(path, "utf8"));
      } catch {
        return null;
      }
    },
  );
  const measured = {
    profile: {
      file: opts.profile.split("/").pop(),
      sha256: createHash("sha256")
        .update(readFileSync(opts.profile))
        .digest("hex"),
    },
    source: {
      commit: process.env.GITHUB_SHA ?? null,
      run_id: process.env.GITHUB_RUN_ID ?? null,
      os: process.env.RUNNER_OS ?? process.platform,
    },
    fixtures,
    problems,
  };
  writeFileSync(opts.out, `${JSON.stringify(measured, null, 2)}\n`);

  const pages = fixtures.reduce((n, f) => n + f.pages, 0);
  console.log(
    `measured ${fixtures.length} fixture(s), ${pages} page(s), with ${measured.profile.file} (sha256 ${measured.profile.sha256})`,
  );
  const title = "### Fidelity under the freely licensed CMYK profile";

  if (problems.length) {
    for (const p of problems) console.error(`${gha ? "::error::" : ""}${p}`);
    summary([title, `FAILED: ${problems.length} fixture(s) measured nothing.`]);
    return 1;
  }
  if (fixtures.length === 0) {
    console.error(`${gha ? "::error::" : ""}no fixture was measured`);
    summary([title, "FAILED: no fixture was measured."]);
    return 1;
  }

  if (!existsSync(opts.thresholds)) {
    console.log(
      `no thresholds file at ${opts.thresholds}: the measurement is recorded in ${opts.out}, nothing was gated`,
    );
    return 3;
  }

  const thresholds = JSON.parse(readFileSync(opts.thresholds, "utf8"));
  const failures = judge(measured, thresholds);
  if (failures.length) {
    for (const f of failures) {
      const where =
        f.page === undefined ? f.fixture : `${f.fixture} page ${f.page}`;
      console.error(`FAIL  ${where}: ${f.violations.join("; ")}`);
    }
    const names = [...new Set(failures.map((f) => f.fixture))];
    console.error(
      `${gha ? "::error::" : ""}fidelity (freely licensed profile): ${names.length} fixture(s) outside their recorded thresholds: ${names.join(", ")}`,
    );
    summary([
      title,
      `FAILED: ${names.length} fixture(s) outside their recorded thresholds: ${names.join(", ")}.`,
    ]);
    return 1;
  }
  console.log(
    `all ${fixtures.length} fixture(s) within their recorded thresholds`,
  );
  summary([
    title,
    `Measured, within the recorded thresholds: ${fixtures.length} fixtures, ${pages} pages.`,
  ]);
  return 0;
}

function recordCommand(opts) {
  need(opts, "measured", "out");
  const measured = JSON.parse(readFileSync(opts.measured, "utf8"));
  const thresholds = record(measured);
  writeFileSync(opts.out, `${JSON.stringify(thresholds, null, 2)}\n`);
  console.log(
    `recorded thresholds of ${thresholds.fixtures.length} fixture(s) for ${thresholds.profile.file} in ${opts.out}`,
  );
  return 0;
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === "check") return check(args(rest));
    if (command === "record") return recordCommand(args(rest));
    throw new Error(`unknown command ${command ?? "(none)"}: check or record`);
  } catch (error) {
    console.error(`${gha ? "::error::" : ""}${error.message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exit(main());
}
