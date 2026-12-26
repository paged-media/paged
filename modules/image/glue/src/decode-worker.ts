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

// K-3 / S-07 / I-02 — the paged.image DECODE WORKER (the real consumer
// of the host.workers door). An off-main-thread ES-module worker that
// boots its OWN image-js instance and decodes PSD/PNG/JPEG bytes to
// straight RGBA8, posting the result back. The M4 ingest lane's codec/PSD
// decode is CPU work; moving it here keeps the editor's main flow
// responsive while a multi-image batch decodes in parallel across the
// pool (decode-pool.ts dispatches across N of these).
//
// TRUST LINE: this worker has NO ambient authority — no engine/DOM/
// network handle, no canvas client. The editor's WorkerBackend constructs
// it as a plain module worker; it talks ONLY to the bundle's own glue
// over postMessage. It boots a SECOND, worker-local image-js (the same
// `--target web` artifact the main realm boots) purely for the CPU decode
// lanes — it never requests a GPU device (kernels are GPU-only and stay
// on the main realm; decode is pure CPU).
//
// The wasm is loaded the browser way (engine.ts's path, through
// @paged-media/wasm-boot): the glue JS via a bare import, the `_bg.wasm` via
// a `?url` asset import. In a worker the bundler serves both as worker
// chunks.

/// <reference lib="webworker" />

import { wasmBindgenModule } from "@paged-media/wasm-boot";

// The decode subset of the image-js wasm-bindgen surface (a structural
// subset of manifest/wasm/image_js.d.ts — only what the worker drives).
interface DecodeWasm {
  default(input?: unknown): Promise<unknown>;
  decode_image(bytes: Uint8Array): {
    display?: number;
    depth_reduced?: boolean;
    handle: number;
    width: number;
    height: number;
    free(): void;
  };
  image_tile_rgba8(
    handle: number,
    x: number,
    y: number,
    w: number,
    h: number,
  ): Uint8Array;
  image_bits(handle: number): number;
  image_samples16(handle: number): Uint16Array;
  image_samples32f(handle: number): Float32Array;
  free_image(handle: number): void;
}

/** A decode request from the pool. `id` correlates the reply. */
export interface DecodeRequest {
  id: number;
  bytes: Uint8Array;
}

/** The worker's reply for one request. On success carries the straight
 *  RGBA8 buffer (transferred) + the natural pixel extent; on failure the
 *  engine's honest message (16-bit / CMYK / unsupported …). */
export type DecodeReply =
  | {
      id: number;
      ok: true;
      width: number;
      height: number;
      rgba: ArrayBuffer;
      /** The display-transform code of the worker's `decode_image` (image-js
       *  `display_code`): the pixels are already in working space, and the
       *  main thread labels them with this instead of "sRGB assumed". */
      display?: number;
      /** A 16-bit source's straight RGBA samples (`width*height*4`
       *  u16), beside its 8-bit view: the main thread registers these, so
       *  the off-thread decode keeps the depth (image ADR 479). */
      samples16?: ArrayBuffer;
      /** A float source's straight RGBA samples, linear light: values
       *  above white cross too (image ADR 492). */
      samples32f?: ArrayBuffer;
      /** The decoder had to reduce the source's depth. */
      depthReduced?: boolean;
    }
  | { id: number; ok: false; error: string };

/** Boot the worker-local image-js (browser path, like engine.ts), once:
 *  every request shares the one instantiation. */
const ensureWasm = wasmBindgenModule<DecodeWasm>({
  // The glue + the `_bg.wasm` URL — resolved as worker chunks by the
  // bundler (the editor's `?worker&url` build includes them).
  // @ts-ignore — artifact built by build-wasm.sh; absent from the source tree.
  glue: () => import("../wasm/image_js.js"),
  // @ts-ignore — `?url` is a bundler affordance, untyped.
  wasmUrl: () => import("../wasm/image_js_bg.wasm?url"),
  wasmFile: () => new URL("../wasm/image_js_bg.wasm", import.meta.url),
  // A worker realm: always the browser way.
  isNode: () => false,
  notBuilt: "paged.image decode worker: the engine wasm is not built",
});

