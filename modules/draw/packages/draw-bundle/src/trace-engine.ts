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

// The IMAGE TRACE engine facade — a typed shape over the `trace-js`
// wasm-bindgen surface (crates/trace-js), which wraps `paged-trace`, which
// wraps `visioncortex`. The rest of the bundle codes against THIS, so the
// wasm boundary has exactly one call site and the conformance spec can
// boot the real artifact in Node.
//
// WHY THERE IS RUST IN A TS-ONLY REPO AT ALL. Everything else here is
// pure TS on purpose. Image Trace's kernel is not path algebra but
// computer vision — hierarchical colour clustering, boundary walking,
// curve fitting — and `visioncortex` (MIT/Apache-2.0; the library under
// vtracer) is a mature implementation of exactly that. The plugin
// contract already carries `capabilities.wasm[]`, and paged.image /
// paged.sheet / paged.data all ship wasm, so this is the established
// shape rather than a new one. See paged-trace's module docs for
// the scope and the caps.
//
// BOOT (the paged.image / paged.sheet pattern, BREAKAGE I-07). The
// artifact is the wasm-bindgen `--target web` glue that
// scripts/build-wasm.sh writes into `packages/draw-bundle/wasm/` — the
// SAME directory the manifest declares under `capabilities.wasm[]`
// (`wasm/trace_js_bg.wasm`, manifest-relative) and the same one this file
// imports. One copy: paged.image ships two and they drifted. We do NOT
// use the host's `loadBundleWasm` (a raw module with no wbindgen
// imports); the glue loads in the BUNDLE REALM, through
// @paged-media/wasm-boot (once per realm, browser or Node).
//
// THIS MODULE MUST STAY AT `src/` DEPTH 1: it reaches the wasm as
// `../wasm/…`, relative to `src/trace-engine.ts`.
//
// BLOCKING — MEASURED, not estimated, because the first estimate here was
// wrong by two orders of magnitude. `TraceEngine.trace()` is synchronous
// and CPU-bound and runs on the thread that calls it. Nothing is
// interruptible once it starts. Timings on an M-series laptop, release
// wasm, default options:
//
//   flat / smooth artwork      2048×2048   0.3 – 0.8 s
//   line art (1 025 clusters)  2048×2048   0.6 s
//   photo-ish, light noise     2048×2048   0.8 s
//   photo-ish, HEAVY noise     1024×1024   6.3 s
//   photo-ish, HEAVY noise     2048×2048  41   s   ← the worst case seen
//
// The cost is the hierarchical CLUSTERING pass, so it scales with how
// many colour clusters the image has, not with how much geometry comes
// out: `filterSpeckle` cuts the region count 6× and the time by 2 %.
// A noisy photograph is therefore the pathological input, and 41 s of
// frozen UI is not acceptable — which is why the DEFAULT trace budget
// (`maxTracePixels`) is 1 MP rather than the kernel's 4 MP refusal cap.
//
// OFF THE CALLING THREAD — the sessions at the foot of this file. Image
// Trace takes a worker's (`workerSession`) and leaves the picture to the
// engine without one (engine ADR 1560); the `trace` action, which has no
// document, falls back to the calling thread (`openTraceSession`).

import type {
  BundleHost,
  BundleWorker,
  ShownPicture,
  TracedPicture,
  TraceSettings,
} from "@paged-media/plugin-api";
import { instantiateWasmBindgen, singleFlight } from "@paged-media/wasm-boot";

/** How a picture is traced, by the engine's names (`TraceSettings`, where
 *  each is described); what is not given has the kernel's default.
 *  `maxTracePixels` is for whoever reads the picture, not for the kernel. */
export type TraceOptions = Omit<TraceSettings, "preset">;

export const TRACE_KEYS = [
  "mode",
  "pathMode",
  "colorPrecision",
  "filterSpeckle",
  "layerDifference",
  "bwThreshold",
  "ignoreWhite",
  "cornerThresholdDeg",
  "segmentLength",
  "spliceThresholdDeg",
  "maxIterations",
  "maxRegions",
  "stacked",
  "maxColors",
  "grayscale",
  "maxTracePixels",
] as const satisfies readonly (keyof TraceOptions)[];

/** The default DECODE budget: 1 MP. Not the kernel's cap (4 MP, a hard
 *  refusal) — the resolution a trace actually runs at unless the caller
 *  asks for more. Chosen from the measured timings in the module header. */
