import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "adr-numbers.mjs");
const scratch = mkdtempSync(join(tmpdir(), "adr-numbers-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// The collisions the check knows (its KNOWN map): number -> two components.
const KNOWN = [
  ...Array.from({ length: 10 }, (_, i) => [
    200 + i,
    "apps/editor",
    "engine/core",
  ]),
  ...[300, 301, ...Array.from({ length: 13 }, (_, i) => 303 + i)].map((n) => [
    n,
    "apps/editor",
    "platform/extensions",
  ]),
];
let trees = 0;

/** A git tree holding the known collisions and the given extra records. */
function tree(extra = [], known = KNOWN) {
  const root = join(scratch, `tree-${trees++}`);
  mkdirSync(root, { recursive: true });
  const record = (component, name) => {
    const dir = join(root, component, "docs/adr");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), "# A record\n");
  };
  for (const [n, a, b] of known) {
    record(a, `${n}-one.md`);
    record(b, `${n}-other.md`);
  }
  for (const [component, name] of extra) record(component, name);
  spawnSync("git", ["init", "-q"], { cwd: root });
  return root;
}

const run = (root, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], {
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

test("the known collisions and records in separate ranges pass", () => {
  const r = run(
    tree([
      ["apps/server", "950-a-decision.md"],
      ["modules/sheet", "400-another.md"],
      ["apps/server", "README.md"],
    ]),
  );
  expect(r.code).toBe(0);
  expect(r.out).toContain("25 known collisions");
  expect(r.out).toContain("no new one");
});

test("a number two components use fails and names both", () => {
  const r = run(
    tree([
      ["apps/server", "950-a-decision.md"],
      ["modules/sheet", "950-the-same-number.md"],
    ]),
  );
  expect(r.code).toBe(1);
  expect(r.out).toContain("950 is used by apps/server | modules/sheet");
});

test("a number one component uses for two records fails", () => {
  const r = run(
    tree([
      ["apps/server", "950-a-decision.md"],
      ["apps/server", "950-a-second-one.md"],
    ]),
  );
  expect(r.code).toBe(1);
  expect(r.out).toContain("950 names 2 records of apps/server");
});

test("a known number used by a third component is a new collision", () => {
  const r = run(tree([["modules/sheet", "200-late.md"]]));
  expect(r.code).toBe(1);
  expect(r.out).toContain("200 is used by");
});

test("a known collision that is resolved must leave the list", () => {
  const r = run(tree([], KNOWN.slice(1)));
  expect(r.code).toBe(1);
  expect(r.out).toContain("200 (apps/editor | engine/core) no longer collides");
});

test("a tree with no record fails: the path pattern would be out of date", () => {
  const r = run(tree([], []));
  expect(r.code).toBe(1);
  expect(r.out).toContain("no component record found");
});
