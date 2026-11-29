import { afterAll, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  blankComments,
  componentOf,
  judge,
  renderPage,
  scan,
  scanFile,
  scanned,
  written,
} from "./loss-codes.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "loss-codes.mjs");
const scratch = mkdtempSync(join(tmpdir(), "loss-codes-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const LOSSY = "use paged_loss::{LossEntry, LossLog, LossSeverity};\n";
/** The distinct (code, severity) pairs a file emits, sorted: the rules run
 *  one after another, so the order says nothing. */
const codes = (path, text) =>
  [
    ...new Set(
      scanFile(path, text).emitted.map((e) =>
        JSON.stringify([e.code, e.severity]),
      ),
    ),
  ]
    .map((s) => JSON.parse(s))
    .sort((a, b) => a[0].localeCompare(b[0]));

test("the loss log's calls and the entry's constructors name their codes and severities", () => {
  const rs = `${LOSSY}
fn convert(r: &mut Vec<LossEntry>) {
    r.dropped("filter", "a filter is not drawn");
    r.approximated(
        "gradient.focal",
        "the focal point moves to the centre",
    );
    r.note("break.extra", LossSeverity::Info, "");
    r.note_n("text.outlined", LossSeverity::Approximated, "", 3);
    let e = LossEntry::new("link.external", LossSeverity::Dropped, "an external link");
    let c = LossEntry::counted("shading.sampled", 2);
    paged_loss::LossLog::dropped(r, "ufcs.code", "the code is the second argument");
}`;
  expect(codes("engine/core/crates/x/src/lib.rs", rs)).toEqual([
    ["break.extra", "info"],
    ["filter", "dropped"],
    ["gradient.focal", "approximated"],
    ["link.external", "dropped"],
    ["shading.sampled", "dropped"],
    ["text.outlined", "approximated"],
    ["ufcs.code", "dropped"],
  ]);
});

test("a constant, a local binding, an if of literals and a format! family are read", () => {
  const rs = `${LOSSY}
pub const NESTED: &str = "idml.import.nestedFrame";
fn a(r: &mut Vec<LossEntry>, n: &str) {
    r.note_n(NESTED, LossSeverity::Dropped, "nested", 2);
    let name = "Bevel & Emboss";
    r.note(name, LossSeverity::Approximated, "the texture");
    let code = if n.contains("tile rectangle") { "dml.gradient.tile" } else { "dml.resolve" };
    r.note(code, LossSeverity::Approximated, n);
    r.dropped(&format!("entity.{n}"), "an entity");
}`;
  expect(codes("modules/draw/x/src/lib.rs", rs)).toEqual([
    ["Bevel & Emboss", "approximated"],
    ["dml.gradient.tile", "approximated"],
    ["dml.resolve", "approximated"],
    ["entity.<n>", "dropped"],
    ["idml.import.nestedFrame", "dropped"],
  ]);
});

test("a wrapper's own parameter passes through; any other code the scanner cannot read fails", () => {
  const rs = `${LOSSY}
impl Report {
    pub fn dropped(&mut self, code: &str, message: &str) {
        self.losses.dropped(code, message);
    }
}
fn b(r: &mut Vec<LossEntry>, e: &Thing) {
    r.dropped(e.code(), "from somewhere");
}`;
  const out = scanFile("engine/core/crates/x/src/lib.rs", rs);
  expect(out.emitted).toEqual([]);
  expect(out.problems).toHaveLength(1);
  expect(out.problems[0]).toContain("the scanner cannot read this code");
  expect(out.problems[0]).toContain(".dropped(e.code()");
});

test("tables: a (code, severity) row, a diagnostic's fn code, a code-shaped Err", () => {
  const rs = `${LOSSY}
fn map(d: &D) -> (&'static str, LossSeverity) {
    match d { D::A => ("idml.import.linkMissing", LossSeverity::Dropped), _ => ("idml.import.pageNumbering", LossSeverity::Info) }
}
impl ExportDiagnostic {
    pub fn code(&self) -> &'static str { match self { Self::A => "font_not_embeddable" } }
}
impl PlaceError {
    pub fn code(&self) -> &'static str { match self { Self::A => "notPdf" } }
}
fn blend(k: &str) -> Result<(), String> {
    if k == "x" { return Err("shading.mesh_sampled".to_string()); }
    Err(format!("mixBlendMode.{}", k))
}
fn worded() -> Result<(), String> { Err("not a code, a sentence".into()) }`;
  expect(codes("engine/core/crates/x/src/lib.rs", rs).map(([c]) => c)).toEqual([
    "font_not_embeddable",
    "idml.import.linkMissing",
    "idml.import.pageNumbering",
    "mixBlendMode.<value>",
    "shading.mesh_sampled",
  ]);
});

test("comments, #[cfg(test)] items and test files are not read", () => {
  const rs = `${LOSSY}
// r.dropped("in.a.comment", "x");
/* r.dropped("in.a.block", "x"); */
fn real(r: &mut Vec<LossEntry>) { r.dropped("real.code", "kept"); }
#[cfg(test)]
mod tests {
    #[test]
    fn t() { let mut r = Vec::new(); r.dropped("only.in.a.test", "x"); }
}`;
  expect(codes("engine/core/crates/x/src/lib.rs", rs)).toEqual([
    ["real.code", "dropped"],
  ]);
  expect(scanned("engine/core/crates/x/tests/it.rs")).toBe(false);
  expect(scanned("modules/x/packages/y/src/a.test.ts")).toBe(false);
  expect(scanned("engine/core/crates/paged-loss/src/lib.rs")).toBe(false);
  expect(scanned("engine/core/crates/x/src/lib.rs")).toBe(true);
  // A string holding `//` is a string, not a comment.
  expect(blankComments('let u = "http://x"; // gone', "rs")).toBe(
    'let u = "http://x";        ',
  );
});

test("a method of the same name in a file that does not use the loss types is not a loss", () => {
  expect(
    scanFile(
      "engine/core/crates/x/src/lib.rs",
      `fn f(levels: &mut L) { levels.note(level, n, None); }`,
    ).problems,
  ).toEqual([]);
});

test("TypeScript: a code literal (or constant) where a module builds a LossEntry", () => {
  const ts = `import type { LossEntry } from "@paged-media/plugin-api";
export const LEGACY = "pptx.legacy";
const a: LossEntry = { code: LEGACY, count: 1, severity: "dropped" };
const b: LossEntry = { code: "colours", count: 1 };`;
  expect(codes("modules/slide/packages/b/src/losses.ts", ts)).toEqual([
    ["colours", null],
    ["pptx.legacy", "dropped"],
  ]);
  // The editor words codes; its strings are not emitted ones.
  expect(codes("apps/editor/apps/canvas/src/panel.tsx", ts)).toEqual([]);
});

test("docx-skeleton's deferral reasons are codes of their own kind", () => {
  const out = scanFile(
    "modules/doc/docx-skeleton/src/body.rs",
    `fn t() -> Result<(), String> { Err("table grid too large".into()) }`,
  ).emitted;
  expect(out.map((e) => [e.code, e.kind, e.severity])).toEqual([
    ["table grid too large", "deferral", "info"],
  ]);
});

test("components are the crate or package", () => {
  expect(componentOf("engine/core/crates/paged-svg/src/export.rs")).toBe(
    "engine/paged-svg",
  );
  expect(componentOf("modules/draw/crates/draw-dxf/src/read.rs")).toBe(
    "draw/draw-dxf",
  );
  expect(componentOf("modules/slide/pptx-import/src/lib.rs")).toBe(
    "slide/pptx-import",
  );
  expect(componentOf("modules/publish/packages/pdf-bundle/src/x.ts")).toBe(
    "publish/pdf-bundle",
  );
  expect(componentOf("platform/shared/dml-native/src/lib.rs")).toBe(
    "shared/dml-native",
  );
});

// ------------------------------------------------------------- the judge

const tree = (files) => scan(Object.keys(files), (f) => files[f]);
const FILES = {
  "engine/core/crates/x/src/lib.rs": `${LOSSY}fn f(r: &mut Vec<LossEntry>) { r.dropped("a.code", "an a"); r.approximated("b.code", "a b"); }`,
};
const REGISTRY = {
  codes: [
    {
      code: "a.code",
      component: "engine/x",
      severity: "dropped",
      meaning: "An a is left out of the target.",
    },
    {
      code: "b.code",
      component: "engine/x",
      severity: "approximated",
      meaning: "A b is carried with a difference.",
    },
  ],
};

test("a registry that lists every code, with its severities and meanings, passes", () => {
  expect(judge(REGISTRY, tree(FILES), renderPage(REGISTRY), 2)).toEqual([]);
});

test("a code the source emits and the registry lacks fails, naming where", () => {
  const files = {
    ...FILES,
    "engine/core/crates/x/src/more.rs": `${LOSSY}fn g(r: &mut Vec<LossEntry>) { r.dropped("new.code", "new"); }`,
  };
  const p = judge(REGISTRY, tree(files), null, 2);
  expect(p).toHaveLength(1);
  expect(p[0]).toContain(
    "engine/x new.code: emitted at engine/core/crates/x/src/more.rs:",
  );
});

test("a registered code emitted nowhere, a wrong severity, an empty meaning and a stale page fail", () => {
  const reg = {
    codes: [
      { ...REGISTRY.codes[0], severity: "info" },
      { ...REGISTRY.codes[1], meaning: "" },
      {
        code: "gone.code",
        component: "engine/x",
        severity: "dropped",
        meaning: "Nothing emits this any more.",
      },
    ],
  };
  const p = judge(reg, tree(FILES), renderPage(REGISTRY), 2).join("\n");
  expect(p).toContain("engine/x a.code: emitted as dropped");
  expect(p).toContain("engine/x b.code has no meaning");
  expect(p).toContain("engine/x gone.code is emitted nowhere");
  expect(p).toContain("loss-codes.md is not");
});

test("a scan that finds fewer codes than the floor fails (an emitter form stopped matching)", () => {
  expect(judge(REGISTRY, tree(FILES), null, 3).join("\n")).toContain(
    "fewer than 3",
  );
});

test("--write keeps every meaning, adds a new code with an empty one, drops a gone one", () => {
  const files = {
    ...FILES,
    "engine/core/crates/x/src/more.rs": `${LOSSY}fn g(r: &mut Vec<LossEntry>) { r.dropped("new.code", "new"); }`,
  };
  const next = written(
    {
      codes: [
        ...REGISTRY.codes,
        {
          code: "gone",
          component: "engine/x",
          severity: "dropped",
          meaning: "x".repeat(20),
        },
      ],
    },
    tree(files),
  );
  expect(next.codes.map((e) => [e.code, e.meaning])).toEqual([
    ["a.code", REGISTRY.codes[0].meaning],
    ["b.code", REGISTRY.codes[1].meaning],
    ["new.code", ""],
  ]);
});

test("the script fails on a tree that emits an unregistered code, and passes once it is registered", () => {
  const root = join(scratch, "repo");
  mkdirSync(join(root, "engine/core/crates/x/src"), { recursive: true });
  mkdirSync(join(root, "docs/reference"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(
    join(root, "engine/core/crates/x/src/lib.rs"),
    FILES["engine/core/crates/x/src/lib.rs"],
  );
  const reg = { codes: [REGISTRY.codes[0]] };
  writeFileSync(
    join(root, "docs/reference/loss-codes.json"),
    JSON.stringify(reg),
  );
  writeFileSync(join(root, "docs/reference/loss-codes.md"), renderPage(reg));
  const run = () =>
    spawnSync(process.execPath, [SCRIPT, "--root", root, "--min", "1"], {
      encoding: "utf8",
    });
  const failed = run();
  expect(failed.status).toBe(1);
  expect(failed.stderr).toContain(
    "engine/x b.code: emitted at engine/core/crates/x/src/lib.rs:2",
  );
  writeFileSync(
    join(root, "docs/reference/loss-codes.json"),
    JSON.stringify(REGISTRY),
  );
  writeFileSync(
    join(root, "docs/reference/loss-codes.md"),
    renderPage(REGISTRY),
  );
  const passed = run();
  expect(passed.stderr).toBe("");
  expect(passed.status).toBe(0);
});
