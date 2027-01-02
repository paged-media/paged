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

// An extension loaded the way a community author's is: written against the
// PUBLISHED @paged-media/plugin-sdk (types from `./api` only, no workspace
// link), copied out of the repository into a directory of its own, imported
// from there, and handed to the two hosts that load extensions: the headless
// host the CLI runs (`createHeadlessHost().loadBundle`, what `paged-node
// --plugins <path>` does) and `loadBundle` over an editor (the editor's
// path, here over the SDK's fake editor).
//
//   fixtures/third-party/hello             apiVersion "^0.2": activates,
//                                          contributes one command, runs it
//   fixtures/third-party/needs-newer-host  apiVersion "^0.2.99999": refused
//                                          by both hosts, with the words of
//                                          explainApiMismatch
//
// The type check runs the author's own `tsc` against the published shape of
// the SDK (package.json `publishConfig`, `dist/api`), so it needs the
// package built (`bun run build`; CI builds it before the tests).

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { PagedBundle } from "@paged-media/plugin-api";

import { createFakeEditor } from "../src/gesture-kit";
import { createHeadlessHost } from "../src/harness";
import { checkManifestConformance } from "../src/harness-conformance";
import { loadBundle } from "../src/load";
import { mapBacking, silentConsole as silent } from "../src/testing";
import {
  API_VERSION,
  explainApiMismatch,
  satisfiesApiVersion,
} from "../src/version";
import { needs } from "./golden-kit";

const SDK = fileURLToPath(new URL("..", import.meta.url));
const FIXTURES = join(SDK, "test", "fixtures", "third-party");
const HELLO_CMD = "com.example.hello.command.hello";
const LATER_CMD = "com.example.later.command.hello";

const sdkPackage = JSON.parse(
  readFileSync(join(SDK, "package.json"), "utf8"),
) as {
  name: string;
  version: string;
  publishConfig: Record<string, unknown>;
};

/** Every file of a fixture, relative to it. */
function filesOf(dir: string, at = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? filesOf(join(dir, e.name), at)
      : [relative(at, join(dir, e.name))],
  );
}

let out = "";
const ext = (name: string) => join(out, name);

/** The fixture as its author's package: its files, a package.json that
 *  takes the SDK from npm (a range, never `workspace:`), and the
 *  tsconfig `paged-plugin init` writes, without Node's types: the
 *  published types must stand alone under `lib: ["es2022", "dom"]` (the
 *  wire types reference the lib that declares `Symbol.dispose`). */
function authorPackage(name: string): void {
  cpSync(join(FIXTURES, name), ext(name), { recursive: true });
  writeFileSync(
    join(ext(name), "package.json"),
    `${JSON.stringify(
      {
        name: `example-${name}`,
        private: true,
        version: "1.0.0",
        type: "module",
        peerDependencies: { [sdkPackage.name]: `>=${sdkPackage.version}` },
        devDependencies: { [sdkPackage.name]: `^${sdkPackage.version}` },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(ext(name), "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: "es2022",
          module: "nodenext",
          moduleResolution: "nodenext",
          lib: ["es2022", "dom"],
          types: [],
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
          resolveJsonModule: true,
          verbatimModuleSyntax: true,
        },
        include: ["src"],
      },
      null,
      2,
    )}\n`,
  );
}

/** The bundle a copied fixture exports, imported from outside the
 *  repository: nothing in the workspace resolves from there. */
async function importFixture(name: string): Promise<PagedBundle> {
  const mod = (await import(
    pathToFileURL(join(ext(name), "src", "index.ts")).href
  )) as { default: PagedBundle };
  return mod.default;
}