/** Decode bytes to a full RGBA8 buffer via a level-0 window cut over the
 *  whole image (image_tile_rgba8 with the natural extent — the same pure
 *  windowing the tile provider uses, here for the whole frame). Frees the
 *  engine handle before returning (the worker holds nothing between
 *  requests). */
async function decode(bytes: Uint8Array): Promise<{
  width: number;
  height: number;
  rgba: Uint8Array;
  display?: number;
  samples16?: Uint16Array;
  samples32f?: Float32Array;
  depthReduced?: boolean;
}> {
  const wasm = await ensureWasm();
  const decoded = wasm.decode_image(bytes);
  const { handle, width, height } = decoded;
  // CMS rung 1 — the transform ran inside `decode_image` here on the
  // worker, so the PIXELS are already in working space. Carry the
  // treatment out too, or the main thread would re-register them through
  // `ingestRgba8` and label managed pixels "sRGB assumed".
  const display = decoded.display;
  const depthReduced = decoded.depth_reduced === true;
  decoded.free();
  try {
    const rgba = wasm.image_tile_rgba8(handle, 0, 0, width, height);
    // Copy out before freeing the handle (the view aliases wasm memory).
    const out = new Uint8Array(rgba.length);
    out.set(rgba);
    // A deeper source keeps its samples (copied out, like the bytes).
    const bits = wasm.image_bits(handle);
    const samples16 =
      bits === 16 ? Uint16Array.from(wasm.image_samples16(handle)) : undefined;
    const samples32f =
      bits === 32
        ? Float32Array.from(wasm.image_samples32f(handle))
        : undefined;
    return {
      width,
      height,
      rgba: out,
      display,
      samples16,
      samples32f,
      depthReduced,
    };
  } finally {
    wasm.free_image(handle);
  }
}

/** The success reply for one decode, with the buffers it transfers. Every
 *  field of the decode result crosses: the display treatment and the 16-bit
 *  samples are optional, and a dropped one changes what the document says
 *  about its colour or its depth. */
export function decodeReply(
  id: number,
  decoded: {
    width: number;
    height: number;
    rgba: Uint8Array;
    display?: number;
    samples16?: Uint16Array;
    samples32f?: Float32Array;
    depthReduced?: boolean;
  },
): { reply: DecodeReply; transfer: ArrayBuffer[] } {
  // Fresh allocations, so their buffers are plain (non-shared)
  // ArrayBuffers: assert it for the transfer typing.
  const buffer = decoded.rgba.buffer as ArrayBuffer;
  const deep = decoded.samples16?.buffer as ArrayBuffer | undefined;
  const float = decoded.samples32f?.buffer as ArrayBuffer | undefined;
  return {
    reply: {
      id,
      ok: true,
      width: decoded.width,
      height: decoded.height,
      rgba: buffer,
      ...(decoded.display !== undefined ? { display: decoded.display } : {}),
      ...(deep ? { samples16: deep } : {}),
      ...(float ? { samples32f: float } : {}),
      ...(decoded.depthReduced ? { depthReduced: true } : {}),
    },
    transfer: [buffer, deep, float].filter((b) => b !== undefined),
  };
}

// The worker message loop. Guarded by `self instanceof WorkerGlobalScope`
// so importing the module for its TYPES (the pool / a test) never wires a
// listener on the main thread.
const scope = self as unknown as DedicatedWorkerGlobalScope;
if (
  typeof DedicatedWorkerGlobalScope !== "undefined" &&
  scope instanceof DedicatedWorkerGlobalScope
) {
  scope.addEventListener("message", (ev: MessageEvent<DecodeRequest>) => {
    const { id, bytes } = ev.data;
    void (async () => {
      try {
        const { reply, transfer } = decodeReply(id, await decode(bytes));
        // Transfer the buffers (zero-copy hand-back).
        scope.postMessage(reply, transfer);
      } catch (err) {
        const reply: DecodeReply = {
          id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
        scope.postMessage(reply);
      }
    })();
  });
}
