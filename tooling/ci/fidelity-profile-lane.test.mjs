import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { judge, measure, record, size } from "./fidelity-profile-lane.mjs";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "fidelity-profile-lane.mjs",
);

const page = (n, over = {}) => ({
  page: n,
  mean_de: 0.2,
  p99_de: 2.0,
  max_de: 40,
  ssim: 0.99,
  ink_mean_de: 10,
  ink_pixels: 1000,
  passes: true,
  ...over,
});
const manifest = [
  { name: "a", max_pages_with_pdf: 2 },
  { name: "b", max_pages_with_pdf: 1 },
  { name: "no-reference", max_pages_with_pdf: 1 },
];
const reports = {
  a: [
    page(1),
    page(2, { mean_de: 0.5, ssim: 0.97 }),
    page(3, { mean_de: 9, ssim: 0.1 }),
  ],
  b: [page(1, { ink_mean_de: 0 })],
};
const measureAll = (r = reports) =>
  measure(
    manifest,
    (name) => name !== "no-reference",
    (name) => r[name] ?? null,
  );
const measured = (r = reports) => ({
  profile: { file: "p.icc", sha256: "abc" },
  source: { commit: "c", run_id: "1", os: "Linux" },
  ...measureAll(r),
});

test("the worst gated page of each fixture with a reference", () => {
  const { fixtures, problems } = measureAll();
  expect(problems).toEqual([]);
  expect(fixtures.map((f) => f.name)).toEqual(["a", "b"]);
  // Page 3 lies past max_pages_with_pdf and does not count.
  expect(fixtures[0].pages).toBe(2);
  expect(fixtures[0].worst).toEqual({
    mean_de: 0.5,
    p99_de: 2.0,
    ssim: 0.97,
    ink_mean_de: 10,
  });
});

test("a fixture that measured nothing is a problem, never a pass", () => {
  expect(measureAll({ a: reports.a }).problems).toEqual([
    "b: no report.json — nothing was measured",
  ]);
  expect(measureAll({ ...reports, b: [] }).problems[0]).toContain(
    "b: 0 gated pages",
  );
  expect(measureAll({ ...reports, b: [page(2)] }).problems[0]).toContain(
    "b: 0 gated pages",
  );
  expect(
    measureAll({ ...reports, b: [page(1, { ssim: undefined })] }).problems[0],
  ).toContain("b: page 1 has no finite");
});

test("thresholds are sized from the worst page, with the floors", () => {
  expect(
    size({ mean_de: 0.5, p99_de: 2.0, ssim: 0.97, ink_mean_de: 10 }),
  ).toEqual({
    max_mean_de: 0.6,
    max_p99_de: 2.4,
    min_ssim: 0.965,
    max_ink_mean_de: 12,
  });
  expect(
    size({ mean_de: 0.001, p99_de: 0.1, ssim: 1, ink_mean_de: 0 }),
  ).toEqual({
    max_mean_de: 0.011,
    max_p99_de: 0.3,
    min_ssim: 0.995,
    max_ink_mean_de: 1,
  });
});

test("a measurement passes the thresholds recorded from it", () => {
  const m = measured();
  expect(judge(m, record(m))).toEqual([]);
});

test("a page past a threshold fails, with its numbers", () => {
  const thresholds = record(measured());
  const worse = measured({
    ...reports,
    a: [page(1, { ssim: 0.9 }), page(2, { mean_de: 0.5, ssim: 0.97 })],
  });
  expect(judge(worse, thresholds)).toEqual([
    { fixture: "a", page: 1, violations: ["ssim 0.9000 < 0.965"] },
  ]);
  const inky = measured({ ...reports, b: [page(1, { ink_mean_de: 30 })] });
  expect(judge(inky, thresholds)[0].violations).toEqual(["inkΔE 30.000 > 1"]);
});

