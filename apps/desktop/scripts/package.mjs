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

// Paged.app and its ZIP (docs/adr/PM-0024), on macOS:
//
//   bun scripts/package.mjs --editor=<dist> --cli-arm64=<paged> --cli-x64=<paged>
//       --version=<X.Y.Z> [--arch=universal|arm64|x64] [--update-feed=public|<url>]
//       [--sign=<Developer ID Application identity> [--keychain=<path>] [--team=<id>]]
//       [--notarize] [--notices=<THIRD-PARTY-NOTICES.md of scripts/third-party.mjs>]
//       [--out=<dir>]
//
// 1. The editor's production build (`bun run --filter paged-canvas build`,
//    never the playground's demo build) is staged without its source maps;
//    a file of a type src/serve.ts does not name stops the build.
// 2. Each native `paged` (paged-cli-darwin-<arch> of paged-binaries.yml) must
//    be the single-architecture Mach-O its platform row names
//    (packages/paged/scripts/platforms.mjs).
// 3. The main process is bundled (scripts/build.mjs, with the update feed).
// 4. @electron/packager builds the app: the bundle in app.asar, the editor
//    in Resources/editor, the platform's `paged` in Contents/Helpers, the
//    fuses set; for universal, one app per architecture merged by
//    @electron/universal, which lipo-merges the two `paged` into one.
// 5. With --sign: Developer ID, hardened runtime (nested code first, which
//    @electron/osx-sign orders); with --notarize: notarytool with the App
//    Store Connect key of APPLE_API_KEY_PATH, APPLE_API_KEY_ID and
//    APPLE_API_ISSUER, and the ticket stapled. Without --sign the app is
//    signed ad hoc, which Apple silicon requires to run it at all.
//    The app's LICENSE.md, Electron's LICENSE (as LICENSE.electron.txt) and
//    LICENSES.chromium.html, and with --notices the THIRD-PARTY-NOTICES.md of
//    everything else in it, go to Contents/Resources. A signed build needs
//    --notices: a release never ships without them.
// 6. scripts/verify.mjs checks the app, then `ditto` writes
//    Paged-mac-<arch>.zip (the name update.electronjs.org matches:
//    `-mac` and `-universal`).

import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { flipFuses, FuseV1Options, FuseVersion } from "@electron/fuses";
import { packager } from "@electron/packager";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(ROOT, "../..");
const { MIME } = await import(pathToFileURL(join(ROOT, "src/serve.ts")).href);
const { APP_BUNDLE_ID, PRODUCT_NAME } = await import(
  pathToFileURL(join(ROOT, "src/identity.ts")).href
);
const { PLATFORMS, binaryFormat } = await import(
  pathToFileURL(join(REPO, "packages/paged/scripts/platforms.mjs")).href
);

const args = process.argv.slice(2);
const option = (name) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (message) => {
  console.error(`package: ${message}`);
  process.exit(1);
};

const arch = option("arch") ?? "universal";
const version = option("version");
const editor = option("editor") && resolve(option("editor"));
const out = resolve(option("out") ?? join(ROOT, "out"));
const feed = option("update-feed") ?? "";
const identity = option("sign");
const keychain = option("keychain");
const notarize = args.includes("--notarize");
const team = option("team");
const notices = option("notices") && resolve(option("notices"));
if (process.platform !== "darwin")
  fail("Paged.app is packaged on macOS (lipo, codesign, ditto)");
if (!["universal", "arm64", "x64"].includes(arch))
  fail(`--arch=${arch} is not universal, arm64 or x64`);
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version))
  fail("--version=<X.Y.Z> is required");
if (!editor) fail("--editor=<the editor's dist> is required");
if (notarize && !identity) fail("--notarize needs --sign");
if (identity && !notices)
  fail(
    "--sign needs --notices: a signed build is one a person may run, so it carries its notices",
  );
if (notices && !existsSync(notices))
  fail(`--notices=${notices} does not exist`);
const slices = arch === "universal" ? ["arm64", "x64"] : [arch];

