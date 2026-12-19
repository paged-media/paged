/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

import { defineConfig, devices } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
// The repository's root tests (/tests, tests/README.md): the cross-component
// Playwright lanes run on this config's dev server, as projects of their own.
const ROOT_TESTS = resolve(__dirname, "..", "..", "..", "..", "tests");

// Reuse an already-running Vite dev server when one is up (faster
// iteration locally); otherwise spawn one. The wasm bundle is built
// out-of-band via `npm run wasm` — Playwright does not rebuild it.
const PORT = Number(process.env.IDML_CANVAS_TEST_PORT ?? 5180);
const BASE_URL = `http://127.0.0.1:${PORT}`;

// Which server the suite runs against. `dev` (the default, local runs): the
// Vite dev server, so a spec sees the sources as they are. `preview` (CI,
// editor-tests.yml): the production build of `bun run build:e2e`, served by
// `vite preview`. The suite loads the page once per test, and the dev server
// answers each load with a few thousand unbundled modules; the build answers
// it with a handful of chunks. The e2e build keeps the page's test handles
// (src/app/build-flags.ts) and the preview server answers the fixture routes the
// dev server does (vite.config.ts: /fonts, /corpus/idml, /@fs bytes).
const E2E_SERVER =
  process.env.PAGED_E2E_SERVER === "preview" ? "preview" : "dev";

// Workers. One locally: the fidelity sweep and the snapshot tier were
// measured against a single worker (two raced the layout cache across
// packs), and a laptop has other work. CI sets PAGED_E2E_WORKERS=2: every
// test opens its own page in its own browser context and the specs share no
// state in the server, so two spec files can run side by side (a file's
// tests still run in order, in one worker: `fullyParallel` stays off). What
// keeps it at two: a hosted runner has four cores and 16 GB, and one worker
// is already a Chromium renderer, its GPU process and the editor's engine
// worker rasterising on the CPU; the per-test timeout and the gesture
// specs' timing were set against one worker, and a shard's Playwright
// worker has grown by gigabytes before (editor-tests.yml, the memory log).
// Three has not been measured on a runner. The lanes that are single-worker
// by design (fidelity, showcase, films, perf) say so on their project.
const WORKERS = Math.max(1, Number(process.env.PAGED_E2E_WORKERS ?? 1) || 1);

// Default Node heap (~2 GB) trips on a 61-pack sweep — the
// page.evaluate boundary briefly holds a copy of each IDML +
// PNG-per-page. Bump unless the caller already set NODE_OPTIONS.
if (!process.env.NODE_OPTIONS) {
  process.env.NODE_OPTIONS = "--max-old-space-size=8192";
}

// Lean CI surface (tests.yml): the published-wasm CI runs the behaviour
// surface without the Envato fidelity gate (the `fidelity` project, below,
// which CI never selects), which needs the 4.4 GB
// `corpus/idml` LFS packs + their InDesign reference PDFs + the
// `paged-diff` Rust binary (built from a `core` checkout) + poppler's
// `pdftoppm` — none of which the package-boundary runner has. The specs
// read `corpus/config/manifest.json` at import time, so set
// `PAGED_CI_LEAN=1` to drop extensive-corpus from collection entirely
// rather than let the import throw. Local runs (no flag) keep the full
// surface.
const LEAN_CI = process.env.PAGED_CI_LEAN === "1";

// The direct-manipulation specs (translate/resize/rotate-scale/
// interaction/multi-select/gesture-sab-snap/content-grabber/
// cross-spread-duplicate/layers/layers-panel/ruler-guides) used to sit
// on an ENVATO_LEAN_DROP list here because they loaded
// `corpus/idml/packs/<pack>/template.idml` — the same 4.4 GB LFS tier
// the lean runner omits. They have since been migrated onto the
// license-clear `corpus/generated` fixtures (geometry / numbering /
// layers-z / layout / images), so they now run in lean CI and the list
// is empty. Only the spec below remains dropped: it reads
// `corpus/config/manifest.json` + reference PDFs at import time and is
// inherently envato-tier, not migratable. (The per-pack pixel fidelity
// sweep, which does the same, is the root `tests/fidelity/` project.)
const LEAN_DROP = LEAN_CI ? ["e2e/extensive-corpus.spec.ts"] : [];

// tests/headless is the headless editor's `bun test` tier, not Playwright's.
const HEADLESS = "headless/**";