test("thresholds of another profile gate nothing and fail", () => {
  const thresholds = record(measured());
  const other = { ...measured(), profile: { file: "q.icc", sha256: "def" } };
  const failures = judge(other, thresholds);
  expect(failures).toHaveLength(1);
  expect(failures[0].fixture).toBe("(profile)");
});

test("a fixture without thresholds, or thresholds without a measurement, fails", () => {
  const thresholds = record(measured());
  const onlyA = { ...thresholds, fixtures: thresholds.fixtures.slice(0, 1) };
  expect(judge(measured(), onlyA)).toEqual([
    {
      fixture: "b",
      violations: ["measured, but it has no recorded thresholds"],
    },
  ]);
  const m = measured();
  const withoutB = { ...m, fixtures: m.fixtures.slice(0, 1) };
  expect(judge(withoutB, thresholds)).toEqual([
    {
      fixture: "b",
      violations: ["has recorded thresholds, but was not measured"],
    },
  ]);
});

test("an incomplete measurement records no thresholds", () => {
  expect(() => record(measured({ a: reports.a }))).toThrow("incomplete");
  expect(() => record({ ...measured(), profile: {} })).toThrow("SHA-256");
});

// The command line, end to end on a throwaway tree: 3 without thresholds,
// 0 against the thresholds recorded from that run, 1 on a regression.
test("check exits 3 unrecorded, 0 once recorded, 1 on a regression", () => {
  const dir = mkdtempSync(join(tmpdir(), "fidelity-profile-lane-"));
  const out = join(dir, "out");
  const refs = join(dir, "refs");
  mkdirSync(refs);
  for (const name of ["a", "b"]) {
    mkdirSync(join(out, name), { recursive: true });
    writeFileSync(
      join(out, name, "report.json"),
      JSON.stringify(reports[name]),
    );
    writeFileSync(join(refs, `${name}.pdf`), "");
  }
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify({ fixtures: manifest }),
  );
  writeFileSync(join(dir, "p.icc"), "profile bytes");
  const env = { ...process.env, GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "" };
  const run = (...argv) =>
    Bun.spawnSync([process.execPath, SCRIPT, ...argv], { env });
  const check = () =>
    run(
      "check",
      ...["--in", out, "--manifest", join(dir, "manifest.json")],
      ...["--references", refs, "--profile", join(dir, "p.icc")],
      ...["--thresholds", join(dir, "thresholds.json")],
      ...["--out", join(dir, "measured.json")],
    );

  expect(check().exitCode).toBe(3);
  const recorded = run(
    "record",
    ...["--measured", join(dir, "measured.json")],
    ...["--out", join(dir, "thresholds.json")],
  );
  expect(recorded.exitCode).toBe(0);
  const thresholds = JSON.parse(
    readFileSync(join(dir, "thresholds.json"), "utf8"),
  );
  expect(thresholds.fixtures.map((f) => f.name)).toEqual(["a", "b"]);
  expect(thresholds.profile.sha256).toHaveLength(64);
  expect(check().exitCode).toBe(0);

  writeFileSync(
    join(out, "b", "report.json"),
    JSON.stringify([page(1, { ssim: 0.5 })]),
  );
  const regressed = check();
  expect(regressed.exitCode).toBe(1);
  expect(regressed.stderr.toString()).toContain("b page 1: ssim 0.5000 <");

  // The profile's bytes changed: the recorded thresholds no longer apply.
  writeFileSync(join(out, "b", "report.json"), JSON.stringify(reports.b));
  writeFileSync(join(dir, "p.icc"), "other bytes");
  expect(check().exitCode).toBe(1);

  // A fixture that produced no report fails even without thresholds.
  writeFileSync(join(out, "b", "report.json"), "not json");
  const none = run(
    "check",
    ...["--in", out, "--manifest", join(dir, "manifest.json")],
    ...["--references", refs, "--profile", join(dir, "p.icc")],
    ...["--thresholds", join(dir, "absent.json")],
    ...["--out", join(dir, "measured.json")],
  );
  expect(none.exitCode).toBe(1);
});
