#!/usr/bin/env node
// verify-tarballs.mjs refuses a tarball without its third-party notices.
//
//   node tooling/release/verify-tarballs.selftest.mjs
//
// @paged-media/paged and @paged-media/viewer ship engine wasm, linked from
// several hundred crates of other authors, and the notices of those crates
// travel with it (THIRD-PARTY-NOTICES.md, written by each package's build).
// A build that stops writing the file would still pack: this proves the
// release's check catches it. It packs stand-ins of the two packages from
// their committed manifests (every file `files` and the entry points name,
// as a stub; a wasm module of a few bytes), and runs verify-tarballs.mjs on:
//
//   - the complete stand-in: passes;
//   - the stand-in without THIRD-PARTY-NOTICES.md: fails, naming the file;
//   - the stand-in with an empty THIRD-PARTY-NOTICES.md: fails;
//
// and it holds each manifest's `files` to naming the notices.
//
// Plain Node and tar; no build, no cargo, nothing installed. Exit 1 on a
// failure. Run by the nightly release dry run
// (.github/workflows/release-dry-run.yml).

import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const VERSION = "0.0.0-selftest";
const NOTICES = "THIRD-PARTY-NOTICES.md";

const GENERATED = [
  "# Third-party notices",
  "",
  "## Crates (1)",
  "",
  "| Crate | Version | Licence | Source |",
  "| --- | --- | --- | --- |",
  "| stand-in | 1.0.0 | MIT | https://example.invalid/stand-in |",
  "",
  "## Licence texts",
  "",
  "### LICENSE: stand-in 1.0.0",
  "",
].join("\n");

// A wasm module with one export, `viewersession_new`: the viewer subset
// audit reads the session wasm's exports.
const name = Buffer.from("viewersession_new");
const SESSION_WASM = Buffer.concat([
  Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), // header
  Buffer.from([0x01, 0x04, 0x01, 0x60, 0x00, 0x00]), // one type: () -> ()
  Buffer.from([0x03, 0x02, 0x01, 0x00]), // one function of it
  Buffer.from([0x07, name.length + 4, 0x01, name.length]), // one export
  name,
  Buffer.from([0x00, 0x00]),
  Buffer.from([0x0a, 0x04, 0x01, 0x02, 0x00, 0x0b]), // its empty body
]);

const PACKAGES = [
  { name: "@paged-media/paged", dir: "packages/paged" },
  { name: "@paged-media/viewer", dir: "engine/core/web/idml-viewer" },
];

function targets(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object")
    for (const x of Object.values(v)) targets(x, out);
  return out;
}

/** What the stand-in holds at `file`. */
function content(file) {
  if (file === NOTICES) return GENERATED;
  if (file === "wasm/paged_sdk_bg.wasm") return SESSION_WASM;
  if (file === "dist/paged.js") return "#!/usr/bin/env node\n";
  return "";
}

/** A tarball of the package's stand-in; `notices` is "generated", "empty" or "absent". */
function pack(scratch, p, notices) {
  const manifest = JSON.parse(
    readFileSync(join(REPO, p.dir, "package.json"), "utf8"),
  );
  manifest.version = VERSION;
  // What tooling/js/pack.mjs leaves out of a packed manifest.
  delete manifest.devDependencies;
  delete manifest.scripts;
  const files = new Set([
    "LICENSE",
    "LICENSE.md",
    manifest.main,
    manifest.types,
    ...Object.values(manifest.bin ?? {}),
    ...targets(manifest.exports),
    // An entry of `files` that names a directory holds the entry points above.
    ...manifest.files.filter((f) => /\.[a-z]+$/i.test(f)),
  ]);
  files.delete("./package.json");
  if (notices === "absent") files.delete(NOTICES);
  const stem = `${p.name.split("/")[1]}-${notices}`;
  const root = join(scratch, stem, "package");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest, null, 2));
  for (const f of files) {
    const at = join(root, f);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, notices === "empty" && f === NOTICES ? "" : content(f));
  }
  const tgz = join(scratch, `${stem}.tgz`);
  execFileSync("tar", ["-czf", tgz, "-C", join(scratch, stem), "package"]);
  return tgz;
}

function verify(tgz) {
  const run = spawnSync(
    process.execPath,
    [join(HERE, "verify-tarballs.mjs"), VERSION, tgz],
    { encoding: "utf8" },
  );
  return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
}

const failures = [];
const scratch = mkdtempSync(join(tmpdir(), "verify-tarballs-selftest-"));
try {
  for (const p of PACKAGES) {
    const listed = JSON.parse(
      readFileSync(join(REPO, p.dir, "package.json"), "utf8"),
    ).files.includes(NOTICES);
    if (!listed)
      failures.push(
        `${p.name}: package.json \`files\` does not name ${NOTICES}`,
      );

    const whole = verify(pack(scratch, p, "generated"));
    if (whole.status !== 0)
      failures.push(
        `${p.name}: the complete stand-in was refused:\n${whole.output}`,
      );

    const cases = [
      ["absent", `: ${NOTICES} is missing`],
      ["empty", `: ${NOTICES} is not the generated notices`],
    ];
    for (const [notices, message] of cases) {
      const run = verify(pack(scratch, p, notices));
      if (run.status !== 1 || !run.output.includes(message))
        failures.push(
          `${p.name}: a tarball with ${NOTICES} ${notices} was not refused for it (exit ${run.status}):\n${run.output}`,
        );
      else console.log(`${p.name}: ${NOTICES} ${notices} — refused`);
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (failures.length) {
  for (const f of failures) console.error(`verify-tarballs selftest: ${f}`);
  process.exit(1);
}
console.log(
  `verify-tarballs selftest OK — ${PACKAGES.length} packages, the notices checks fire`,
);
