import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "check-workspace-deps.mjs",
);
const scratch = mkdtempSync(join(tmpdir(), "workspace-deps-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let trees = 0;

/** A git tree with two workspace packages; `app` depends on `lib` by `spec`,
 *  and the lockfile resolves `lib` as `locked`. */
function tree({ spec = "workspace:*", locked = "@x/lib@workspace:lib" } = {}) {
  const root = join(scratch, `tree-${trees++}`);
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write("package.json", JSON.stringify({ name: "root", workspaces: ["*"] }));
  write("lib/package.json", JSON.stringify({ name: "@x/lib" }));
  write(
    "app/package.json",
    JSON.stringify({
      name: "@x/app",
      dependencies: { "@x/lib": spec, react: "19.2.0" },
    }),
  );
  write(
    "bun.lock",
    `{\n  "packages": {\n    "@x/lib": ["${locked}"],\n    "react": ["react@19.2.0", "", {}, "sha512-x"],\n  }\n}\n`,
  );
  const git = (...args) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  expect(git("add", "-A").status).toBe(0);
  return root;
}

const run = (root) => {
  const r = spawnSync(process.execPath, [SCRIPT, "--root", root], {
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

test("workspace packages linked through the workspace pass", () => {
  const r = run(tree());
  expect(r.code).toBe(0);
  expect(r.out).toContain("3 manifests");
});

test("a workspace package depended on by version fails", () => {
  const r = run(tree({ spec: "^1.2.3" }));
  expect(r.code).toBe(1);
  expect(r.out).toContain(
    'app/package.json: dependencies.@x/lib is "^1.2.3", not a workspace: specifier',
  );
});

test("a lockfile that resolves a workspace package from the registry fails", () => {
  const r = run(tree({ locked: "@x/lib@1.2.3" }));
  expect(r.code).toBe(1);
  expect(r.out).toContain(
    "bun.lock: @x/lib@1.2.3 resolves a workspace package from the registry",
  );
});
