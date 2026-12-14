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

// `Paged --smoke=<report.json>`: start the app, check that the editor runs
// the way it needs to, write what was found and quit (status 0 when every
// check passed). CI runs it on the packaged app, on Apple silicon and on
// Intel (.github/workflows/desktop-macos.yml). It reads the page from the
// outside and adds nothing to the editor.
//
// Required: the page is a secure context with its own origin and is
// cross-origin isolated (SharedArrayBuffer); OPFS takes a file and
// persist() answers; Web Locks exist; the engine's wasm starts; the start
// screen renders without the engine-failure notice; no console error, no
// Content-Security-Policy or Trusted Types report, no request of the build
// for a file it does not have. Recorded, not required: the WebGPU adapter
// (a CI runner may have none; the editor then renders on the CPU).

import { writeFileSync } from "node:fs";

import { app, type BrowserWindow } from "electron";

import { ORIGIN } from "./identity.ts";

/** Requests the editor makes on purpose that the app answers 404 (the
 *  corpus picker of a development server hides itself). */
const EXPECTED_MISSES = new Set(["/corpus/idml/list"]);

export interface SmokeLog {
  cspReports: string[];
  misses: string[];
}

const PROBE = `(async () => {
  const r = { origin: location.origin, secure: isSecureContext, isolated: crossOriginIsolated };
  try { new SharedArrayBuffer(8); r.sab = true; } catch (e) { r.sab = String(e); }
  try {
    const a = await navigator.gpu?.requestAdapter();
    r.gpu = a ? (a.info?.architecture || a.info?.vendor || "adapter") : "none";
  } catch (e) { r.gpu = "error: " + e; }
  try {
    const root = await navigator.storage.getDirectory();
    const name = "paged-desktop-smoke-" + Date.now();
    const fh = await root.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write("smoke"); await w.close();
    r.opfs = (await (await fh.getFile()).text()) === "smoke";
    await root.removeEntry(name);
  } catch (e) { r.opfs = String(e); }
  try { r.persist = await navigator.storage.persist(); } catch (e) { r.persist = String(e); }
  r.locks = typeof navigator.locks?.request === "function";
  r.startScreen = !!document.querySelector("[data-empty-canvas]");
  r.engineFailure = !!document.querySelector("[data-engine-failure]");
  return r;
})()`;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function runSmoke(
  window: BrowserWindow,
  reportPath: string,
  log: SmokeLog,
): Promise<never> {
  const consoleErrors: string[] = [];
  let engineStarted = false;
  window.webContents.on("console-message", (event) => {
    if (event.message.includes("paged-canvas-wasm: init")) engineStarted = true;
    if (event.level === "error")
      consoleErrors.push(event.message.slice(0, 500));
  });
  const failures: string[] = [];
  let probe: Record<string, unknown> = {};
  const deadline = Date.now() + 120_000;
  for (;;) {
    probe = await window.webContents
      .executeJavaScript(PROBE)
      .catch((e: unknown) => ({ error: String(e) }));
    if ((probe.startScreen && engineStarted) || Date.now() > deadline) break;
    await sleep(2000);
  }
  // Late requests and reports of the start.
  await sleep(3000);
  if (probe.origin !== ORIGIN)
    failures.push(`origin is ${String(probe.origin)}, not ${ORIGIN}`);
  for (const key of [
    "secure",
    "isolated",
    "sab",
    "opfs",
    "persist",
    "locks",
    "startScreen",
  ]) {
    if (probe[key] !== true) failures.push(`${key}: ${String(probe[key])}`);
  }
  if (!engineStarted)
    failures.push(
      "the engine's wasm did not start (no `paged-canvas-wasm: init`)",
    );
  if (probe.engineFailure) failures.push("the engine-failure notice is shown");
  for (const e of consoleErrors) failures.push(`console error: ${e}`);
  for (const r of log.cspReports)
    failures.push(`policy report: ${r.slice(0, 500)}`);
  for (const m of log.misses)
    if (!EXPECTED_MISSES.has(m)) failures.push(`not in the build: ${m}`);
  const report = {
    ok: failures.length === 0,
    version: app.getVersion(),
    arch: process.arch,
    probe,
    failures,
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  app.exit(report.ok ? 0 : 1);
  return await new Promise<never>(() => undefined);
}
