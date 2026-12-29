#!/usr/bin/env node
// verify-tarballs.mjs refuses a tarball without its third-party notices, and
// a platform package whose binary is not the one its platform runs.
//
//   node tooling/release/verify-tarballs.selftest.mjs
//
// @paged-media/paged and @paged-media/viewer ship engine wasm, and the five
// platform packages the native `paged` (PM-0021), each linked from several
// hundred crates of other authors, and the notices of those crates travel
// with it (THIRD-PARTY-NOTICES.md, written by each package's build). A build
// that stops writing the file would still pack: this proves the release's
// check catches it. It packs stand-ins of the seven packages from their
// committed manifests (every file `files` and the entry points name, as a
// stub; a wasm module of a few bytes; a binary that is only the header its
// platform's loader reads), with what tooling/js/pack.mjs does to a manifest
// (workspace: resolved, publishConfig's os and cpu moved up), and runs
// verify-tarballs.mjs on:
//
//   - the complete stand-in: passes;
//   - the stand-in without THIRD-PARTY-NOTICES.md: fails, naming the file;
//   - the stand-in with an empty THIRD-PARTY-NOTICES.md: fails;
//
// and, for the platform packages, on a binary of another architecture, a
// Linux binary that needs an interpreter, a macOS one that loads a library
// from Homebrew, a Windows one that imports the Visual C++ runtime, and a
// binary without its executable bit: each fails, naming the binary. It holds
// each manifest's `files` to naming the notices.
//
// Plain Node and tar; no build, no cargo, nothing installed. Exit 1 on a
// failure. Run by the repository hygiene job (.github/workflows/fmt.yml) and
// the nightly release dry run (.github/workflows/release-dry-run.yml).

import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PLATFORMS,
  platformDir,
  platformPackage,
} from "../../packages/paged/scripts/platforms.mjs";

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

/** A Mach-O header with one LC_LOAD_DYLIB of `lib`. */
function machO(cpu, lib = "/usr/lib/libSystem.B.dylib") {
  const name = Buffer.from(`${lib}\0`);
  const cmdsize = 24 + Math.ceil(name.length / 8) * 8;
  const b = Buffer.alloc(32 + cmdsize);
  b.writeUInt32LE(0xfeedfacf, 0);
  b.writeUInt32LE(cpu, 4);
  b.writeUInt32LE(2, 12); // MH_EXECUTE
  b.writeUInt32LE(1, 16); // one load command
  b.writeUInt32LE(cmdsize, 20);
  b.writeUInt32LE(0xc, 32); // LC_LOAD_DYLIB
  b.writeUInt32LE(cmdsize, 36);
  b.writeUInt32LE(24, 40); // the name's offset in the command
  name.copy(b, 56);
  return b;
}

/** An ELF64 header with one program header: PT_LOAD, or PT_INTERP. */
function elf(machine, interpreter = false) {
  const b = Buffer.alloc(64 + 56);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(b, 0);
  b.writeUInt16LE(3, 16); // ET_DYN (static-pie)
  b.writeUInt16LE(machine, 18);
  b.writeUInt32LE(1, 20);
  b.writeBigUInt64LE(64n, 32); // e_phoff
  b.writeUInt16LE(64, 52);
  b.writeUInt16LE(56, 54); // e_phentsize
  b.writeUInt16LE(1, 56); // e_phnum
  b.writeUInt32LE(interpreter ? 3 : 1, 64);
  return b;
}

/** A PE header, importing the Visual C++ runtime or not. */
function pe(machine, vcruntime = false) {
  const b = Buffer.alloc(0x80 + 24);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(0x80, 0x3c);
  b.writeUInt32LE(0x00004550, 0x80);
  b.writeUInt16LE(machine, 0x84);
  return vcruntime ? Buffer.concat([b, Buffer.from("VCRUNTIME140.dll\0")]) : b;
}

/** The header of each format a row names. */
const HEADER = {
  "mach-o arm64": () => machO(0x0100000c),
  "mach-o x86_64": () => machO(0x01000007),
  "elf aarch64 static": () => elf(0xb7),
  "elf x86_64 static": () => elf(0x3e),
  "pe x86_64": () => pe(0x8664),
};

/** What each platform package's binary must not be, and the stand-in. */
const BAD_BINARY = {
  "darwin-arm64": [
    ["of another architecture", () => machO(0x01000007)],
    [
      "loading Homebrew's lcms2",
      () =>
        machO(0x0100000c, "/opt/homebrew/opt/little-cms2/lib/liblcms2.2.dylib"),
    ],
  ],
  "darwin-x64": [["of another architecture", () => machO(0x0100000c)]],
  "linux-arm64": [["of another architecture", () => elf(0x3e)]],
  "linux-x64": [
    ["of another architecture", () => elf(0xb7)],
    ["with an interpreter", () => elf(0x3e, true)],
  ],
  "win32-x64": [
    ["of another architecture", () => pe(0xaa64)],
    ["importing VCRUNTIME140.dll", () => pe(0x8664, true)],
  ],
};

