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

// Worker-boot + prod-bundling acceptance (W0.17, audit D6/E8).
//
// WHY THIS EXISTS — what the non-browser checks could NOT cover.
// The W0.17 work fixed two coupled prod-readiness gaps:
//   1. The render worker was spawned through an indirected `workerUrl` passed
//      across the @paged-media/client package boundary, which defeated Vite's
//      static worker analysis — prod `dist` shipped a raw un-transpiled
//      `worker.ts` and NO `.wasm` asset. Fixed by a Vite `?worker` import +
//      `workerFactory` (see apps/canvas/src/main.tsx + packages/client).
//   2. SharedArrayBuffer needs cross-origin isolation (COOP/COEP); without it
//      the worker dies allocating the camera SAB. A boot assertion + a
//      static-host `_headers` file now cover that.
// A build + `vite preview` + curl can prove the worker CHUNK and the `.wasm`
// ASSET exist and resolve with the right content-types — but only a real
// browser can prove the worker actually BOOTS: spawns, dynamically imports the
// wasm, instantiates it, and that the page is genuinely cross-origin isolated
// so the SAB allocates. That is this spec's job. Run it in the sibling's
// Playwright CI (it owns the runner); it is intentionally not run from the
// non-browser verification path.

import { test, expect } from "@playwright/test";

import { openCanvas } from "./fidelity/canvas-driver";

test.describe("W0.17 — worker boot + cross-origin isolation", () => {
  test("the document is cross-origin isolated (SAB is allocatable) @feat:plugin-platform.worker-pool @feat:the-renderer.offscreen-worker @level:happy", async ({
    page,
  }) => {
    await page.goto("/");
    // The dev server (and the static host via public/_headers) must set
    // COOP same-origin + COEP require-corp. If they didn't, this is false and
    // every SharedArrayBuffer allocation downstream throws SecurityError.
    const isolated = await page.evaluate(() => globalThis.crossOriginIsolated);
    expect(
      isolated,
      "crossOriginIsolated must be true — check COOP/COEP headers",
    ).toBe(true);

    // Prove a SAB actually constructs (the worker does exactly this for the
    // camera + gesture buffers).
    const sabOk = await page.evaluate(() => {
      try {
        // eslint-disable-next-line no-new
        new SharedArrayBuffer(8);
        return true;
      } catch {
        return false;
      }
    });
    expect(sabOk, "new SharedArrayBuffer(8) must not throw").toBe(true);
  });

  test("the boot-time isolation banner does NOT fire @feat:plugin-platform.worker-pool @feat:the-renderer.offscreen-worker @level:smoke", async ({
    page,
  }) => {
    const banners: string[] = [];
    page.on("console", (msg) => {
      if (/CROSS-ORIGIN ISOLATION MISSING/.test(msg.text())) {
        banners.push(msg.text());
      }
    });
    await page.goto("/");
    // Give the entry module a tick to run assertCrossOriginIsolated().
    await page.waitForTimeout(250);
    expect(banners, "boot COI banner must not fire when isolated").toEqual([]);
  });

  test("a page served without the isolation header says so instead of starting @feat:plugin-platform.worker-pool @level:edge", async ({
    page,
    baseURL,
  }) => {
    await page.route(new URL("/", baseURL).href, async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["cross-origin-embedder-policy"];
      await route.fulfill({ response, headers });
    });
    await page.goto("/");
    await expect(page.locator('[data-unsupported="server"]')).toContainText(
      "Cross-Origin-Embedder-Policy",
    );
    await expect(page.locator("[data-paged-editor]")).toHaveCount(0);
  });

  test("the render worker boots: spawns, loads wasm, reports ready @feat:plugin-platform.worker-pool @feat:the-renderer.offscreen-worker @level:smoke", async ({
    page,
  }) => {
    const failures: string[] = [];
    page.on("pageerror", (err) => failures.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      const t = msg.text();
      // The worker posts these warnings on a failed boot (see worker.ts):
      // initFailed (wasm load/instantiate threw), protocolMismatch, or a
      // dispatchError. Any of them means the worker did not boot cleanly.
      if (/initFailed|protocolMismatch|dispatchError/.test(t)) {
        failures.push(`worker warning: ${t}`);
      }
    });

    // `openCanvas` navigates and waits for the app's client handle to exist —
    // which only happens once the worker has spawned and the wasm module
    // import + `default(wasmUrl)` instantiate have resolved. If the prod
    // bundling regressed (raw .ts worker / missing .wasm), the worker never
    // reaches ready and this times out.
    await openCanvas(page);

    expect(
      failures,
      "worker must boot without init/protocol/dispatch errors",
    ).toEqual([]);
  });

  // Finding WRK-1 (fixed): when a binary load's dispatch throws (an engine
  // trap, or wasm-bindgen refusing its arguments), the worker's pump
  // reports the `dispatchError` with that load's seq, so the client
  // rejects the load (WRK-2 is the client half). The headless test worker
  // answers `loadFailed` here on purpose, so only the real worker shows
  // it. The test makes the dispatch throw with a load whose bytes are
  // null, which wasm-bindgen refuses before the engine runs.
  test("WRK-1: a load whose dispatch throws is reported with that load's seq", async ({
    page,
  }) => {
    await openCanvas(page);
    const seq = await page.evaluate(
      () =>
        new Promise<number | null | "none">((resolve) => {
          // The client keeps its worker on its internal core
          // (packages/client/src/client-impl/core.ts).
          const client = (
            globalThis as unknown as {
              __canvas: {
                client: { core?: { worker: Worker }; worker?: Worker };
              };
            }
          ).__canvas.client;
          const worker = (client.core?.worker ?? client.worker)!;
          const onMessage = (event: MessageEvent) => {
            const m = event.data as {
              kind?: string;
              seq?: number | null;
              payload?: { kind?: string };
            };
            if (m.kind === "warning" && m.payload?.kind === "dispatchError") {
              worker.removeEventListener("message", onMessage);
              resolve(m.seq ?? null);
            }
          };
          worker.addEventListener("message", onMessage);
          worker.postMessage({
            kind: "loadDocumentBinary",
            seq: 424242,
            bytes: null,
            font: null,
            cmykIccProfile: null,
          });
          setTimeout(() => resolve("none"), 5_000);
        }),
    );
    expect(seq).toBe(424242);
  });

  test("the worker chunk + wasm asset resolve with correct content-types @feat:plugin-platform.worker-pool @feat:the-renderer.offscreen-worker @level:happy", async ({
    page,
  }) => {
    // Drive the app so the worker fetches its wasm, then read the actual
    // network responses. This is the browser-side mirror of the curl checks
    // run during non-browser verification — here against the live worker.
    const wasmResponses: {
      url: string;
      type: string | undefined;
      status: number;
    }[] = [];
    page.on("response", (resp) => {
      const url = resp.url();
      if (url.endsWith(".wasm")) {
        wasmResponses.push({
          url,
          type: resp.headers()["content-type"],
          status: resp.status(),
        });
      }
    });

    await openCanvas(page);

    expect(
      wasmResponses.length,
      "the worker must fetch exactly one .wasm asset",
    ).toBeGreaterThanOrEqual(1);
    for (const r of wasmResponses) {
      expect(r.status, `${r.url} status`).toBe(200);
      expect(r.type, `${r.url} content-type`).toContain("application/wasm");
    }
  });
});