export const DEFAULT_TRACE_PIXELS = 1_048_576;

/** What the kernel found in a picture: paths in the space of its frame, the
 *  first contour of a filled one its outline and the others holes. */
export type Traced = Omit<TracedPicture, "of">;

/** The kernel's hard caps. Read FROM the wasm so the decoder's
 *  downsample target and the tracer's refusal threshold cannot drift. */
export interface TraceLimits {
  maxDimension: number;
  maxPixels: number;
}

/** The EFFECTIVE decode budget: the caller's `maxTracePixels` clamped to
 *  the kernel's hard cap (which it may never exceed). Pure, so the
 *  conformance spec pins the clamp rather than trusting it. */
export function traceBudget(
  limits: TraceLimits,
  maxTracePixels?: number,
): TraceLimits {
  const wanted =
    typeof maxTracePixels === "number" && Number.isFinite(maxTracePixels)
      ? Math.max(1, Math.floor(maxTracePixels))
      : DEFAULT_TRACE_PIXELS;
  return {
    maxDimension: limits.maxDimension,
    maxPixels: Math.min(limits.maxPixels, wanted),
  };
}

/** The typed facade the bundle codes against. */
export interface TraceEngine {
  limits(): TraceLimits;
  /** What a frame shows of its picture, traced; `pixels` is the picture read
   *  at any size. Synchronous and CPU-bound — see the module header on
   *  blocking. Throws with the kernel's own message on a refusal. */
  trace(
    pixels: Uint8Array,
    width: number,
    height: number,
    shown: ShownPicture,
    options?: TraceSettings,
  ): Traced;
  /** `trace`, answered as the kernel's own JSON text. What the worker
   *  posts back: a string crosses a worker boundary as one copy, where
   *  the parsed result would be re-walked node by node on both sides. */
  traceJson(
    pixels: Uint8Array,
    width: number,
    height: number,
    shown: ShownPicture,
    options?: TraceSettings,
  ): string;
}

/** Thrown (as the message) when the wasm artifact has not been built.
 *  `scripts/build-wasm.sh` is the fix; the artifact is committed, so this
 *  should only be seen mid-rebuild. */
export const TRACE_ENGINE_NOT_BUILT =
  "paged.draw trace engine wasm not built — run scripts/build-wasm.sh";

/** The draw wasm's exports. Since draw ADR 364 the same artifact also
 *  carries the DXF interchange and the SVG paint reader
 *  (`interchange-wasm.ts` is their facade), and the vector Puppet Warp and
 *  Liquify kernels (`warp-kernel.ts`): one artifact, one boot. */
export interface TraceWasmModule {
  default: (init?: unknown) => Promise<unknown>;
  initSync: (init: unknown) => unknown;
  traceInit: () => void;
  traceLimits: () => string;
  traceShown: (
    pixels: Uint8Array,
    width: number,
    height: number,
    shownJson: string,
    optionsJson: string,
  ) => string;
  dxfToSvg: (bytes: Uint8Array) => string;
  svgToDxf: (svg: string) => string;
  svgRecolor: (svg: string, howJson: string) => string;
  // The vector Puppet Warp and Liquify (paged-warp; `warp-kernel.ts` is
  // their facade, the flat layouts are crates/trace-js `warp.rs`'s).
  puppetMesh: (
    rings: Float64Array,
    spacing: number,
    maxVertices: number,
    autoPins: number,
  ) => Float64Array;
  puppetLocate: (
    vertices: Float64Array,
    triangles: Uint32Array,
    points: Float64Array,
  ) => Float64Array;
  puppetSolve: (
    vertices: Float64Array,
    triangles: Uint32Array,
    pins: Float64Array,
    mode: number,
    located: Float64Array,
  ) => Float64Array;
  liquifyStep: (
    state: Float64Array,
    brush: Float64Array,
    params: Float64Array,
    detail: number,
  ) => Float64Array;
}

/** Load + instantiate the trace wasm, browser vs Node (wasm-boot), and run
 *  its `traceInit`. Rejects with `TRACE_ENGINE_NOT_BUILT` when the artifact
 *  is absent. */
