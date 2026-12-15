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

// THIRD-PARTY-NOTICES.md of Paged for macOS (docs/adr/PM-0024), in
// Contents/Resources beside Electron's own LICENSE and LICENSES.chromium.html:
//
//   bun scripts/third-party.mjs --editor=<the editor's dist> --out=<file> [--version=<X.Y.Z>]
//
// Run where the editor was built, right after its build: the source maps of
// every chunk (workers included) name the modules each chunk inlines, and
// they resolve into this checkout. It needs cargo (the crate walk).
//
// 1. The editor's bundled data and fonts: apps/editor/NOTICE, as it stands.
// 2. PDFium (the publish module's prebuilt PDF reader): its licence texts.
// 3. The npm packages the editor's chunks inline (from their source maps)
//    and the main process inlines (scripts/build.mjs's inputs), written by
//    tooling/js/npm-notices.mjs, the writer of every bundle the repository
//    ships.
// 4. The Rust crates of the engine's wasm, of every module's wasm (the crates
//    each modules/<m>/scripts/build-wasm.sh builds) and of the native
//    `paged` for both Mac targets: packages/paged/scripts/third-party-notices.mjs.
//
// Every .wasm in the build must be one of those, or the script stops: a new
// binary in the app gets its notices before it ships.

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  demote,
  fenced,
  npmNotices,
  npmPackages,
} from "../../../tooling/js/npm-notices.mjs";
import { buildMain } from "./build.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(ROOT, "..", "..");
const CRATE_NOTICES = join(
  REPO,
  "packages/paged/scripts/third-party-notices.mjs",
);
const PDFIUM_LICENSES = join(
  REPO,
  "modules/publish/packages/pdf-bundle/bin/PDFIUM-LICENSES.txt",
);

const args = process.argv.slice(2);
const option = (name) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (message) => {
  console.error(`notices: ${message}`);
  process.exit(1);
};
const editor = option("editor") && resolve(option("editor"));
const outFile = option("out") && resolve(option("out"));
const version = option("version") ?? "";
if (!editor || !existsSync(join(editor, "index.html")))
  fail("--editor=<the editor's dist> is required");
if (!outFile) fail("--out=<file> is required");

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
const built = files(editor);

// The module crates, from the module builds themselves.
const modules = readdirSync(join(REPO, "modules"))
  .filter((m) => existsSync(join(REPO, "modules", m, "scripts/build-wasm.sh")))
  .map((m) => {
    const script = readFileSync(
      join(REPO, "modules", m, "scripts/build-wasm.sh"),
      "utf8",
    )
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const arg = (name) =>
      script.match(new RegExp(`--${name}\\s+([^\\s\\\\]+)`))?.[1];
    const crateDir = arg("crate-dir");
    const crate =
      arg("package") ??
      readFileSync(
        join(REPO, "modules", m, crateDir, "Cargo.toml"),
        "utf8",
      ).match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    if (!crate) fail(`modules/${m}/scripts/build-wasm.sh names no crate`);
    // Every feature any of its modes builds with: the list may name more
    // than one mode links, never fewer.
    const features = [...script.matchAll(/--features\s+([\w,+-]+)/g)].flatMap(
      (f) => f[1].split(/[,+]/),
    );
    return {
      module: m,
      crate,
      features,
      stem: `${arg("out-name") ?? arg("artifact")}_bg`,
      // A module outside engine/core's workspace (web) is its own.
      workspace: crateDir ? `modules/${m}/${crateDir}` : undefined,
    };
  });

// Every wasm in the build is named here.
const ENGINE_STEMS = [
  "paged_canvas_wasm_bg",
  "paged_introspect_wasm_bg",
  "paged_repo_wasm_bg",
];
const NPM_WASM = [{ prefix: "ort-wasm", package: "onnxruntime-web" }];
// A built name is the stem, or the stem, a dash and Vite's content hash
// (base64url, so the hash may hold a dash itself): the stem is matched as a
// prefix, never by parsing the hash.
const isStem = (name, stem) => name === stem || name.startsWith(`${stem}-`);

// 3. npm: the editor's chunks, from their maps; the main process, from its inputs.
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
const editorInputs = built
  .filter((f) => f.endsWith(".map"))
  .flatMap((map) => {
    const { sources = [], sourceRoot = "" } = JSON.parse(
      readFileSync(map, "utf8"),
    );
    return sources
      .filter((s) => s && !s.startsWith("\0") && s.includes("node_modules/"))
      .map((s) => real(resolve(dirname(map), sourceRoot, s)));
  })
  // A workspace package reached through a link is the repository's own.
  .filter((p) => p.includes("/node_modules/"));
if (!built.some((f) => f.endsWith(".map")))
  fail(
    `${editor} has no source maps: run this on the build, before the maps are left out`,
  );
const editorPackages = npmPackages(editorInputs);
const mainPackages = npmPackages(
  (await buildMain()).map(real).filter((p) => p.includes("/node_modules/")),
);

const STEMS = [...ENGINE_STEMS, ...modules.map((m) => m.stem), "pdfium.esm"];
const unnamed = built
  .filter((f) => f.endsWith(".wasm"))
  .map((f) => basename(f, ".wasm"))
  .filter(
    (name) =>
      !STEMS.some((stem) => isStem(name, stem)) &&
      !NPM_WASM.some(
        (w) =>
          name.startsWith(w.prefix) &&
          editorPackages.some((p) => p.name === w.package),
      ),
  );