// The shell dimension (Direct Layout plan W0.5, tests/drivers/shell.ts).
// Until the flip, the behaviour suite runs on the legacy cockpit (the
// `chromium` project), and the specs built on the shell-agnostic drivers
// (tests/drivers) run on the Direct Layout shell as well (the
// `chromium-direct` project). A spec moves onto the drivers and then
// joins this list; at the flip the default and the list change places,
// and CL-3 deletes the list with the cockpit.
const BOTH_SHELLS = [
  "canvas-chrome-ed17.spec.ts",
  "chrome-navigation.spec.ts",
  "e2e/chrome-surface.spec.ts",
  "e2e/direct-layout/harness.spec.ts",
  "e2e/doc-file-entry.spec.ts",
  "e2e/documents-door.spec.ts",
  "e2e/edit-context-chrome.spec.ts",
  "e2e/hidden-panels.spec.ts",
  "e2e/image-ux.spec.ts",
  "e2e/keyboard-focus.spec.ts",
  "e2e/layers-retarget.spec.ts",
  "e2e/panel-rail-door.spec.ts",
  "e2e/shell-findings.spec.ts",
  "e2e/swatches-retarget.spec.ts",
  "e2e/text-retarget.spec.ts",
  "e2e/unsaved-work.spec.ts",
  "e2e/uxi-drop-intent.spec.ts",
  "e2e/uxi-keyboard-focus.spec.ts",
  "e2e/uxi-workspace.spec.ts",
  "e2e/view-transitions.spec.ts",
  "host-panels-every-context.spec.ts",
  "plugin-surface/data-doc-publish.spec.ts",
  "plugin-surface/sheet.spec.ts",
  "plugin-surface/slide.spec.ts",
  "plugin-surface/web.spec.ts",
  "styleguide-chrome.spec.ts",
  "styleguide-panels.spec.ts",
  "tool-rail.spec.ts",
  "journey/focused/demos.journey.spec.ts",
  "journey/focused/mobile-fill.journey.spec.ts",
  "journey/focused/solo-mode.journey.spec.ts",
  "journey/focused/template-fill.journey.spec.ts",
  "journey/focused/template-styled.journey.spec.ts",
  "workflow-mode.spec.ts",
];

// What the direct project stores before the editor starts: the Settings
// switch "Direct Layout workspace (preview)", honoured in a test build
// (packages/shell layout/direct/flag.ts). A storage state reaches every
// page of the project, the ones a spec opens itself included.
const DIRECT_SHELL_STORAGE = {
  cookies: [],
  origins: [
    {
      origin: BASE_URL,
      localStorage: [{ name: "paged.workspace.directLayout", value: "on" }],
    },
  ],
};

// The behaviour suite's browser: bundled Chromium, headed only for the
// WebGPU backend.
const CHROMIUM_USE = {
  ...devices["Desktop Chrome"],
  // WebGPU lights up when BACKEND=gpu — but headless Chromium
  // doesn't ship a WebGPU adapter, so we force headed mode in
  // that case. On Linux the Vulkan flags are needed; on macOS
  // Metal works by default.
  headless: (process.env.BACKEND ?? "").toLowerCase() !== "gpu",
  launchOptions:
    (process.env.BACKEND ?? "").toLowerCase() === "gpu"
      ? {
          args: [
            "--enable-unsafe-webgpu",
            "--use-vulkan",
            "--enable-features=Vulkan",
          ],
        }
      : {},
};