function loadModule(): Promise<TraceWasmModule> {
  return instantiateWasmBindgen<TraceWasmModule>({
    // Typed by TraceWasmModule above rather than by its own .d.ts, so a
    // fresh checkout typechecks before it builds.
    // @ts-ignore — the artifact is generated by scripts/build-wasm.sh.
    glue: () => import("../wasm/trace_js.js"),
    // Browser: the bundler's explicit `?url` import (the editor's wasm
    // convention — a bare relative URL resolves against the served module
    // path and gets the dev server's HTML fallback).
    // @ts-ignore — `?url` is a bundler affordance, untyped.
    wasmUrl: () => import("../wasm/trace_js_bg.wasm?url"),
    wasmFile: async () => {
      const { createRequire } = await import("node:module");
      return createRequire(import.meta.url).resolve("../wasm/trace_js_bg.wasm");
    },
    notBuilt: TRACE_ENGINE_NOT_BUILT,
    ready: (mod) => mod.traceInit(),
  });
}

/** Boot (once per realm) and return the draw wasm's raw exports: the
 *  trace engine below and `interchange-wasm.ts` share the instance. */
export const bootDrawWasm: () => Promise<TraceWasmModule> =
  singleFlight(loadModule);

/** Wrap a loaded module in the typed facade. Exported for the
 *  conformance spec, which asserts the JSON boundary shape directly. */
export function wrapTraceEngine(mod: TraceWasmModule): TraceEngine {
  const traceJson: TraceEngine["traceJson"] = (
    pixels,
    width,
    height,
    shown,
    options = {},
  ) => {
    // Not the kernel's: how it is read, and the name of the set.
    const { maxTracePixels: _, preset: __, ...kernel } = options;
    const how = JSON.stringify(kernel);
    return mod.traceShown(pixels, width, height, JSON.stringify(shown), how);
  };
  return {
    limits() {
      return JSON.parse(mod.traceLimits()) as TraceLimits;
    },
    trace(...args) {
      return JSON.parse(traceJson(...args)) as Traced;
    },
    traceJson,
  };
}

/** Boot (once) and return the trace engine. The instance is cached for
 *  the lifetime of the bundle — instantiating the module per trace would
 *  dominate the cost of a small one. */
export const bootTraceEngine: () => Promise<TraceEngine> = singleFlight(
  async () => wrapTraceEngine(await bootDrawWasm()),
);

// =====================================================================
// THE WORKER LANE — the trace, off the calling thread.
//
// `trace()` above freezes whatever thread calls it; in the editor that is
// the UI thread, for anything from a third of a second to most of a
// minute. `host.workers` (K-3) is the door that moves it: the bundle
// spawns a module worker it ships, the worker boots ITS OWN copy of the
// trace wasm (`trace-worker.ts`), and the two talk over `postMessage`.
//
// THE PROTOCOL is two requests, each answered once, matched by `id`:
//
//   limits → the kernel's caps. Also the HANDSHAKE: the first answer is
//            the proof that the worker module loaded and its wasm booted.
//   trace  → the pixels, TRANSFERRED (the buffer changes owner — no copy
//            of up to 16 MB of RGBA), answered with the kernel's JSON.
//
// WHEN THE SESSION IS *NOT* A WORKER — four cases, each of which lands on
// the calling thread with the reason logged, because a trace that blocks
// is still better than a command that does nothing:
//
//   1. `supports("workers@1")` is false — the host injects no backend
//      (the headless harness; any host without `Worker`).
//   2. `spawn` rejects. The door is DECLARED-ONLY: the host resolves
//      `TRACE_WORKER_MODULE` through a resolver it registers per bundle,
//      and a host that has not registered this bundle's module refuses
//      the spawn by name. So does the count cap.
//   3. The worker never answers the handshake within
//      `TRACE_WORKER_BOOT_MS` — its module failed to load. The door has
//      NO error channel (`BundleWorker` is post / onMessage / terminate),
//      so a worker that dies on import is simply silent; a deadline on
//      the FIRST answer is the only way to notice.
//   4. The handshake answers with an error — the worker is up but its
//      wasm did not boot.
//
// WHAT IS NOT COVERED, said plainly: a worker that dies AFTER a good
// handshake, mid-trace, is silent for the same reason, and there is no
// honest deadline for a trace (41 s is a real one). `close()` is the way
// out — it ends the worker and fails whatever was pending.
//
// ONE WORKER PER SESSION, ended on `close()`. Wasm linear memory only
// ever grows, so a worker kept "warm" would hold whatever its largest
// trace needed for the rest of the editing session; ending it gives the
// memory back. Spawning is cheap against the call it wraps — measured in
// Chromium, the worker module and its wasm were up and answering in
// 18–40 ms. The manifest asks for at most TWO workers
// (`capabilities.workers.max`): a second trace started while one is
// running gets its own, a third is refused by the host's count cap and
// falls back (case 2).
//
// MEASURED, in Chromium, the built `dist/trace-worker.js` served the way
// the editor serves a bundle's worker (Vite `?worker&url`, dev server and
// production build): a noisy 1024×1024 raster — the size of the 6.3 s row
// in the table above — traced in 7.6 s in the worker, while a 4 ms ticker
// on the page's own thread fired 1 896 times and never waited longer than
// 21 ms.

