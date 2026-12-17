import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "single-owner.mjs",
);
const scratch = mkdtempSync(join(tmpdir(), "single-owner-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// The capability's mark is assembled, so this file holds no copy of it.
const MARK = ["TABLE", "OF", "THE", "OWNER"].join("_");
let trees = 0;

/** A git tree with one rule (`rule` added to it), an owner, and the given
 *  other files. */
function tree(files, baseline = [], rule = {}) {
  const root = join(scratch, `tree-${trees++}`);
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write(
    "tooling/single-owner.json",
    JSON.stringify({
      rules: [
        {
          name: "the-table",
          description: "use owner/table.rs",
          owner: ["owner/"],
          patterns: [MARK],
          extensions: [".rs"],
          baseline,
          ...rule,
        },
      ],
    }),
  );
  write("owner/table.rs", `const ${MARK}: u8 = 1;\n`);
  for (const [path, text] of Object.entries(files)) write(path, text);
  const git = (...args) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  expect(git("add", "-A").status).toBe(0);
  return root;
}

const run = (root, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], {
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

test("the owner alone holds the capability: the check passes", () => {
  const r = run(tree({ "other/lib.rs": "fn unrelated() {}\n" }));
  expect(r.code).toBe(0);
  expect(r.out).toContain("0 baseline copies");
});

test("a new copy outside the owner fails and names the file", () => {
  const r = run(tree({ "other/lib.rs": `const ${MARK}: u8 = 1;\n` }));
  expect(r.code).toBe(1);
  expect(r.out).toContain("the-table: a new copy in other/lib.rs");
});

test("a copy in the baseline passes; one more does not", () => {
  const copy = `const ${MARK}: u8 = 1;\n`;
  expect(run(tree({ "old/lib.rs": copy }, ["old/lib.rs"])).code).toBe(0);
  const r = run(
    tree({ "old/lib.rs": copy, "new/lib.rs": copy }, ["old/lib.rs"]),
  );
  expect(r.code).toBe(1);
  expect(r.out).toContain("new/lib.rs");
  expect(r.out).not.toContain("a new copy in old/lib.rs");
});

test("a baseline entry whose copy is gone fails until --write removes it", () => {
  const root = tree({ "old/lib.rs": "fn moved_to_the_owner() {}\n" }, [
    "old/lib.rs",
  ]);
  const stale = run(root);
  expect(stale.code).toBe(1);
  expect(stale.out).toContain("no longer holds a copy");
  expect(run(root, "--write").code).toBe(0);
  const config = JSON.parse(
    readFileSync(join(root, "tooling/single-owner.json"), "utf8"),
  );
  expect(config.rules[0].baseline).toEqual([]);
  expect(run(root).code).toBe(0);
});

test("a file of another extension, or under a skipped directory, is no copy", () => {
  const copy = `const ${MARK} = 1;\n`;
  expect(
    run(tree({ "other/lib.ts": copy, "other/fixtures/a.rs": copy })).code,
  ).toBe(0);
});

test("with paths, a file outside the named directories is no copy; one inside is", () => {
  const copy = `const ${MARK}: u8 = 1;\n`;
  const paths = { paths: ["owner/", "app/*/src/"] };
  expect(
    run(
      tree(
        {
          "app/one/test/lib.rs": copy,
          "app/one/tools/src/lib.rs": copy,
          "other/lib.rs": copy,
        },
        [],
        paths,
      ),
    ).code,
  ).toBe(0);
  const r = run(tree({ "app/one/src/deep/lib.rs": copy }, [], paths));
  expect(r.code).toBe(1);
  expect(r.out).toContain("the-table: a new copy in app/one/src/deep/lib.rs");
});
