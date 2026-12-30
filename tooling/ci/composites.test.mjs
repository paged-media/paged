import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  builders,
  CATALOG,
  counted,
  exportsName,
  judge,
  LIST,
  read,
} from "./composites.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "composites.mjs");
const scratch = mkdtempSync(join(tmpdir(), "composites-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const catalog = new Set(["paged.transformItem"]);
const ui = { file: "a.ts", in: "send", kind: "ui", why: "one gesture" };
const at = (...lines) =>
  lines.map((line) => ({ in: "send", line, form: "literal" }));

test("every batch builder of this repository is listed, and every entry is one", () => {
  const { entries, found, catalog } = read(resolve(HERE, "../.."));
  expect(judge(entries, found, catalog)).toEqual([]);
  // The scan sees the tree at all.
  expect(found.size).toBeGreaterThan(0);
  expect(catalog.has("paged.transformItem")).toBe(true);
});

test("a literal, a batch door and a batch helper's caller are builders", () => {
  const text = `
import { wrap } from "./wrap";
export function literal(ops: Mutation[]) {
  return { op: "batch", args: { ops } };
}
const quoted = () => ({ "op": 'batch', args: {} });
export const door = async () => {
  await objects.batch([]);
  await objects.batch?.([]);
};
class Tool {
  end() {
    this.send(wrap([]));
  }
}
`;
  const helpers = [{ name: "wrap", file: "wrap.ts", exported: true }];
  expect(builders("a.ts", text, helpers)).toEqual([
    { in: "literal", line: 4, form: "literal" },
    { in: "quoted", line: 6, form: "literal" },
    { in: "door", line: 8, form: "door" },
    { in: "door", line: 9, form: "door" },
    { in: "Tool", line: 13, form: "helper" },
  ]);
});

test("a type, a comment, a helper's declaration and a method of its name are none", () => {
  const text = `
export type Batch = { op: "batch"; args: { ops: Mutation[] } };
type Ops = Extract<Mutation, { op: "batch" }>["args"];
interface Wire {
  op: "batch";
}
// { op: "batch", args: { ops } } is one undo step
/** Send \`objects.batch(ops)\`. */
export function wrap(ops: Mutation[]): Mutation {
  return client.wrap(ops);
}
`;
  const helpers = [{ name: "wrap", file: "a.ts", exported: true }];
  expect(builders("a.ts", text, helpers)).toEqual([]);
});

test("a helper that is not exported has callers in its own file only", () => {
  const helpers = [
    { name: "apply", file: "a.ts", exported: false },
    { name: "apply", file: "b.ts", exported: false },
  ];
  const text = "function run() {\n  apply([]);\n}\n";
  expect(builders("a.ts", text, helpers)).toHaveLength(1);
  expect(builders("b.ts", text, helpers)).toHaveLength(1);
  expect(builders("c.ts", text, helpers)).toEqual([]);
  expect(exportsName("export function apply() {}", "apply")).toBe(true);
  expect(exportsName("async function apply() {}", "apply")).toBe(false);
});

test("tests, tooling and generated files are not read", () => {
  expect(counted("modules/draw/src/blend.ts")).toBe(true);
  expect(counted("apps/editor/src/panel.tsx")).toBe(true);
  for (const path of [
    "modules/draw/src/blend.test.ts",
    "apps/editor/tests/headless/run.ts",
    "tooling/ci/composites.mjs",
    "platform/sdk/src/wire.d.ts",
    "platform/sdk/src/commands.generated.ts",
    "engine/core/src/lib.rs",
  ])
    expect(counted(path)).toBe(false);
});

test("a builder that is not listed fails, and so does a listed one that is gone", () => {
  expect(judge([], new Map([["a.ts", at(3)]]), catalog)).toEqual([
    expect.stringContaining("a.ts:3: send builds a batch and is not listed"),
  ]);
  expect(judge([ui], new Map(), catalog)).toEqual([
    expect.stringContaining("a.ts: send builds no batch any more"),
  ]);
  expect(judge([ui], new Map([["a.ts", at(3)]]), catalog)).toEqual([]);
});

test("a listed declaration holds as many builders as its entries say", () => {
  const found = new Map([["a.ts", at(3, 9)]]);
  expect(judge([ui], found, catalog)).toEqual([
    expect.stringContaining("send holds 2 batch builder(s)"),
  ]);
  expect(judge([{ ...ui, count: 2 }], found, catalog)).toEqual([]);
  const core = { ...ui, kind: "core", function: "paged.transformItem" };
  expect(judge([ui, core], found, catalog)).toEqual([]);
  expect(judge([{ ...ui, count: 3 }], found, catalog)).toEqual([
    expect.stringContaining("lower its count"),
  ]);
});

test("a core entry agrees with the scripting catalog about its function", () => {
  const found = new Map([["a.ts", at(3)]]);
  const core = (more) => [
    { file: "a.ts", in: "send", kind: "core", why: "", ...more },
  ];
  const has = "paged.transformItem";
  const hasNot = "paged.align";
  expect(judge(core({ function: has }), found, catalog)).toEqual([]);
  expect(
    judge(core({ function: hasNot, missing: true }), found, catalog),
  ).toEqual([]);
  expect(judge(core({ function: hasNot }), found, catalog)).toEqual([
    expect.stringContaining("is not in the scripting catalog"),
  ]);
  expect(judge(core({ function: has, missing: true }), found, catalog)).toEqual(
    [expect.stringContaining("which the scripting catalog has now")],
  );
});

test("an entry says what it is and why", () => {
  const found = new Map([["a.ts", at(3)]]);
  const wrong = (more) => judge([{ ...ui, ...more }], found, catalog);
  expect(wrong({ why: "" })).toEqual([
    expect.stringContaining('a ui entry needs its "why"'),
  ]);
  expect(wrong({ kind: "undecided", why: undefined })).toEqual([
    expect.stringContaining('an undecided entry needs its "why"'),
  ]);
  expect(wrong({ kind: "core" })).toEqual([
    expect.stringContaining('a core entry names its "function"'),
  ]);
  expect(wrong({ kind: "glue" })).toEqual([
    expect.stringContaining('kind "glue" is none of'),
  ]);
});

test("the command exits 1 on an unlisted builder and 0 on a listed one", () => {
  const write = (file, text) => {
    mkdirSync(dirname(join(scratch, file)), { recursive: true });
    writeFileSync(join(scratch, file), text);
  };
  const run = () =>
    spawnSync(process.execPath, [SCRIPT, "--root", scratch], {
      encoding: "utf8",
    });
  spawnSync("git", ["init", "-q"], { cwd: scratch });
  write(CATALOG, JSON.stringify({ hostFunctions: [{ name: "paged.set" }] }));
  write(LIST, JSON.stringify({ builders: [] }));
  write(
    "apps/a/src/send.ts",
    'export const send = () => ({ op: "batch", args: { ops: [] } });\n',
  );
  const refused = run();
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain("apps/a/src/send.ts:1: send builds a batch");
  write(
    LIST,
    JSON.stringify({ builders: [{ ...ui, file: "apps/a/src/send.ts" }] }),
  );
  const taken = run();
  expect(taken.stderr).toBe("");
  expect(taken.status).toBe(0);
});