/** The bundle-relative worker module the session asks `host.workers` to
 *  spawn. A NAME the host resolves, not a URL: the host maps it to the
 *  built `trace-worker` entry this package exports (`./trace-worker`). */
export const TRACE_WORKER_MODULE = "workers/trace.js";

/** How long the worker has to answer its FIRST request before the session
 *  gives it up and traces on the calling thread. Generous on purpose: it
 *  covers fetching and compiling the worker module and a ~170 KB wasm,
 *  measured at 18–40 ms. It is a deadline on the boot, never on a trace. */
export const TRACE_WORKER_BOOT_MS = 15_000;

/** What the bundle posts to the worker. */
export type TraceWorkerRequest =
  | { id: number; kind: "limits" }
  | {
      id: number;
      kind: "trace";
      /** The RGBA8 raster's buffer — transferred when it is transferable. */
      pixels: ArrayBufferLike;
      byteOffset: number;
      byteLength: number;
      width: number;
      height: number;
      shown: ShownPicture;
      options?: TraceSettings;
    };

/** What the worker posts back — exactly one per request. */
export type TraceWorkerReply =
  | { id: number; ok: true; kind: "limits"; limits: TraceLimits }
  | { id: number; ok: true; kind: "trace"; json: string }
  | { id: number; ok: false; error: string };

const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** Answer one request against a booted engine — the worker's whole job,
 *  kept here (not in the worker entry) so it runs under test against the
 *  real wasm. A kernel refusal is an ANSWER, with the kernel's own
 *  message; it never escapes as a throw the other side cannot see. */
export function answerTraceRequest(
  engine: TraceEngine,
  request: TraceWorkerRequest,
): TraceWorkerReply {
  try {
    if (request.kind === "limits") {
      return {
        id: request.id,
        ok: true,
        kind: "limits",
        limits: engine.limits(),
      };
    }
    const pixels = new Uint8Array(
      request.pixels,
      request.byteOffset,
      request.byteLength,
    );
    return {
      id: request.id,
      ok: true,
      kind: "trace",
      json: engine.traceJson(
        pixels,
        request.width,
        request.height,
        request.shown,
        request.options,
      ),
    };
  } catch (err) {
    return { id: request.id, ok: false, error: messageOf(err) };
  }
}

/** One trace's worth of tracer: the caps, the call, and where it runs. */
export interface TraceSession {
  /** Where `trace` runs: a `host.workers` worker, or the thread that
   *  called — the one `trace` then BLOCKS. */
  readonly thread: "worker" | "calling";
  /** The kernel's hard caps. */
  limits(): Promise<TraceLimits>;
  /**
   * Trace an RGBA8 raster. Rejects with the kernel's own message on a
   * refusal, on either thread.
   *
   * ON A WORKER SESSION `pixels`' BUFFER IS TRANSFERRED: when this
   * returns, the caller's view is detached (length 0). Read what you need
   * from the raster first.
   */
  trace(
    pixels: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
    shown: ShownPicture,
    options?: TraceSettings,
  ): Promise<Traced>;
  /** End the session: the worker is terminated and anything still
   *  pending is failed. Idempotent. */
  close(): void;
}

