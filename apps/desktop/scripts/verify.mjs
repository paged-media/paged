#!/usr/bin/env bun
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

// What a packaged Paged.app must be, checked on the app or on its ZIP. One
// checker for scripts/package.mjs (right after packaging) and for the verify
// jobs of .github/workflows/desktop-macos.yml (on Apple silicon and Intel,
// on the ZIP the release attaches).
//
//   bun scripts/verify.mjs <Paged.app | Paged-mac-*.zip> --version=<X.Y.Z>
//       [--arch=universal|arm64|x64] [--signed [--team=<team id>]] [--notarized]
//       [--notices] [--run]
//
// - the app's version (Info.plist) and `paged --version` are the release's;
// - the licences are in Contents/Resources (with --notices, the
//   THIRD-PARTY-NOTICES.md of scripts/third-party.mjs too);
// - both executables carry the architectures of --arch (universal: both);
// - the signature holds (`codesign --verify --deep --strict`); with
//   --signed it is a Developer ID one with the hardened runtime (of the team
//   --team names, when given), and with
//   --notarized the ticket is stapled and Gatekeeper accepts the app;
// - with --run, the app's `paged` makes, exports and renders a document,
//   the smoke of .github/workflows/paged-binaries.yml, and the app passes
//   its own --smoke (src/smoke.ts).

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const option = (name) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name) => args.includes(`--${name}`);
const target = args.find((a) => !a.startsWith("--"));
const version = option("version");
const arch = option("arch") ?? "universal";
if (!target || !version) {
  console.error(
    "usage: verify.mjs <Paged.app | zip> --version=<X.Y.Z> [--arch=…] [--signed [--team=…]] [--notarized] [--notices] [--run]",
  );
  process.exit(2);
}

const EXPECTED_ARCHS = {
  universal: "arm64 x86_64",
  arm64: "arm64",
  x64: "x86_64",
}[arch];
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};
// Every command has a deadline: a check that hangs fails, it does not stall
// the job. The first start of a new executable includes the system's
// malware scan of it, so the deadline is generous.
const run = (cmd, argv, timeout = 300_000) => {
  const r = spawnSync(cmd, argv, { encoding: "utf8", timeout });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  if (r.error)
    return {
      status: null,
      out: `${out} (${r.error.code === "ETIMEDOUT" ? `no answer in ${timeout / 1000} s` : r.error.message})`.trim(),
    };
  return { status: r.status, out };
};

let scratch;
let app = target;
if (target.endsWith(".zip")) {
  scratch = mkdtempSync(join(tmpdir(), "paged-verify-"));
  // ditto keeps what a person's unzip keeps: the bundle, its symlinks, its
  // extended attributes.
  execFileSync("ditto", ["-x", "-k", target, scratch]);
  app = join(scratch, "Paged.app");
}

try {
  check(
    existsSync(join(app, "Contents/Info.plist")),
    `${app} is an app bundle`,
  );
  const plist = (key) =>
    run("plutil", ["-extract", key, "raw", join(app, "Contents/Info.plist")])
      .out;
  check(
    plist("CFBundleShortVersionString") === version,
    `Info.plist version is ${version} (${plist("CFBundleShortVersionString")})`,
  );
  check(
    plist("CFBundleIdentifier") === "media.paged.paged",
    `bundle identifier (${plist("CFBundleIdentifier")})`,
  );

  const main = join(app, "Contents/MacOS/Paged");
  const helper = join(app, "Contents/Helpers/paged");
  for (const exe of [main, helper]) {
    const archs = run("lipo", ["-archs", exe])
      .out.split(/\s+/)
      .sort()
      .join(" ");
    check(
      archs === EXPECTED_ARCHS,
      `${exe.slice(app.length + 1)}: ${archs || "missing"} (want ${EXPECTED_ARCHS})`,
    );
  }
  const reported = run(helper, ["--version"]).out;
  check(
    reported === `paged ${version}`,
    `Helpers/paged --version says "${reported}"`,
  );

  const asar = join(app, "Contents/Resources/app.asar");
  check(existsSync(asar), "the main process is in app.asar");
  check(
    existsSync(join(app, "Contents/Resources/editor/index.html")),
    "the editor's build is in Resources/editor",
  );
  check(
    existsSync(join(app, "Contents/Resources/editor/_headers")),
    "the editor's _headers came along",
  );
  const licences = [
    "LICENSE.md",
    "LICENSE.electron.txt",
    "LICENSES.chromium.html",
    ...(flag("notices") ? ["THIRD-PARTY-NOTICES.md"] : []),
  ];
  for (const file of licences)
    check(
      existsSync(join(app, "Contents/Resources", file)),
      `Contents/Resources/${file}`,
    );

  const deep = run("codesign", [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    app,
  ]);
  check(
    deep.status === 0,
    `codesign --verify --deep --strict${deep.status === 0 ? "" : `: ${deep.out}`}`,
  );
  if (flag("signed")) {
    const team = option("team");
    for (const exe of [app, helper]) {
      const name = exe === app ? "the app" : "Helpers/paged";
      const info = run("codesign", ["-dvv", exe]).out;
      check(
        /Authority=Developer ID Application:/.test(info),
        `${name} is signed with a Developer ID`,
      );
      check(/flags=.*runtime/.test(info), `${name} has the hardened runtime`);
      if (team)
        check(
          new RegExp(`^TeamIdentifier=${team}$`, "m").test(info),
          `${name} is signed by team ${team}`,
        );
    }
  }
  if (flag("notarized")) {
    const staple = run("xcrun", ["stapler", "validate", app]);
    check(
      staple.status === 0,
      `the notarization ticket is stapled${staple.status === 0 ? "" : `: ${staple.out}`}`,
    );
    const gate = run("spctl", [
      "--assess",
      "--type",
      "execute",
      "--verbose=2",
      app,
    ]);
    check(
      gate.status === 0 && /Notarized Developer ID/.test(gate.out),
      `Gatekeeper accepts it: ${gate.out}`,
    );
  }

  if (flag("run")) {
    const work = mkdtempSync(join(tmpdir(), "paged-verify-run-"));
    try {
      const doc = join(work, "smoke.paged");
      const steps = [
        ["new", "--size", "a4", "-o", doc],
        ["export", doc, "--format", "pdf", "-o", join(work, "smoke.pdf")],
        ["render", doc, "-o", join(work, "smoke.png")],
      ];
      for (const step of steps) {
        const r = run(helper, step);
        check(
          r.status === 0,
          `paged ${step[0]}${r.status === 0 ? "" : `: ${r.out}`}`,
        );
      }
      const pdf = existsSync(join(work, "smoke.pdf"))
        ? readFileSync(join(work, "smoke.pdf")).subarray(0, 5).toString()
        : "";
      check(pdf === "%PDF-", "the export is a PDF");
      const report = join(work, "smoke.json");
      const smoke = spawnSync(main, [`--smoke=${report}`], {
        encoding: "utf8",
        timeout: 240_000,
      });
      const result = existsSync(report)
        ? JSON.parse(readFileSync(report, "utf8"))
        : undefined;
      check(
        smoke.status === 0 && result?.ok === true,
        `the app's smoke: ${result ? JSON.stringify(result) : `no report (status ${smoke.status})`}`,
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
} finally {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nevery check passed");