export default defineConfig({
  testDir: "./tests",
  testIgnore: [...LEAN_DROP, HEADLESS],
  // See WORKERS above: one locally, two in CI. Files run in parallel, the
  // tests of a file in order.
  workers: WORKERS,
  fullyParallel: false,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["json", { outputFile: "test-results/results.json" }],
  ],
  // Five minutes locally (a cold first build, the fidelity packs); three in
  // CI, where the slowest passing test measured 72 s and a hung one costs
  // the timeout twice (the retry). The first CI run with the corpus spent
  // 50 of shard 1's 80 minutes on five tests waiting out five minutes each.
  // A spec that needs longer says so with `test.setTimeout`.
  timeout: process.env.CI ? 3 * 60_000 : 5 * 60_000,
  expect: {
    timeout: 30_000,
    // Journey visual baselines. A real regression moves far more than
    // 1% of pixels; the tolerance absorbs last-pixel AA noise without
    // hiding one. Caret/HUD animations are frozen for chrome shots.
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: "disabled" },
    toMatchSnapshot: { maxDiffPixelRatio: 0.01 },
  },
  // One retry, to TELL a flake from a failure, not to hide it: a test
  // that fails and then passes is reported `flaky`, and in CI
  // `failOnFlakyTests` turns that into a red run. A known flake is
  // quarantined instead (tests/quarantine.json: owner, reason, expiry;
  // `{ tag: "@quarantine" }` on the test), which takes it out of the
  // gating run and into an advisory one (ADR 228). Locally a flake prints
  // as `flaky` and does not fail the run. (The retry was added for the
  // GPU path's wasm-bindgen "recursive use of an object" teardown race,
  // seen on the local journeys-gpu lane; it now reports that as flaky.)
  retries: 1,
  failOnFlakyTests: !!process.env.CI,
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1600, height: 1000 },
    // A new user's theme follows the platform (editor ADR 1248 DL-D4);
    // the suite runs as a dark platform, the theme its specs were written
    // against. A spec that needs light chooses it or emulates it.
    colorScheme: "dark",
  },
  webServer:
    E2E_SERVER === "preview"
      ? {
          // The production build, built out of band (`bun run build:e2e`;
          // a missing dist-e2e stops `vite preview` with its own message).
          // On Node, like the dev server below.
          command: `node node_modules/vite/bin/vite.js preview --mode e2e --outDir dist-e2e --host 127.0.0.1 --port ${PORT} --strictPort`,
          cwd: __dirname,
          url: BASE_URL,
          reuseExistingServer: !process.env.CI,
          stdout: "pipe",
          stderr: "pipe",
          timeout: 60_000,
        }
      : {
          // Vite on Node, not Bun. Under `bunx --bun vite` (2026-10-18 to
          // 2026-10-31) about one CI shard in seven lost its runner: from a
          // random test on, the dev server (Bun, though `ps` names it
          // `node`: Bun runs the bin through a `node` shim) grew ~1 GB every
          // 30 s to 14 GB, through passing and failing tests and worker
          // restarts alike, until the runner ran out of memory. The suite on
          // Node holds ~1 GB. `bun run dev` stays on Bun. Bound to the same
          // IPv4 loopback the health check polls (BASE_URL): left to its
          // default, Vite can listen on `localhost` resolved to ::1 only,
          // and the 127.0.0.1 probe then never answers.
          command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${PORT} --strictPort`,
          cwd: __dirname,
          url: BASE_URL,
          reuseExistingServer: !process.env.CI,
          stdout: "pipe",
          stderr: "pipe",
          // A cold start (config bundle, dependency scan, the module
          // manifest's wasm hashes) measured 36 s on a warm disk and ran
          // past 60 s on a first run after a fresh build.
          timeout: 180_000,
        },
  projects: [
    {
      name: "chromium",
      // The journey tier is its own project (below); keep it out of the
      // behaviour-surface suite so each runs once. The showcase is its
      // own project too — it builds a sixteen-page document and takes
      // minutes, so it must not ride the behaviour suite.
      testIgnore: [
        ...LEAN_DROP,
        HEADLESS,
        "journey/**",
        "showcase/**",
        "films/**",
        "perf/**",
      ],
      metadata: { shell: "legacy" },
      use: CHROMIUM_USE,
    },
    {
      // The specs of BOTH_SHELLS (above) on the Direct Layout shell.
      name: "chromium-direct",
      testMatch: BOTH_SHELLS,
      testIgnore: [...LEAN_DROP, HEADLESS],
      metadata: { shell: "direct" },
      use: { ...CHROMIUM_USE, storageState: DIRECT_SHELL_STORAGE },
    },
    {
      // GPU-backend tier — proves the WebGPU/Vello render path actually
      // engages (not the CPU fallback). Playwright's BUNDLED Chromium ships
      // WITHOUT WebGPU, so this lane uses the REAL Chrome (`channel: "chrome"`)
      // in the new headless mode (`--headless=new`), which DOES expose a
      // WebGPU adapter on a secure context (the dev server is localhost).
      // `--enable-unsafe-webgpu` opts in regardless of the blocklist; macOS
      // resolves WebGPU over Metal natively. Linux CI will need
      // `--enable-features=Vulkan` + a lavapipe ICD (follow-up).
      name: "journeys-gpu",
      testDir: "./tests/journey",
      // The FULL DTP journey surface on the editor's real default backend
      // (WebGPU/Vello) — proving every workflow runs on GPU, not just the CPU
      // fallback the bundled-Chromium `journeys` lane exercises.
      //
      // LOCAL LANE, GATING NOTHING — say so plainly, because the specs that
      // defer to it used to read as though it were a CI gate. It needs real
      // Chrome (`channel: "chrome"`) and `--use-angle=metal`, so it cannot
      // run on the Linux CI runners, and no workflow invokes it. Anything
      // that skips with "verified on journeys-gpu" is therefore verified
      // only when a human runs it on a Mac:
      //
      //     bun run --filter paged-canvas test:journeys:gpu
      //
      // Keep it — it works, and it is the only place paged.image's GPU-only
      // kernels are render-verified end-to-end — but do not treat a green
      // `journeys` run as covering anything that defers here. Standing up a
      // GPU-capable CI lane (scheduled macOS runner, or Linux + a software
      // adapter) is the open follow-up.
      testMatch: "**/*.journey.spec.ts",
      snapshotPathTemplate:
        "{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        deviceScaleFactor: 1,
        // `--headless=new` (the new headless that ships GPU) is requested as
        // an arg; `headless:false` keeps Playwright from forcing old headless.
        headless: false,
        launchOptions: {
          args: [
            "--headless=new",
            "--enable-unsafe-webgpu",
            "--use-angle=metal",
          ],
        },
      },
    },
    {
      // The "user-journey" tier — real-user DTP workflows that assert
      // context-sensitivity (the intent→context contract) + visual
      // baselines. Separate project so it shards/gates independently.
      // `{projectName}-{platform}` in the snapshot path lets per-OS and
      // CPU-vs-GPU baselines coexist (CI commits Linux; macOS local gets
      // its own suffix).
      name: "journeys",
      testDir: "./tests/journey",
      testMatch: "**/*.journey.spec.ts",
      // The GPU-backend journeys need the real-Chrome WebGPU lane
      // (journeys-gpu); under the bundled Chromium here they would always
      // fall back to CPU. Keep them out of the default journey suite.
      testIgnore: [
        "**/gpu-backend.journey.spec.ts",
        "**/gpu-reentrancy.journey.spec.ts",
        "**/snapshot-backends.journey.spec.ts",
        "**/gpu-device-loss.journey.spec.ts",
      ],
      snapshotPathTemplate:
        "{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}",
      use: {
        ...devices["Desktop Chrome"],
        deviceScaleFactor: 1,
        headless: (process.env.BACKEND ?? "").toLowerCase() !== "gpu",
        launchOptions:
          (process.env.BACKEND ?? "").toLowerCase() === "gpu"
            ? {
                args: [
                  "--enable-unsafe-webgpu",
                  "--use-vulkan",
                  "--enable-features=Vulkan",
                ],
              }
            : {},
      },
    },
    {
      // Cross-component round trips (/tests/integration): a module's state
      // saved into the editor's .paged container and read back on reopen.
      // The same browser and settings as `journeys`; CI runs it beside the
      // journeys (editor-tests.yml).
      name: "integration",
      testDir: resolve(ROOT_TESTS, "integration"),
      testMatch: "**/*.spec.ts",
      snapshotPathTemplate:
        "{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}",
      use: {
        ...devices["Desktop Chrome"],
        deviceScaleFactor: 1,
        headless: (process.env.BACKEND ?? "").toLowerCase() !== "gpu",
        launchOptions:
          (process.env.BACKEND ?? "").toLowerCase() === "gpu"
            ? {
                args: [
                  "--enable-unsafe-webgpu",
                  "--use-vulkan",
                  "--enable-features=Vulkan",
                ],
              }
            : {},
      },
    },
    {
      // The round trips on the GPU backend, as `journeys-gpu` runs the
      // journeys (real Chrome, new headless, Metal): paged.image's commit,
      // undo and reopen are GPU-only. LOCAL, GATING NOTHING, like
      // journeys-gpu: `bun run --filter paged-canvas test:integration:gpu`.
      name: "integration-gpu",
      testDir: resolve(ROOT_TESTS, "integration"),
      testMatch: "**/*.spec.ts",
      snapshotPathTemplate:
        "{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        deviceScaleFactor: 1,
        headless: false,
        launchOptions: {
          args: [
            "--headless=new",
            "--enable-unsafe-webgpu",
            "--use-angle=metal",
          ],
        },
      },
    },
    {
      // The editor's per-pack fidelity sweep (/tests/fidelity): every pack of
      // the private corpus rendered through the editor and diffed against
      // InDesign's PDF. Local only: it needs the corpus, the `paged-diff`
      // binary and `pdftoppm` (see LEAN_CI above); no CI lane selects it.
      //
      //   bunx playwright test --project=fidelity
      name: "fidelity",
      workers: 1,
      testDir: resolve(ROOT_TESTS, "fidelity"),
      testMatch: "**/*.spec.ts",
      // The settings it had as a spec of the `chromium` project.
      use: {
        ...devices["Desktop Chrome"],
        headless: (process.env.BACKEND ?? "").toLowerCase() !== "gpu",
        launchOptions:
          (process.env.BACKEND ?? "").toLowerCase() === "gpu"
            ? {
                args: [
                  "--enable-unsafe-webgpu",
                  "--use-vulkan",
                  "--enable-features=Vulkan",
                ],
              }
            : {},
      },
    },
    {
      // The showcase — one document that exercises the engine and every
      // wired plugin, built by driving the real editor. Real Chrome in
      // new-headless for a live WebGPU adapter, same as journeys-gpu and
      // for the same reason: paged.image's kernels are GPU-only WGSL, so
      // on the bundled Chromium its page would build but assert nothing.
      // The spec degrades that one module to a note rather than a red
      // when no adapter is present, so this still runs anywhere.
      //
      //   npx playwright test --project=showcase
      //
      // Writes apps/canvas/showcase/. Not part of any CI lane: it needs
      // the core checkout beside the editor for the base fixture, and it
      // is a build step for an artifact, not a gate.
      name: "showcase",
      workers: 1,
      testDir: "./tests/showcase",
      // Both the document build and the driver's own tests. The driver
      // is load-bearing for sixteen page modules, so it gets checked
      // against a real editor rather than only by the type system.
      testMatch: "**/*.spec.ts",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        deviceScaleFactor: 1,
        headless: false,
        // A chapter runs for up to forty minutes. Without a bound, one
        // click or fill on a control that is no longer there waited out
        // the whole chapter, and every later chapter failed for want of
        // its checkpoint.
        actionTimeout: 120_000,
        launchOptions: {
          args: [
            "--headless=new",
            "--enable-unsafe-webgpu",
            "--use-angle=metal",
          ],
        },
      },
    },
    {
      // The React Compiler's latency probe (ADR 229): five heavy panels,
      // the same interactions, latency and render counts per interaction.
      // On demand only, and meant for the production build: `vite build
      // --mode demo`, served by `vite preview` (docs/archive/migration/
      // react-compiler.md has the commands). Numbers, not assertions.
      name: "perf",
      workers: 1,
      testDir: "./tests/perf",
      testMatch: "**/*.perf.spec.ts",
      retries: 0,
      use: {
        ...devices["Desktop Chrome"],
      },
    },
    {
      // Marketing films and screenshots for paged.media, recorded from the
      // real editor (ADR 224). Local only: the specs skip unless
      // PAGED_MEDIA_ROOT points at the website's media/ package, which
      // owns the storyboards, narration plans and the composition.
      name: "films",
      workers: 1,
      testDir: "./tests/films",
      testMatch: "**/*.film.ts",
      retries: 0,
      timeout: 15 * 60_000,
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        viewport: { width: 1600, height: 900 },
        deviceScaleFactor: 2,
        colorScheme: "dark",
        locale: "en-US",
        timezoneId: "Europe/Vienna",
        headless: false,
        launchOptions: {
          args: [
            "--headless=new",
            "--enable-unsafe-webgpu",
            "--use-angle=metal",
            "--force-color-profile=srgb",
            "--hide-scrollbars",
            // Without it the screencast delivers CSS-pixel frames even with
            // an emulated deviceScaleFactor of 2 (measured, spike S1).
            "--force-device-scale-factor=2",
          ],
        },
      },
    },
  ],
  metadata: {
    repoRoot: REPO_ROOT,
  },
});