// 1. The editor's build, staged.
if (
  !existsSync(join(editor, "index.html")) ||
  !existsSync(join(editor, "_headers"))
) {
  fail(`${editor} is not the editor's build (index.html and _headers)`);
}
if (existsSync(join(editor, "_redirects"))) {
  fail(
    `${editor} has a _redirects: that is the playground's demo build, whose wasm lives on the module host`,
  );
}
const staging = join(out, "staging");
rmSync(staging, { recursive: true, force: true });
const stagedEditor = join(staging, "editor");
// Without source maps and dotfiles (a .gitkeep of the data bundle's bin/).
cpSync(editor, stagedEditor, {
  recursive: true,
  filter: (src) =>
    src === editor || (!src.endsWith(".map") && !basename(src).startsWith(".")),
});
const unknown = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (
      name !== "_headers" &&
      MIME[extname(name).toLowerCase()] === undefined
    )
      unknown.push(relative(stagedEditor, path));
  }
};
walk(stagedEditor);
if (unknown.length)
  fail(
    `the editor's build has files of a type src/serve.ts does not name: ${unknown.join(", ")}`,
  );

// 2. The native paged, one slice per architecture.
const cli = {};
for (const a of slices) {
  const file = option(`cli-${a}`);
  if (!file || !existsSync(file))
    fail(`--cli-${a}=<the darwin-${a} paged> is required`);
  const row = PLATFORMS.find((p) => p.key === `darwin-${a}`);
  const got = binaryFormat(readFileSync(file));
  if (got !== row.format) fail(`${file} is "${got}", expected "${row.format}"`);
  cli[a] = resolve(file);
}

// 3. The main process.
const built = spawnSync(
  "bun",
  [join(ROOT, "scripts/build.mjs"), `--update-feed=${feed}`],
  { stdio: "inherit" },
);
if (built.status !== 0) fail("the main process did not build");

// The app's icon, rendered from build/icon.svg.
const iconset = join(staging, "Paged.iconset");
mkdirSync(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const px = size * scale;
    const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
    execFileSync(
      "sips",
      [
        "-s",
        "format",
        "png",
        "-z",
        String(px),
        String(px),
        join(ROOT, "build/icon.svg"),
        "--out",
        join(iconset, name),
      ],
      {
        stdio: "ignore",
      },
    );
  }
}
const icon = join(staging, "Paged.icns");
execFileSync("iconutil", ["-c", "icns", iconset, "-o", icon]);

// The electron package's own version is the one the app is built with.
const electronVersion = JSON.parse(
  readFileSync(join(ROOT, "node_modules/electron/package.json"), "utf8"),
).version;

/** After the app's files are copied, for each architecture: the release
 *  version in the packaged package.json (app.getVersion() reads it), the
 *  platform's `paged` in Contents/Helpers, and the fuses. */
const afterCopy = async ({ buildPath, arch: sliceArch }) => {
  const manifest = JSON.parse(
    readFileSync(join(buildPath, "package.json"), "utf8"),
  );
  const shipped = {
    name: manifest.name,
    productName: manifest.productName,
    version,
    description: manifest.description,
    license: manifest.license,
    author: manifest.author,
    main: manifest.main,
  };
  writeFileSync(
    join(buildPath, "package.json"),
    `${JSON.stringify(shipped, null, 2)}\n`,
  );

  const appBundle = resolve(buildPath, "../../..");
  // The licences, inside the bundle: the packager leaves Electron's beside
  // it, outside the ZIP. Both slices get their own Electron's files; were
  // arm64's and x64's ever to differ, the universal merge stops, to be
  // decided then.
  const resources = join(appBundle, "Contents/Resources");
  for (const [from, to] of [
    ["LICENSE", "LICENSE.electron.txt"],
    ["LICENSES.chromium.html", "LICENSES.chromium.html"],
  ]) {
    const src = join(dirname(appBundle), from);
    if (!existsSync(src))
      throw new Error(`Electron's ${from} is not beside the app (${src})`);
    cpSync(src, join(resources, to));
  }
  cpSync(join(ROOT, "LICENSE.md"), join(resources, "LICENSE.md"));
  if (notices) cpSync(notices, join(resources, "THIRD-PARTY-NOTICES.md"));

  const helpers = join(appBundle, "Contents/Helpers");
  mkdirSync(helpers, { recursive: true });
  cpSync(cli[sliceArch], join(helpers, "paged"));
  chmodSync(join(helpers, "paged"), 0o755);

  // Every fuse decided (strictlyRequireAllFuses): a new Electron fuse stops
  // the build until it is decided here. Flipping a fuse breaks the slice's
  // signature, and that stays so: a slice never runs on its own, and
  // re-signing it would give it _CodeSignature files the other slice lacks,
  // which @electron/universal refuses. The finished app is signed whole
  // (Developer ID, or ad hoc below).
  await flipFuses(appBundle, {
    version: FuseVersion.V1,
    strictlyRequireAllFuses: true,
    resetAdHocDarwinSignature: false,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    [FuseV1Options.WasmTrapHandlers]: true,
  });
};