const PACKAGES = [
  { name: "@paged-media/paged", dir: "packages/paged" },
  { name: "@paged-media/viewer", dir: "engine/core/web/idml-viewer" },
  ...PLATFORMS.map((p) => ({
    name: platformPackage(p.key),
    dir: platformDir(p.key),
    platform: p,
  })),
];

function targets(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object")
    for (const x of Object.values(v)) targets(x, out);
  return out;
}

/** What the stand-in holds at `file`. */
function content(p, file, binary) {
  if (file === NOTICES) return GENERATED;
  if (file === "wasm/paged_sdk_bg.wasm") return SESSION_WASM;
  if (p.platform && file === p.platform.binary)
    return binary ?? HEADER[p.platform.format]();
  if (file === "bin/paged.js") return `${SHEBANG}import "./native.js";\n`;
  if (/\.(js|mjs)$/.test(file) && file.startsWith("bin/")) return SHEBANG;
  if (file === "dist/paged-node.js") return SHEBANG;
  return "";
}
const SHEBANG = "#!/usr/bin/env node\n";

/** A tarball of the package's stand-in. `notices` is "generated", "empty" or
 *  "absent"; `binary` replaces a platform package's binary, `mode` its file
 *  mode; `without` is a file left out. */
function pack(
  scratch,
  p,
  notices,
  { binary, mode = 0o755, without, tag = "" } = {},
) {
  const manifest = JSON.parse(
    readFileSync(join(REPO, p.dir, "package.json"), "utf8"),
  );
  manifest.version = VERSION;
  // What tooling/js/pack.mjs and `bun pm pack` do to a packed manifest.
  delete manifest.devDependencies;
  delete manifest.scripts;
  for (const field of ["dependencies", "optionalDependencies"])
    for (const [dep, spec] of Object.entries(manifest[field] ?? {}))
      if (spec.startsWith("workspace:")) manifest[field][dep] = VERSION;
  for (const key of ["os", "cpu"])
    if (manifest.publishConfig?.[key]) {
      manifest[key] = manifest.publishConfig[key];
      delete manifest.publishConfig[key];
    }
  const files = new Set([
    "LICENSE",
    "LICENSE.md",
    manifest.main,
    manifest.types,
    ...Object.values(manifest.bin ?? {}),
    ...targets(manifest.exports),
    // An entry of `files` that names a directory holds the entry points above.
    ...manifest.files.filter((f) => /\.[a-z]+$/i.test(f)),
    ...(p.platform ? [p.platform.binary] : []),
  ]);
  files.delete(undefined);
  files.delete("./package.json");
  if (notices === "absent") files.delete(NOTICES);
  files.delete(without);
  const stem = `${p.name.split("/")[1]}-${notices}${tag}`;
  const root = join(scratch, stem, "package");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest, null, 2));
  for (const f of files) {
    const at = join(root, f);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(
      at,
      notices === "empty" && f === NOTICES ? "" : content(p, f, binary),
    );
    if (p.platform && f === p.platform.binary) chmodSync(at, mode);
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

/** `tgz` must be refused, with `message` among the reasons. */
function refused(failures, what, tgz, message) {
  const run = verify(tgz);
  if (run.status !== 1 || !run.output.includes(message))
    failures.push(
      `${what} was not refused for it (exit ${run.status}):\n${run.output}`,
    );
  else console.log(`${what} — refused`);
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
    for (const [notices, message] of cases)
      refused(
        failures,
        `${p.name}: a tarball with ${NOTICES} ${notices}`,
        pack(scratch, p, notices),
        message,
      );

    if (p.name === "@paged-media/paged")
      refused(
        failures,
        `${p.name}: a launcher without the file it imports`,
        pack(scratch, p, "generated", {
          without: "bin/native.js",
          tag: "-lookup",
        }),
        "the paged bin imports bin/native.js, which is missing",
      );

    if (!p.platform) continue;
    const bin = p.platform.binary;
    for (const [i, [what, header]] of BAD_BINARY[p.platform.key].entries())
      refused(
        failures,
        `${p.name}: a binary ${what}`,
        pack(scratch, p, "generated", { binary: header(), tag: `-bad${i}` }),
        `${bin} is "`,
      );
    if (p.platform.os !== "win32")
      refused(
        failures,
        `${p.name}: a binary without its executable bit`,
        pack(scratch, p, "generated", { mode: 0o644, tag: "-mode" }),
        `${bin} is not executable`,
      );
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (failures.length) {
  for (const f of failures) console.error(`verify-tarballs selftest: ${f}`);
  process.exit(1);
}
console.log(
  `verify-tarballs selftest OK — ${PACKAGES.length} packages, the notices and binary checks fire`,
);