function callingThreadSession(engine: TraceEngine): TraceSession {
  return {
    thread: "calling",
    limits: async () => engine.limits(),
    trace: async (pixels, width, height, shown, options) => {
      try {
        return engine.trace(
          new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
          width,
          height,
          shown,
          options,
        );
      } catch (err) {
        // The wasm throws its refusal as a bare STRING. Both lanes reject
        // with an Error carrying the kernel's message.
        throw err instanceof Error
          ? err
          : new Error(messageOf(err), { cause: err });
      }
    },
    close() {},
  };
}

/** A worker session, or `null` with the reason logged (the four cases in
 *  the section header). */
export async function workerSession(
  host: BundleHost,
  bootMs: number = TRACE_WORKER_BOOT_MS,
): Promise<TraceSession | null> {
  const why = (reason: string): null => {
    host.log.info(`image trace: no worker — ${reason}`);
    return null;
  };
  if (!host.supports("workers@1")) {
    return why(
      `the host has no worker backend (supports("workers@1") is false)`,
    );
  }
  let worker: BundleWorker;
  try {
    worker = await host.workers.spawn({
      module: TRACE_WORKER_MODULE,
      name: "paged.draw image trace",
    });
  } catch (err) {
    return why(messageOf(err));
  }

  let seq = 0;
  let closed = false;
  const pending = new Map<number, (reply: TraceWorkerReply) => void>();
  const subscription = worker.onMessage((message) => {
    const reply = message as TraceWorkerReply | null;
    const settle = reply ? pending.get(reply.id) : undefined;
    if (!reply || !settle) return;
    pending.delete(reply.id);
    settle(reply);
  });
  type Ask =
    | { kind: "limits" }
    | Omit<Extract<TraceWorkerRequest, { kind: "trace" }>, "id">;
  const ask = (
    request: Ask,
    transfer?: Transferable[],
  ): Promise<TraceWorkerReply> =>
    new Promise((resolve) => {
      const id = ++seq;
      if (closed) {
        resolve({ id, ok: false, error: "the trace session is closed" });
        return;
      }
      pending.set(id, resolve);
      worker.post({ ...request, id } satisfies TraceWorkerRequest, transfer);
    });
  const close = (): void => {
    if (closed) return;
    closed = true;
    subscription.dispose();
    worker.terminate();
    for (const [id, settle] of pending) {
      settle({ id, ok: false, error: "the trace session was closed" });
    }
    pending.clear();
  };

  // THE HANDSHAKE — the caps, and the only evidence the worker is alive.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([
    ask({ kind: "limits" }),
    new Promise<null>((resolve) => {
      deadline = setTimeout(() => resolve(null), bootMs);
    }),
  ]);
  clearTimeout(deadline);
  if (first === null) {
    close();
    return why(
      `the worker module "${TRACE_WORKER_MODULE}" did not answer within ` +
        `${bootMs} ms (it probably failed to load; the editor reports no error ` +
        `for that case)`,
    );
  }
  if (!first.ok || first.kind !== "limits") {
    close();
    return why(
      `the worker could not boot the tracer — ${
        first.ok ? "unexpected answer" : first.error
      }`,
    );
  }
  const limits = first.limits;

  return {
    thread: "worker",
    limits: async () => limits,
    async trace(pixels, width, height, shown, options) {
      const buffer = pixels.buffer;
      // A SharedArrayBuffer cannot be transferred — and need not be: it
      // is shared, not copied.
      const transfer = buffer instanceof ArrayBuffer ? [buffer] : [];
      const reply = await ask(
        {
          kind: "trace",
          pixels: buffer,
          byteOffset: pixels.byteOffset,
          byteLength: pixels.byteLength,
          width,
          height,
          shown,
          options,
        },
        transfer,
      );
      if (!reply.ok) throw new Error(reply.error);
      if (reply.kind !== "trace")
        throw new Error("unexpected answer from the trace worker");
      return JSON.parse(reply.json) as Traced;
    },
    close,
  };
}

/**
 * Open a trace session: in a worker when the host can spawn one, on the
 * calling thread otherwise (the section header lists when, and each case
 * is logged). Rejects only when the trace wasm itself cannot be loaded on
 * the calling thread either (`TRACE_ENGINE_NOT_BUILT`).
 *
 * `close()` it when the trace is done.
 */
export async function openTraceSession(
  host: BundleHost,
  options: { bootMs?: number } = {},
): Promise<TraceSession> {
  const session = await workerSession(host, options.bootMs);
  return session ?? callingThreadSession(await bootTraceEngine());
}