const entitlements = join(ROOT, "build/entitlements.plist");
const notarizeOptions = () => {
  const { APPLE_API_KEY_PATH, APPLE_API_KEY_ID, APPLE_API_ISSUER } =
    process.env;
  if (!APPLE_API_KEY_PATH || !APPLE_API_KEY_ID || !APPLE_API_ISSUER) {
    fail(
      "--notarize needs APPLE_API_KEY_PATH, APPLE_API_KEY_ID and APPLE_API_ISSUER",
    );
  }
  return {
    appleApiKey: APPLE_API_KEY_PATH,
    appleApiKeyId: APPLE_API_KEY_ID,
    appleApiIssuer: APPLE_API_ISSUER,
  };
};

// The hardened runtime everywhere. Chromium's GPU, renderer and plugin
// helpers keep the entitlements @electron/osx-sign gives them (Chromium's
// own); the app and the rest of Electron get build/entitlements.plist (JIT
// only, not the default's camera, microphone and location); the native
// `paged` gets none.
const signOptionsFor = (file) => {
  if (file.endsWith("/Contents/Helpers/paged"))
    return { hardenedRuntime: true, entitlements: [] };
  if (/\((GPU|Renderer|Plugin)\)\.app(\/|$)/.test(file)) return undefined;
  return { hardenedRuntime: true, entitlements };
};

// 4. and 5.
const [appDir] = await packager({
  dir: ROOT,
  out,
  overwrite: true,
  platform: "darwin",
  arch,
  electronVersion,
  name: PRODUCT_NAME,
  executableName: PRODUCT_NAME,
  appBundleId: APP_BUNDLE_ID,
  appCategoryType: "public.app-category.graphics-design",
  appVersion: version,
  buildVersion: version,
  appCopyright: "© And The Next GmbH",
  darwinDarkModeSupport: true,
  icon,
  asar: true,
  prune: false,
  // The bundle is all the app runs: no node_modules, no sources.
  ignore: (path) =>
    path !== "" &&
    path !== "/package.json" &&
    path !== "/dist" &&
    !path.startsWith("/dist/"),
  extraResource: [stagedEditor],
  afterCopy: [afterCopy],
  osxSign: identity
    ? {
        identity,
        keychain,
        optionsForFile: signOptionsFor,
      }
    : undefined,
  osxNotarize: notarize ? notarizeOptions() : undefined,
});
const app = join(appDir, `${PRODUCT_NAME}.app`);

if (!identity) {
  // Ad hoc: no identity, but a valid signature, which Apple silicon
  // requires before it runs any code.
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], {
    stdio: "inherit",
  });
}

// 6.
const verifyArgs = [
  join(ROOT, "scripts/verify.mjs"),
  app,
  `--version=${version}`,
  `--arch=${arch}`,
];
if (identity) verifyArgs.push("--signed");
if (identity && team) verifyArgs.push(`--team=${team}`);
if (notices) verifyArgs.push("--notices");
if (notarize) verifyArgs.push("--notarized");
const verified = spawnSync("bun", verifyArgs, { stdio: "inherit" });
if (verified.status !== 0) fail("the packaged app did not pass verify.mjs");

const zip = join(out, `${PRODUCT_NAME}-mac-${arch}.zip`);
rmSync(zip, { force: true });
execFileSync("ditto", [
  "-c",
  "-k",
  "--sequesterRsrc",
  "--keepParent",
  app,
  zip,
]);
console.log(
  `\n${app}\n${zip} (${(statSync(zip).size / 1024 / 1024).toFixed(1)} MiB)`,
);