beforeAll(() => {
  out = realpathSync(mkdtempSync(join(tmpdir(), "paged-third-party-")));
  authorPackage("hello");
  authorPackage("needs-newer-host");
});
afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("a third-party extension is written against the published SDK", () => {
  it("imports only types, and only from @paged-media/plugin-sdk/api", () => {
    for (const name of ["hello", "needs-newer-host"]) {
      for (const file of filesOf(join(FIXTURES, name))) {
        if (!/\.[cm]?tsx?$/.test(file)) continue;
        const text = readFileSync(join(FIXTURES, name, file), "utf8");
        const specifiers = [
          ...text.matchAll(/^\s*import\s+(type\s+)?[^;]*?from\s+"([^"]+)"/gm),
        ].map((m) => ({ type: Boolean(m[1]), from: m[2]! }));
        expect(specifiers.length, `${name}/${file}`).toBeGreaterThan(0);
        for (const s of specifiers) {
          if (s.from.startsWith(".")) {
            // Only within the extension: its manifest.
            expect(s.from, `${name}/${file}`).toBe("../manifest.json");
            continue;
          }
          expect(s.from, `${name}/${file}`).toBe("@paged-media/plugin-sdk/api");
          expect(s.type, `${name}/${file}: import type`).toBe(true);
        }
        expect(text, `${name}/${file}`).not.toMatch(/\brequire\(|import\(/);
      }
    }
  });

  it("its package takes the SDK from npm, never through the workspace", () => {
    for (const name of ["hello", "needs-newer-host"]) {
      const pkg = readFileSync(join(ext(name), "package.json"), "utf8");
      expect(pkg).not.toContain("workspace:");
      expect(JSON.parse(pkg).devDependencies[sdkPackage.name]).toBe(
        `^${sdkPackage.version}`,
      );
    }
  });

  const built = existsSync(join(SDK, "dist", "api", "index.d.ts"));
  needs(
    built,
    "plugin-sdk dist",
    "FIXTURES",
    "the published shape is dist/api; build it with `bun run build` in packages/plugin-sdk",
  )(
    "type-checks with the author's tsc against the published package (dist/api, publishConfig exports)",
    () => {
      // node_modules as npm would lay it out: the SDK with its published
      // package.json (only `./api` is copied: the one entry the extension
      // reads), React's types, which the contract names, and Node's, which
      // the scaffold's tsconfig lists.
      const sdk = join(out, "node_modules", "@paged-media", "plugin-sdk");
      mkdirSync(join(sdk, "dist"), { recursive: true });
      cpSync(join(SDK, "dist", "api"), join(sdk, "dist", "api"), {
        recursive: true,
      });
      const { publishConfig, name, version } = sdkPackage;
      const { access: _access, ...shape } = publishConfig;
      writeFileSync(
        join(sdk, "package.json"),
        JSON.stringify({ name, version, type: "module", ...shape }, null, 2),
      );
      const req = createRequire(join(SDK, "package.json"));
      mkdirSync(join(out, "node_modules", "@types"), { recursive: true });
      for (const types of ["react", "node"])
        symlinkSync(
          realpathSync(dirname(req.resolve(`@types/${types}/package.json`))),
          join(out, "node_modules", "@types", types),
          "dir",
        );
      const tsc = join(
        dirname(req.resolve("typescript/package.json")),
        "bin",
        "tsc",
      );
      for (const ext_ of ["hello", "needs-newer-host"]) {
        const r = spawnSync(
          process.execPath,
          [tsc, "-p", join(ext(ext_), "tsconfig.json")],
          { cwd: ext(ext_), encoding: "utf8" },
        );
        expect(`${r.stdout}${r.stderr}`.trim(), ext_).toBe("");
        expect(r.status, ext_).toBe(0);
      }
    },
  );
});

describe("the headless host (the CLI's) loads it", () => {
  it("activates it, records its command, runs it, and takes it down", async () => {
    const bundle = await importFixture("hello");
    expect(bundle.manifest.id).toBe("com.example.hello");
    const h = await createHeadlessHost({ console: silent });
    try {
      await h.newBlank(200, 100);
      const loaded = h.loadBundle(bundle);
      expect(
        h.contributions.filter((c) => c.kind === "command").map((c) => c.id),
      ).toContain(HELLO_CMD);
      const listed = (await h.objects.commands()).map((c) => c.id);
      expect(listed).toContain(HELLO_CMD);
      expect(await h.objects.invoke(HELLO_CMD, {})).toBe(
        "hello from com.example.hello: 1 page(s)",
      );
      loaded.dispose();
      expect((await h.objects.commands()).map((c) => c.id)).not.toContain(
        HELLO_CMD,
      );
    } finally {
      h.dispose();
    }
  });

  it("what it registers is what its manifest declares", async () => {
    const report = await checkManifestConformance(
      await importFixture("hello"),
      {
        console: silent,
      },
    );
    expect(report.ok, JSON.stringify(report)).toBe(true);
  });

  it("refuses the one that needs a newer host, in explainApiMismatch's words, before it activates", async () => {
    const bundle = await importFixture("needs-newer-host");
    const range = bundle.manifest.apiVersion;
    // The fixture's floor must stay above this host's revision.
    expect(
      satisfiesApiVersion(range),
      `"${range}" is satisfied by API ${API_VERSION}: raise the fixture's floor`,
    ).toBe(false);
    const why = explainApiMismatch(range)!;
    expect(why).toContain("update the host");
    let activated = false;
    const watched: PagedBundle = {
      manifest: bundle.manifest,
      activate(host) {
        activated = true;
        return bundle.activate(host);
      },
    };
    const h = await createHeadlessHost({ console: silent });
    try {
      expect(() => h.loadBundle(watched)).toThrow(why);
      expect(() => h.loadBundle(watched)).toThrow(
        `com.example.later@1.0.0 requires plugin-api "${range}"`,
      );
      expect(activated).toBe(false);
      expect(h.contributions.map((c) => c.id)).not.toContain(LATER_CMD);
    } finally {
      h.dispose();
    }
  });
});

describe("loadBundle over an editor (the editor's path) loads it", () => {
  it("activates it, registers its palette command, runs it, and dispose removes it", async () => {
    const fake = createFakeEditor();
    const loaded = loadBundle(() => fake.editor, await importFixture("hello"), {
      console: silent,
      storage: mapBacking(),
    });
    expect(loaded.active).toBe(true);
    expect(fake.ids("commands")).toEqual([HELLO_CMD]);
    expect(await fake.invokeCommand(HELLO_CMD)).toMatch(
      /^hello from com\.example\.hello: \d+ page\(s\)$/,
    );
    loaded.dispose();
    expect(fake.ids("commands")).toEqual([]);
  });

  it("refuses the one that needs a newer host, in explainApiMismatch's words", async () => {
    const bundle = await importFixture("needs-newer-host");
    const fake = createFakeEditor();
    expect(() =>
      loadBundle(() => fake.editor, bundle, {
        console: silent,
        storage: mapBacking(),
      }),
    ).toThrow(explainApiMismatch(bundle.manifest.apiVersion)!);
    expect(fake.ids("commands")).toEqual([]);
  });
});