if (unnamed.length)
  fail(
    `the build has wasm these notices do not name: ${[...new Set(unnamed)].join(", ")}`,
  );

// 4. The Rust crates.
const scratch = mkdtempSync(join(tmpdir(), "paged-notices-"));
const crates = (name, { crate = [], target, workspace, title, intro }) => {
  const file = join(scratch, `${name}.md`);
  const argv = [
    CRATE_NOTICES,
    file,
    ...crate.map((c) => `--crate=${c}`),
    `--title=${title}`,
    `--intro=${intro}`,
  ];
  if (target) argv.push(`--target=${target}`);
  if (workspace) argv.push(`--workspace=${workspace}`);
  const r = spawnSync("bun", argv, { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) fail(`the crate walk for ${name} failed`);
  return readFileSync(file, "utf8");
};
const listFor = (target) => {
  const r = spawnSync(
    "bun",
    [CRATE_NOTICES, "--list", "--crate=paged-cli", `--target=${target}`],
    { encoding: "utf8" },
  );
  if (r.status !== 0)
    fail(`the crate list of paged-cli for ${target} failed: ${r.stderr}`);
  return r.stdout;
};
const GENERATED =
  "Generated by `apps/desktop/scripts/third-party.mjs` from the lockfiles when the app is built. The list is resolved for the whole Cargo workspace, so it may name a crate the binary does not link, never fewer.";
const rust = [];
rust.push(
  crates("engine", {
    title: "Rust crates: the engine (WebAssembly)",
    intro: `The engine's three WebAssembly modules (\`paged_canvas_wasm\`, \`paged_introspect_wasm\`, \`paged_repo_wasm\`) are built from these crates.\n\n${GENERATED}`,
  }),
);
const joined = modules.filter((m) => !m.workspace);
rust.push(
  crates("modules", {
    crate: joined.map((m) =>
      m.features.length ? `${m.crate}:${m.features.join("+")}` : m.crate,
    ),
    title: "Rust crates: the modules (WebAssembly)",
    intro: `The WebAssembly of the built-in modules ${joined.map((m) => `${m.module} (\`${m.crate}\`)`).join(", ")} is built from these crates.\n\n${GENERATED}`,
  }),
);
for (const m of modules.filter((x) => x.workspace)) {
  rust.push(
    crates(`module-${m.module}`, {
      crate: [
        m.features.length ? `${m.crate}:${m.features.join("+")}` : m.crate,
      ],
      workspace: m.workspace,
      title: `Rust crates: the ${m.module} module (WebAssembly)`,
      intro: `The ${m.module} module's WebAssembly (\`${m.crate}\`) is built from these crates.\n\n${GENERATED}`,
    }),
  );
}
const sameCli =
  listFor("aarch64-apple-darwin") === listFor("x86_64-apple-darwin");
for (const [target, arch] of sameCli
  ? [["aarch64-apple-darwin", "arm64 and x86_64"]]
  : [
      ["aarch64-apple-darwin", "arm64"],
      ["x86_64-apple-darwin", "x86_64"],
    ]) {
  rust.push(
    crates(`paged-${target}`, {
      crate: ["paged-cli"],
      target,
      title: `Rust crates: the native paged (${arch})`,
      intro: `\`Contents/Helpers/paged\`, the \`paged\` command line, is built from these crates.\n\n${GENERATED}`,
    }),
  );
}
rmSync(scratch, { recursive: true, force: true });

const notice = readFileSync(join(REPO, "apps/editor/NOTICE"), "utf8");
const doc = [
  `# Third-party notices: Paged for macOS${version ? ` ${version}` : ""}`,
  "",
  "Paged.app is Paged (AGPL-3.0-only OR LicenseRef-PMEL, `LICENSE.md` beside this file) with the work of others in it, each under its own licence:",
  "",
  "- **Electron**, with Chromium and Node.js: `LICENSE.electron.txt` and `LICENSES.chromium.html`, beside this file.",
  "- **The editor's bundled data and fonts**: the colour libraries, Inter and ONNX Runtime.",
  "- **PDFium**, the PDF reader of the publish module.",
  `- **JavaScript packages**: ${editorPackages.length} in the editor, ${mainPackages.length} in the app's main process.`,
  "- **Rust crates**: the engine's and the modules' WebAssembly, and the native `paged`.",
  "",
  "Generated by `apps/desktop/scripts/third-party.mjs` when the app is built: do not edit.",
  "",
  "## The editor's bundled data and fonts",
  "",
  fenced(notice.trim()),
  "",
  "## PDFium",
  "",
  "PDFium, the PDF library of the Chromium project, compiled to WebAssembly (`pdfium.esm.wasm`). Its licence texts:",
  "",
  fenced(readFileSync(PDFIUM_LICENSES, "utf8").trim()),
  "",
  demote(
    npmNotices(
      editorPackages,
      "The editor's JavaScript includes these packages, each under its own licence.",
      "JavaScript packages: the editor",
    ),
  ),
  demote(
    npmNotices(
      mainPackages,
      "The app's main process (`Contents/Resources/app.asar`) includes these packages, each under its own licence.",
      "JavaScript packages: the main process",
    ),
  ),
  ...rust.map(demote),
].join("\n");
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${doc.trimEnd()}\n`);
console.log(
  `notices: ${outFile} (${(doc.length / 1024).toFixed(0)} KiB; npm ${editorPackages.length} + ${mainPackages.length}; modules ${modules.map((m) => m.crate).join(", ")})`,
);
