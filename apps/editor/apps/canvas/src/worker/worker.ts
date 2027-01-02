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

// Web Worker entry. The main thread spawns this with
// `new Worker(new URL('./worker/worker.ts', import.meta.url),
//             { type: 'module' })`.
//
// Responsibilities:
//   - Load the `paged-canvas-wasm` bundle.
//   - Accept the camera SAB and the OffscreenCanvas via side-channel
//     messages (transferables, outside the typed JSON envelope).
//   - Run the worker-side render loop (see `./render.ts`).
//   - Receive `MainToWorker` envelopes, forward them to the wasm
//     `CanvasWorker::handleMessage`, post the reply back.
//
// Without WebGPU the render loop blits CPU (`vello_cpu`) snapshot tiles;
// with it, Vello presents straight to the canvas (`presentFrame`).

/// <reference lib="webworker" />
import type {
  CameraSabLayout,
  DuplicateRefusal,
  GestureSabLayout,
  MainToWorker,
  ElementGeometryItem,
  SnapLine,
  WorkerToMain,
} from "@paged-media/client";
import {
  PROTOCOL_VERSION,
  type AttachView,
  type StartViewPdf,
} from "@paged-media/client";
import {
  CameraBuffer,
  CAMERA_SAB_BYTES,
  OFFSET_GEN_LO as CAMERA_OFFSET_GEN_LO,
  OFFSET_GEN_HI as CAMERA_OFFSET_GEN_HI,
  OFFSET_SCALE as CAMERA_OFFSET_SCALE,
  OFFSET_TX as CAMERA_OFFSET_TX,
  OFFSET_TY as CAMERA_OFFSET_TY,
  OFFSET_ROTATION as CAMERA_OFFSET_ROTATION,
} from "@paged-media/client";
// `@paged-media/client` has no React; safe to import from the barrel.
// (Pre-Phase-1 this was a deep-import to bypass the @paged-media/shell
// barrel; after the package split that workaround is unnecessary
// because client's barrel is React-free by lint.)
import {
  GestureBuffer,
  GESTURE_SAB_BYTES,
  GESTURE_MODIFIER_SHIFT,
  GESTURE_MODIFIER_ALT,
  GESTURE_MODIFIER_DISABLE_SNAP,
  GESTURE_SAB_OFFSETS,
  type GestureGeometryNotice,
  type GesturePush,
} from "@paged-media/client";
import { createDataBridgeCaller } from "@paged-media/client";
import { WorkerRenderer, type PageInfo, type RendererWasm } from "./render";
// Decision-B package boundary: the engine wasm now ships in the
// published `@paged-media/canvas-wasm` package. The wasm-bindgen
// `--target web` loader's `default()` would, with no argument, fetch
// `new URL('paged_canvas_wasm_bg.wasm', import.meta.url)` relative to
// the loader JS *inside node_modules* — which Vite does not rewrite to
// a served/hashed asset URL for worker chunks. So we hand Vite the
// asset explicitly with a `?url` import: in dev it resolves to a
// `/@fs/.../node_modules/...` URL, and in `vite build` it is emitted as
// a fingerprinted asset and the URL is inlined. We pass that URL to
// `default(wasmUrl)` below.
import canvasWasmUrl from "@paged-media/canvas-wasm/paged_canvas_wasm_bg.wasm?url";
import { drainWorkerJournal, workerJournal } from "./journal";
import {
  DETACHED_REPLY_KINDS,
  answerDetached,
  velloPngReply,
} from "./bytes-reply";
import { ENGINE_TRAPPED, isEngineTrap } from "./trap";
import { standInAsker, type StandInEngine } from "./stand-ins";
import {
  serveViewPdf,
  type ServedViewPdf,
  type ViewPdfEngine,
} from "./view-pdf";
import { serveView, type ServedView, type ViewEngine } from "./view-surface";

interface CanvasWorkerInstance
  extends StandInEngine, ViewEngine, ViewPdfEngine {
  protocolVersion: number;
  handleMessage(input: string): string;
  /**
   * Step 5d/5e — raw-arg updateGesture entry. Returns an empty string
   * on failure (no document loaded or gesture has gone stale). On
   * success returns a JSON string of `{ pageIds, snapLines }` so the
   * worker can post a `gestureSnapLines` notify + scope its dirty
   * invalidation without re-querying.
   */
  updateGestureRaw(
    handleLo: number,
    handleHi: number,
    dx: number,
    dy: number,
    modifierBits: number,
    // Protocol 79 — the camera scale shown now (0: keep the gesture's), so
    // the snap tolerance follows a zoom made mid-drag.
    cameraScale: number,
  ): string;
  pageCount(): number;
  pageInfo(index: number): unknown;
  /**
   * S-13 (K-7) — measure a text run against the loaded document's
   * font registry. Returns a plain JS object
   * `{ advance, ascender, descender }` (POINTS; `descender` negative)
   * or `null` when no document is loaded / the family resolves to no
   * face. A READ — no wire/protocol change, no mutation. Mirrors
   * `paged-inspect`'s shaper resolution (styled → bare-family →
   * document-default).
   */
  measureText(
    family: string,
    style: string | null | undefined,
    text: string,
    sizePt: number,
  ): { advance: number; ascender: number; descender: number } | null;
  renderTilePng(pageId: string, targetWidthPx: number): Uint8Array | undefined;
  /** v81 (engine ADR 1306) — where a page's tile goes, page-local pt
   *  `[x, y, w, h]`: the trim grown to its bleed and pasteboard artwork;
   *  with the tile's width, that tile's (engine ADR 1011, amendment 3). */
  screenExtent?(
    pageId: string,
    targetWidthPx?: number,
  ): Float32Array | undefined;
  /** v84 (engine ADR 1314) — whether page `index` is composed yet. */
  pageComposed?(index: number): boolean;
  /** The engine's work counters and, since engine ADR 1311, its
   *  decoded-picture store (`imageStore*`: bytes held, peak, budget,
   *  entries, decodes, hits, evictions). */
  perfCounters?(): Record<string, number>;
  /** GPU page scenes held (the `gpu` build only). */
  sceneCacheSize?(): number;
  runResolveJson(): string | undefined;
  free(): void;
  // GPU surface, only present when the `gpu` feature is enabled at
  // build time. The worker probes via `gpuReady` after `initGpu`.
  initGpu?(
    canvas: OffscreenCanvas,
    width: number,
    height: number,
  ): Promise<boolean>;
  resizeGpu?(width: number, height: number): void;
  /** The tone around the pages of a presented frame, 8-bit sRGB. */
  setPasteboard?(red: number, green: number, blue: number): void;
  presentFrame?(
    scale: number,
    tx: number,
    ty: number,
    dpr: number,
    rotation: number,
  ): boolean;
  gpuReady?(): boolean;
  /** Why the GPU device was lost, once it has been (see `recoverGpu`). */
  gpuLostReason?(): string | undefined;
  /** A new device on the same canvas after a loss; false when none is granted. */
  recoverGpu?(): Promise<boolean>;
  /** Test hook: destroy the device as a GPU-process crash would. */
  simulateGpuLoss?(): boolean;
  /** Sub-phase D — Vello/GPU readback path for the fidelity suite. */
  renderPageVelloPng?(
    pageId: string,
    dpi: number,
  ): Promise<Uint8Array | undefined>;
  /**
   * A `requestSnapshot` drawn by Vello on the worker's WebGPU device: the
   * same page, dpi and PNG as the `handleMessage` reply, and the scene the
   * screen shows. Takes the whole envelope as JSON and resolves to the
   * reply envelope's JSON, or `undefined` when there is no GPU (the
   * worker then answers on the CPU rasterizer).
   */
  renderSnapshotGpu?(messageJson: string): Promise<string | undefined>;
  loadDocumentDirect(
    seq: number,
    bytes: Uint8Array,
    font?: Uint8Array,
    cmykIccProfile?: Uint8Array,
    /** v84 (engine ADR 1314) — compose these pages first (progressive). */
    firstPages?: Uint32Array,
    /** v93 (engine ADR 1396) — the document a replacing load replaces. */
    doc?: string,
    /** v93 — `"add"` opens it beside the open documents. */
    open?: string,
  ): string;
  /** v93 (engine ADR 1396) — the active document: the one the raw methods,
   *  the presenter and the gesture buffer act on. */
  activeDocument?(): string | undefined;
  /** v93 (editor ADR 1250, decision 5) — `registerFont` with the face as
   *  bytes; `doc` makes it that document's own. */
  registerFontDirect?(
    seq: number,
    family: string,
    style: string | undefined,
    bytes: Uint8Array,
    scope: string | undefined,
    doc: string | undefined,
  ): string;
  // v66 binary doors (protocol 66). Optional so an older wasm still
  // satisfies the interface; a missing one answers the caller with a
  // `dispatchError` instead of a TypeError in the pump.
  submitSceneImageDirect?(
    seq: number,
    elementId: string,
    caller: string | undefined,
    rgba: Uint8Array,
    width: number,
    height: number,
    x: number,
    y: number,
    w: number,
    h: number,
    doc?: string,
  ): string;
  submitSceneImageTilesDirect?(
    seq: number,
    elementId: string,
    caller: string | undefined,
    rects: Uint32Array,
    rgba: Uint8Array,
    doc?: string,
  ): string;
  writePagedPartDirect?(
    seq: number,
    path: string,
    caller: string | undefined,
    bytes: Uint8Array,
    doc?: string,
  ): string;
  readPagedPartDirect?(path: string, doc?: string): Uint8Array | undefined;
  // The detached door: an export's reply with its bytes left behind for
  // `takeDetachedBytes` (worker/bytes-reply.ts). Optional, like the v66
  // doors: without them the export answers through `handleMessage`.
  handleMessageDetached?(input: string): string;
  takeDetachedBytes?(): Uint8Array | undefined;
  placedAssetBytesDirect?(
    elementId: string,
    doc?: string,
  ):
    | { uri: string; width: number; height: number; encoded: Uint8Array }
    | undefined;
  decodeImageDirect?(
    bytes: Uint8Array,
    maxDim: number | undefined,
    page: number | undefined,
  ): { width: number; height: number; rgba: Uint8Array } | undefined;
  pictureInfoDirect?(
    bytes: Uint8Array,
    page: number | undefined,
  ):
    | { format: string; width: number; height: number; pages: number }
    | undefined;
  mutateWithBytesDirect?(
    seq: number,
    mutationJson: string,
    bytes: Uint8Array,
    doc?: string,
  ): string;
  amendWithBytesDirect?(
    seq: number,
    appliedSeq: number,
    mutationJson: string,
    bytes: Uint8Array,
    doc?: string,
  ): string;
  /** Engine ADR 1014, amendment 2 — the data door of script runs:
   *  `bridge(method, argsJson)` answers an `{ ok }` / `{ error }` JSON
   *  envelope synchronously; `undefined` removes it. Optional so an older
   *  wasm still satisfies the interface (`paged.data.*` then refuses). */
  setScriptDataBridge?(
    bridge?: (method: string, argsJson: string) => string,
  ): void;
}

interface CanvasWasmModule {
  default: (input?: unknown) => Promise<unknown>;
  CanvasWorker: new () => CanvasWorkerInstance;
  /** SAB byte size + offsets — Rust is the single source of truth.
   *  TS-side mirrors get reconciled in `assertSabContract` below. */
  cameraSabBytes: () => number;
  cameraSabLayout: () => CameraSabLayout;
  gestureSabBytes: () => number;
  gestureSabLayout: () => GestureSabLayout;
}

let worker: CanvasWorkerInstance | null = null;
let cameraBuffer: CameraBuffer | null = null;
let gestureBuffer: GestureBuffer | null = null;
let gestureDrainHandle: ReturnType<typeof setTimeout> | null = null;
/** Why the engine may not be called again: a wasm trap left the instance
 *  in an unknown state (`trap.ts`). Null while it can. */
let engineTrap: string | null = null;
let renderer: WorkerRenderer | null = null;
/** The tone around the pages, `#rrggbb`; null until the editor says. */
let pasteboard: string | null = null;
/** Pending canvas attach that arrived before the wasm finished loading. */
let pendingAttach: {
  canvas: OffscreenCanvas;
  dpr: number;
  cssWidth: number;
  cssHeight: number;
} | null = null;

/**
 * SAB-contract reconciliation. Rust owns the canonical byte size +
 * offsets + modifier bit masks (see `crates/paged-canvas/src/camera.rs`
 * + `gesture.rs`). The TS-side mirrors live in `@paged-media/client`'s
 * `sab/camera.ts` + `sab/gesture.ts` modules — same values declared
 * inline so they can be used at module-load time (the SAB is
 * allocated before wasm has finished loading). This function runs
 * once wasm is up and asserts the two sides match — a Rust-side
 * change to the layout that ships without a TS-side update fires a
 * `protocolMismatch` warning here, the same shape the PROTOCOL_VERSION
 * reconciliation uses.
 */
function assertSabContract(mod: CanvasWasmModule): string | null {
  const cam = mod.cameraSabLayout();
  const ges = mod.gestureSabLayout();
  const drift: string[] = [];
  if (cam.bytes !== CAMERA_SAB_BYTES) {
    drift.push(`camera.bytes ${cam.bytes} != TS ${CAMERA_SAB_BYTES}`);
  }
  if (cam.offsetScale !== CAMERA_OFFSET_SCALE) {
    drift.push(
      `camera.offsetScale ${cam.offsetScale} != TS ${CAMERA_OFFSET_SCALE}`,
    );
  }
  if (cam.offsetTx !== CAMERA_OFFSET_TX) {
    drift.push(`camera.offsetTx ${cam.offsetTx} != TS ${CAMERA_OFFSET_TX}`);
  }
  if (cam.offsetTy !== CAMERA_OFFSET_TY) {
    drift.push(`camera.offsetTy ${cam.offsetTy} != TS ${CAMERA_OFFSET_TY}`);
  }
  if (cam.offsetRotation !== CAMERA_OFFSET_ROTATION) {
    drift.push(
      `camera.offsetRotation ${cam.offsetRotation} != TS ${CAMERA_OFFSET_ROTATION}`,
    );
  }
  if (cam.offsetGenLo !== CAMERA_OFFSET_GEN_LO) {
    drift.push(
      `camera.offsetGenLo ${cam.offsetGenLo} != TS ${CAMERA_OFFSET_GEN_LO}`,
    );
  }
  if (cam.offsetGenHi !== CAMERA_OFFSET_GEN_HI) {
    drift.push(
      `camera.offsetGenHi ${cam.offsetGenHi} != TS ${CAMERA_OFFSET_GEN_HI}`,
    );
  }
  if (ges.bytes !== GESTURE_SAB_BYTES) {
    drift.push(`gesture.bytes ${ges.bytes} != TS ${GESTURE_SAB_BYTES}`);
  }
  if (ges.offsetHandleLo !== GESTURE_SAB_OFFSETS.handleLo) {
    drift.push(
      `gesture.offsetHandleLo ${ges.offsetHandleLo} != TS ${GESTURE_SAB_OFFSETS.handleLo}`,
    );
  }
  if (ges.offsetHandleHi !== GESTURE_SAB_OFFSETS.handleHi) {
    drift.push(
      `gesture.offsetHandleHi ${ges.offsetHandleHi} != TS ${GESTURE_SAB_OFFSETS.handleHi}`,
    );
  }
  if (ges.offsetDx !== GESTURE_SAB_OFFSETS.dx) {
    drift.push(
      `gesture.offsetDx ${ges.offsetDx} != TS ${GESTURE_SAB_OFFSETS.dx}`,
    );
  }
  if (ges.offsetDy !== GESTURE_SAB_OFFSETS.dy) {
    drift.push(
      `gesture.offsetDy ${ges.offsetDy} != TS ${GESTURE_SAB_OFFSETS.dy}`,
    );
  }
  if (ges.offsetModifiers !== GESTURE_SAB_OFFSETS.modifiers) {
    drift.push(
      `gesture.offsetModifiers ${ges.offsetModifiers} != TS ${GESTURE_SAB_OFFSETS.modifiers}`,
    );
  }
  if (ges.offsetSeq !== GESTURE_SAB_OFFSETS.seq) {
    drift.push(
      `gesture.offsetSeq ${ges.offsetSeq} != TS ${GESTURE_SAB_OFFSETS.seq}`,
    );
  }
  if (ges.offsetGenLo !== GESTURE_SAB_OFFSETS.genLo) {
    drift.push(
      `gesture.offsetGenLo ${ges.offsetGenLo} != TS ${GESTURE_SAB_OFFSETS.genLo}`,
    );
  }
  if (ges.offsetGenHi !== GESTURE_SAB_OFFSETS.genHi) {
    drift.push(
      `gesture.offsetGenHi ${ges.offsetGenHi} != TS ${GESTURE_SAB_OFFSETS.genHi}`,
    );
  }
  if (ges.modifierShift !== GESTURE_MODIFIER_SHIFT) {
    drift.push(
      `gesture.modifierShift ${ges.modifierShift} != TS ${GESTURE_MODIFIER_SHIFT}`,
    );
  }
  if (ges.modifierAlt !== GESTURE_MODIFIER_ALT) {
    drift.push(
      `gesture.modifierAlt ${ges.modifierAlt} != TS ${GESTURE_MODIFIER_ALT}`,
    );
  }
  if (ges.modifierDisableSnap !== GESTURE_MODIFIER_DISABLE_SNAP) {
    drift.push(
      `gesture.modifierDisableSnap ${ges.modifierDisableSnap} != TS ${GESTURE_MODIFIER_DISABLE_SNAP}`,
    );
  }
  return drift.length === 0 ? null : drift.join("; ");
}

async function init(engineWasm: string | undefined) {
  // Decision-B package boundary — the wasm-bindgen loader is the
  // published `@paged-media/canvas-wasm` package (no longer the
  // vendored `packages/client/src/wasm` dir). Dynamic-import the loader
  // so nothing is pre-evaluated, then drive `default()` with the
  // explicit `?url`-resolved wasm asset (see the top-of-file import) so
  // the fetch works in both `vite dev` and `vite build` worker chunks.
  const mod =
    (await import("@paged-media/canvas-wasm")) as unknown as CanvasWasmModule;
  // Object form (`{ module_or_path }`) — the bare-URL positional form is
  // deprecated by current wasm-bindgen loaders and logs a warning.
  // In a deployed build this URL answers with a 302 to the module host
  // (modules.paged.media, ADR 220); the browser follows it, decodes brotli
  // and streams the compile. In dev it is the file itself. A worker enforces
  // the CSP of ITS OWN script response, so the module host must be in the
  // connect-src floor that `_headers` sends with this file too.
  //
  // An embedding host that serves the engine elsewhere names its wasm in
  // the worker's first message (`engineWasm`, from `createEditor`'s
  // config); the `@paged-media/editor` package always does, since its
  // engine comes from the `@paged-media/paged` dependency (PM-0013).
  await mod.default({ module_or_path: engineWasm ?? canvasWasmUrl });
  worker = new mod.CanvasWorker();
  if (worker.protocolVersion !== PROTOCOL_VERSION) {
    postBack({
      seq: null,
      protocol: worker.protocolVersion,
      kind: "warning",
      payload: {
        kind: "protocolMismatch",
        details: `worker WASM is v${worker.protocolVersion}, JS bundle is v${PROTOCOL_VERSION}`,
      },
    });
  }
  const sabDrift = assertSabContract(mod);
  if (sabDrift !== null) {
    postBack({
      seq: null,
      protocol: worker.protocolVersion,
      kind: "warning",
      payload: {
        kind: "protocolMismatch",
        details: `SAB layout drift between Rust and TS: ${sabDrift}`,
      },
    });
  }
  // Drain pending attach if the canvas arrived before the wasm.
  if (pendingAttach && cameraBuffer) {
    attachRenderer(
      pendingAttach.canvas,
      pendingAttach.dpr,
      pendingAttach.cssWidth,
      pendingAttach.cssHeight,
    );
    pendingAttach = null;
  }
}

// The engine boots on the first message, which the client posts as it
// constructs the worker: `engineWasm` when the host names the engine's
// wasm (it is then the first), else the camera SAB, booting the engine
// from this build's own asset.
let initPromise: Promise<void> | null = null;
function startInit(engineWasm: string | undefined): void {
  initPromise ??= init(engineWasm).catch((err) => {
    postBack({
      seq: null,
      protocol: PROTOCOL_VERSION,
      kind: "warning",
      payload: { kind: "initFailed", details: String(err) },
    });
  });
}

// Incoming messages must be processed strictly in order. The wasm
// `handleMessage` call is synchronous and short, but `attachCanvas`'s
// `initGpu` is async — during its awaits the event loop is free to
// fire another `message` listener, which would re-enter wasm with a
// stale borrow. Rust panics with "recursive use of an object detected
// which would lead to unsafe aliasing in rust". Queue every event and
// drain via a single async pump.
type IncomingMessage =
  | { kind: "channel"; msg: MainToWorker }
  | { kind: "cameraSab"; buffer: SharedArrayBuffer | ArrayBuffer }
  | { kind: "gestureSab"; buffer: SharedArrayBuffer | ArrayBuffer }
  | GesturePush
  // Engine ADR 1014, amendment 2 — the shared buffer a script's
  // `paged.data.*` blocks on while the main thread's data service answers
  // (`@paged-media/client`'s `sab/data-bridge`); none removes the door.
  | { kind: "dataBridge"; buffer?: SharedArrayBuffer }
  | {
      kind: "attachCanvas";
      canvas: OffscreenCanvas;
      dpr: number;
      cssWidth: number;
      cssHeight: number;
    }
  | { kind: "resizeCanvas"; dpr: number; cssWidth: number; cssHeight: number }
  | AttachView
  | StartViewPdf
  | { kind: "setPasteboard"; color: string }
  | { kind: "renderPageVelloPng"; seq: number; pageId: string; dpi: number }
  | {
      kind: "loadDocumentBinary";
      seq: number;
      bytes: Uint8Array;
      font: Uint8Array | null;
      cmykIccProfile: Uint8Array | null;
      /** v84 (engine ADR 1314) — the pages to compose first. */
      firstPages?: number[] | null;
      /** v93 (engine ADR 1396) — the document it replaces / `"add"`. */
      doc?: string | null;
      open?: "add" | null;
    }
  // v66 — the binary doors: pixels and part bytes as transferred
  // Uint8Arrays, never `number[]` through the JSON envelope. Replies that
  // are `WorkerToMain` envelopes go back through `postBack` (the client
  // settles them by seq); byte READS answer on `directBytesReply`.
  | DirectMessage
  // ADR 025 — hand the worker's journal ring to the main thread. A TS-ONLY
  // side-channel: it never touches `channel.rs`, so the whole worker->main
  // journal path costs zero engine wire surface and no protocol bump.
  | { kind: "journalDrain"; seq: number }
  // Which rasterizer answers `requestSnapshot` (eyedropper, PNG export,
  // AI page images, the document loader's thumbnails). TS-only, like the
  // journal drain: a host option, not engine wire.
  | { kind: "setSnapshotBackend"; backend: SnapshotBackend }
  // Test hook: destroy the GPU device as a GPU-process crash would.
  | { kind: "simulateGpuLoss" }
  | { kind: "snapshotBackendInfo"; seq: number };

/**
 * `auto` draws a snapshot with Vello on the worker's WebGPU device when
 * it has one and with the CPU rasterizer otherwise; `gpu` and `cpu` force one
 * (a forced `gpu` without a device still answers, on the CPU, and says
 * so in `snapshotBackendInfo`). Both draw the same model; the GPU path
 * is the one the screen shows.
 */
type SnapshotBackend = "auto" | "gpu" | "cpu";
let snapshotBackend: SnapshotBackend = "auto";
let lastSnapshotBackend: "gpu" | "cpu" | null = null;

/**
 * Answer a `requestSnapshot` on the GPU when the backend policy and the
 * device allow it. `true` when it was answered here; `false` hands it to
 * `handleMessage` (the CPU path).
 */
async function snapshotOnGpu(msg: MainToWorker): Promise<boolean> {
  if (!worker || snapshotBackend === "cpu") return false;
  if (!worker.renderSnapshotGpu || !(worker.gpuReady?.() ?? false))
    return false;
  let replyJson: string | undefined;
  try {
    replyJson = await worker.renderSnapshotGpu(JSON.stringify(msg));
  } catch (err) {
    // A trap is the pump's to report (fatal): the CPU path would run on
    // the same poisoned instance.
    if (isEngineTrap(err)) throw err;
    console.warn("renderSnapshotGpu threw:", err);
    return false;
  }
  if (!replyJson) return false;
  lastSnapshotBackend = "gpu";
  postBack(JSON.parse(replyJson) as WorkerToMain);
  return true;
}

/** v93 (engine ADR 1396) — each door names its document (`doc`; none:
 *  the active one). */
type DirectMessage = { doc?: string | null } & (
  | {
      kind: "direct";
      op: "submitSceneImage";
      seq: number;
      elementId: string;
      caller: string | null;
      rgba: Uint8Array;
      width: number;
      height: number;
      dest: [number, number, number, number];
    }
  | {
      kind: "direct";
      op: "submitSceneImageTiles";
      seq: number;
      elementId: string;
      caller: string | null;
      tiles: Array<{
        x: number;
        y: number;
        width: number;
        height: number;
        rgba: Uint8Array;
      }>;
    }
  | {
      kind: "direct";
      op: "writePagedPart";
      seq: number;
      path: string;
      caller: string | null;
      bytes: Uint8Array;
    }
  | { kind: "direct"; op: "readPagedPart"; seq: number; path: string }
  | { kind: "direct"; op: "placedAssetBytes"; seq: number; elementId: string }
  | {
      kind: "direct";
      op: "decodeImage";
      seq: number;
      bytes: Uint8Array;
      maxDim: number | null;
      page: number | null;
    }
  | {
      kind: "direct";
      op: "pictureInfo";
      seq: number;
      bytes: Uint8Array;
      page: number | null;
    }
  | {
      kind: "direct";
      op: "mutateWithBytes";
      seq: number;
      mutationJson: string;
      bytes: Uint8Array;
    }
  | {
      kind: "direct";
      op: "amendWithBytes";
      seq: number;
      appliedSeq: number;
      mutationJson: string;
      bytes: Uint8Array;
    }
  | {
      kind: "direct";
      op: "registerFont";
      seq: number;
      family: string;
      style: string | null;
      bytes: Uint8Array;
      scope: string | null;
    }
);

/** v66 — pack tiles for `submitSceneImageTilesDirect`: one `x, y, w, h`
 *  quad per tile and the pixels back to back. Done here, off the main
 *  thread; one tile passes its buffer through untouched. */
function packSceneTiles(
  tiles: ReadonlyArray<{
    x: number;
    y: number;
    width: number;
    height: number;
    rgba: Uint8Array;
  }>,
): { rects: Uint32Array; rgba: Uint8Array } {
  const rects = new Uint32Array(tiles.length * 4);
  let total = 0;
  tiles.forEach((t, i) => {
    rects.set([t.x, t.y, t.width, t.height], i * 4);
    total += t.rgba.byteLength;
  });
  if (tiles.length === 1) return { rects, rgba: tiles[0].rgba };
  const rgba = new Uint8Array(total);
  let at = 0;
  for (const t of tiles) {
    rgba.set(t.rgba, at);
    at += t.rgba.byteLength;
  }
  return { rects, rgba };
}

/** Run the Tier 3 resolver and post its table (`resolutionDone`). */
function postResolution(): void {
  const resolutionJson = worker?.runResolveJson();
  if (!resolutionJson) return;
  try {
    const payload = JSON.parse(resolutionJson);
    postBack({
      seq: null,
      protocol: PROTOCOL_VERSION,
      // v93 (engine ADR 1396) — the resolver reads the active document.
      ...(activeDoc ? { doc: activeDoc } : {}),
      kind: "resolutionDone",
      payload,
    });
  } catch (e) {
    console.warn("resolution JSON parse failed:", e);
  }
}

/** The resolver re-runs after edits, not only on load: a heading edited
 *  after load kept its old text in every reader of the table. Debounced,
 *  so a burst of mutations (a batch, typing, a script building a
 *  document) costs one run once it settles. */
let resolutionTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleResolution(): void {
  if (engineTrap !== null) return;
  if (resolutionTimer !== null) clearTimeout(resolutionTimer);
  resolutionTimer = setTimeout(() => {
    resolutionTimer = null;
    postResolution();
  }, 300);
}

/**
 * v93 (engine ADR 1396) — the engine's active document: the one the
 * renderer draws, the resolver reads and the gesture buffer moves. Read
 * after every message, since a load, a close or an activation can change
 * it; the renderer switches to the new one's pages and tiles.
 */
let activeDoc: string | null = null;

function syncActiveDocument(): boolean {
  if (!worker?.activeDocument) return false;
  const now = worker.activeDocument() ?? null;
  if (now === activeDoc) return false;
  activeDoc = now;
  renderer?.setDocument(now ?? "");
  postResolution();
  if (now !== null && composing.has(now)) scheduleCompose(0);
  return true;
}

/** Whether `reply` is about the document the screen shows. */
function onScreen(reply: WorkerToMain): boolean {
  return reply.doc == null || reply.doc === activeDoc;
}

/** The reply effects shared by the JSON channel and the binary doors:
 *  a fresh document re-lays the renderer; a change repaints the pages it
 *  names (all of them when it names none). A change of a document not on
 *  screen drops its tiles, which are drawn again when it is. */
const views = new Set<ServedView>();
let viewPdf: ServedViewPdf | null = null;
/** What the doors of a module's own frames and pages ask of the worker. */
const viewHost = {
  engine: () => (engineTrap === null ? worker : null),
  threw: (err: unknown) => {
    if (isEngineTrap(err)) {
      haltEngine(err);
      postEngineTrap(null);
    } else console.warn("view surface:", err);
  },
};
const standIns = standInAsker((message) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(message),
);

function applyReplyEffects(reply: WorkerToMain): void {
  const switched = syncActiveDocument();
  if (reply.kind === "fontRegistryCleared") standIns.forget();
  if (reply.kind === "fontRegistered") for (const v of views) v.redraw();
  if (worker) standIns.ask(worker);
  if (!onScreen(reply)) {
    offScreenEffects(reply, reply.doc!);
    return;
  }
  if (reply.kind === "documentLoaded") {
    if (renderer) {
      renderer.refreshLayout();
    }
    if (resolutionTimer !== null) {
      clearTimeout(resolutionTimer);
      resolutionTimer = null;
    }
    if (!switched) postResolution();
    forgetClosedDocuments();
  } else if (
    reply.kind === "mutationApplied" ||
    reply.kind === "undoApplied" ||
    reply.kind === "redoApplied"
  ) {
    // Model has changed — invalidate cached tiles for the
    // affected pages and let the render loop redraw on the next
    // tick. On the GPU path the worker already cleared its
    // scene_cache so presentFrame rebuilds.
    if (renderer) {
      // The page list or (engine ADR 1011) a page's place on the canvas
      // changed: the CPU lane re-reads where every page sits.
      if (reply.payload?.pageStructureChanged) renderer.refreshLayout();
      else renderer.followLayout();
      renderer.markDirty(reply.payload?.pageIds ?? []);
    }
    scheduleResolution();
  } else if (reply.kind === "scriptResult") {
    // A paged.* run may have mutated the model. Its reply carries no
    // pageIds (a script can touch any page), so markDirty([]) clears all
    // tiles + flags dirty — without this a pure paged.* mutation lands in
    // the model but the canvas never repaints.
    if (renderer) {
      // A script may add, remove or place pages.
      renderer.refreshLayout();
      renderer.markDirty([]);
    }
    scheduleResolution();
  } else if (reply.kind === "sceneLayerApplied") {
    // v66 — a scene layer changes what a page draws, and nothing used to
    // flag the render loop: the GPU cache was dropped in the engine, but
    // the loop only redrew on the next camera move. The binary doors
    // name the pages (an empty list: the frame draws nowhere, so nothing
    // to repaint); the JSON doors do not, so every page repaints.
    if (renderer && reply.payload.applied) {
      const pageIds = (reply.payload as { pageIds?: string[] | null }).pageIds;
      if (pageIds == null) renderer.markDirty([]);
      else if (pageIds.length > 0) renderer.markDirty(pageIds);
    }
  } else if (reply.kind === "viewSettingsApplied") {
    // v77 (editor ADR 287) — the screen's view mode changed: every tile
    // was drawn in the old one (the GPU scene cache is keyed by mode). v81
    // (engine ADR 1306) — a proof drops the page edge, and a changed build
    // option rebuilt every page: all tiles go.
    renderer?.setViewSettings(
      reply.payload.settings,
      reply.payload.rebuilt ?? false,
    );
  } else if (reply.kind === "gestureCommitted") {
    // A moved frame can carry its heading to another page.
    scheduleResolution();
  } else if (
    reply.kind === "loadCancelled" ||
    reply.kind === "documentClosed"
  ) {
    // v91 (engine ADR 1389) — a cancelled load closed the document: its
    // pages are gone, and the composition loop stops on its next step.
    // v93 (engine ADR 1396) — so does any close.
    const closed =
      reply.kind === "documentClosed" ? reply.payload.doc : reply.payload.docId;
    if (closed) composing.delete(closed);
    if (
      renderer &&
      (reply.kind === "documentClosed" || reply.payload.cancelled)
    ) {
      renderer.refreshLayout();
      renderer.markDirty([]);
    }
    forgetClosedDocuments();
  } else if (
    reply.kind === "fontRegistered" ||
    reply.kind === "fontRegistryCleared"
  ) {
    // A document face registered (or the registry cleared) re-lays out
    // the text that names it, and the reply lists the pages that moved.
    // Nothing else flags the render loop, so those pages kept their old
    // glyphs until the next camera move or edit. An empty list: no text
    // names the face, nothing to repaint. v93 — a session face re-lays
    // out every open document; the others' pages are in `documents`.
    const pageIds = reply.payload.pageIds ?? [];
    if (renderer && pageIds.length > 0) renderer.markDirty(pageIds);
    for (const d of reply.payload.documents ?? []) {
      if (d.docId !== activeDoc) offScreenEffects(reply, d.docId, d);
    }
    scheduleResolution();
  }
}

/** A change of document `doc`, not on screen: its tiles go, as they
 *  would on screen (all of them when its pages moved). */
function offScreenEffects(
  reply: WorkerToMain,
  doc: string,
  relayout?: { pageIds: string[]; pageStructureChanged?: boolean },
): void {
  const p = (relayout ?? reply.payload) as
    { pageIds?: string[] | null; pageStructureChanged?: boolean } | undefined;
  const moved = p?.pageStructureChanged === true;
  switch (reply.kind) {
    case "documentClosed":
    case "loadCancelled":
      composing.delete(doc);
      forgetClosedDocuments();
      return;
    case "documentLoaded":
      forgetClosedDocuments();
      renderer?.markDirty([], doc);
      return;
    case "mutationApplied":
    case "undoApplied":
    case "redoApplied":
      renderer?.markDirty(moved ? [] : (p?.pageIds ?? []), doc);
      return;
    case "fontRegistered":
    case "fontRegistryCleared":
    case "sceneLayerApplied": {
      const pageIds = p?.pageIds;
      if (moved || (reply.kind === "sceneLayerApplied" && pageIds == null))
        renderer?.markDirty([], doc);
      else if (pageIds && pageIds.length > 0) renderer?.markDirty(pageIds, doc);
      return;
    }
    case "scriptResult":
    case "gestureCommitted":
    case "viewSettingsApplied":
      renderer?.markDirty([], doc);
      return;
    default:
      return;
  }
}

/** Drop the tiles of documents no longer open (a load replaced one, or
 *  one closed). */
function forgetClosedDocuments(): void {
  if (!worker || !renderer || !worker.activeDocument) return;
  const replyJson = worker.handleMessage(
    JSON.stringify({
      seq: 0,
      protocol: PROTOCOL_VERSION,
      kind: "requestDocuments",
    }),
  );
  if (!replyJson) return;
  const reply = JSON.parse(replyJson) as WorkerToMain;
  if (reply.kind !== "documents") return;
  const open = reply.payload.docs.map((d) => d.docId);
  renderer.retainDocuments(open);
  for (const doc of [...composing])
    if (!open.includes(doc)) composing.delete(doc);
}

/**
 * v84 (engine ADR 1314) — the steps of a progressive composition. Each is
 * one task: the pages in view first (the renderer's last draw, so a camera
 * move between two steps changes what the next one lays out), then the
 * whole document's build, which makes the document final. Messages are
 * served between the steps; nothing is queued that a camera move could
 * make stale. Each step's `compositionProgress` goes to the main thread as
 * an unsolicited notification.
 */
let composeTimer: ReturnType<typeof setTimeout> | null = null;
/** v93 (engine ADR 1396) — the documents still provisional, in the order
 *  they opened; the active one composes first. */
const composing = new Set<string>();

function scheduleCompose(delayMs: number): void {
  if (composeTimer !== null || engineTrap !== null) return;
  composeTimer = setTimeout(composeStep, delayMs);
}

function composeStep(): void {
  composeTimer = null;
  if (!worker) return;
  const doc =
    activeDoc !== null && composing.has(activeDoc)
      ? activeDoc
      : ([...composing][0] ?? null);
  const shown = doc === null || doc === activeDoc;
  const replyJson = worker.handleMessage(
    JSON.stringify({
      seq: 0,
      protocol: PROTOCOL_VERSION,
      ...(doc !== null ? { doc } : {}),
      kind: "composeNext",
      payload: { priority: shown ? (renderer?.priorityPages() ?? []) : [] },
    }),
  );
  if (!replyJson) return;
  const reply = JSON.parse(replyJson) as WorkerToMain;
  if (reply.kind !== "compositionProgress") {
    // The document closed meanwhile: the others go on.
    if (doc !== null) composing.delete(doc);
    if (composing.size > 0) scheduleCompose(0);
    return;
  }
  const p = reply.payload;
  if (renderer && shown) {
    if (p.pageStructureChanged) renderer.refreshLayout();
    if (p.done) renderer.markDirty([]);
    else if (p.pageIds.length > 0) renderer.markDirty(p.pageIds);
  } else if (renderer && doc !== null) {
    renderer.markDirty(p.done || p.pageStructureChanged ? [] : p.pageIds, doc);
  }
  postBack({ ...reply, seq: null });
  if (p.done) {
    if (doc !== null) composing.delete(doc);
    if (shown) scheduleResolution();
    if (composing.size > 0) scheduleCompose(0);
    return;
  }
  // A step that composed nothing (a gesture holds the document) waits.
  scheduleCompose(p.pageIds.length > 0 ? 0 : 50);
}

/** Journal what the worker's caches hold now: the engine's decoded
 *  pictures (engine ADR 1311), the CPU tiles and the GPU page scenes. */
function recordCaches(): void {
  const c = worker?.perfCounters?.() ?? {};
  workerJournal.record({
    code: "worker.caches",
    data: {
      imageBytes: c.imageStoreBytes ?? 0,
      imagePeakBytes: c.imageStorePeakBytes ?? 0,
      imageBudget: c.imageStoreBudget ?? 0,
      imageEntries: c.imageStoreEntries ?? 0,
      imageDecodes: c.imageStoreDecodes ?? 0,
      imageEvictions: c.imageStoreEvictions ?? 0,
      tileBytes: renderer?.tileBytes() ?? 0,
      scenes: worker?.sceneCacheSize?.() ?? 0,
    },
  });
}

function dispatchError(seq: number, details: string): void {
  postBack({
    seq,
    protocol: PROTOCOL_VERSION,
    kind: "warning",
    payload: { kind: "dispatchError", details },
  });
}

/** v66 — run one binary door. */
function dispatchDirect(w: CanvasWorkerInstance, m: DirectMessage): void {
  const missing = () =>
    dispatchError(
      m.seq,
      `direct ${m.op}: this canvas-wasm has no binary door (protocol < 66)`,
    );
  const settle = (replyJson: string) => {
    const reply = JSON.parse(replyJson) as WorkerToMain;
    postBack(reply);
    applyReplyEffects(reply);
  };
  const doc = m.doc ?? undefined;
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  switch (m.op) {
    case "submitSceneImage": {
      if (!w.submitSceneImageDirect) return missing();
      const [x, y, dw, dh] = m.dest;
      settle(
        w.submitSceneImageDirect(
          m.seq,
          m.elementId,
          m.caller ?? undefined,
          m.rgba,
          m.width,
          m.height,
          x,
          y,
          dw,
          dh,
          doc,
        ),
      );
      return;
    }
    case "submitSceneImageTiles": {
      if (!w.submitSceneImageTilesDirect) return missing();
      const { rects, rgba } = packSceneTiles(m.tiles);
      settle(
        w.submitSceneImageTilesDirect(
          m.seq,
          m.elementId,
          m.caller ?? undefined,
          rects,
          rgba,
          doc,
        ),
      );
      return;
    }
    case "writePagedPart": {
      if (!w.writePagedPartDirect) return missing();
      settle(
        w.writePagedPartDirect(
          m.seq,
          m.path,
          m.caller ?? undefined,
          m.bytes,
          doc,
        ),
      );
      return;
    }
    case "mutateWithBytes": {
      if (!w.mutateWithBytesDirect) return missing();
      settle(w.mutateWithBytesDirect(m.seq, m.mutationJson, m.bytes, doc));
      return;
    }
    case "amendWithBytes": {
      if (!w.amendWithBytesDirect) return missing();
      settle(
        w.amendWithBytesDirect(
          m.seq,
          m.appliedSeq,
          m.mutationJson,
          m.bytes,
          doc,
        ),
      );
      return;
    }
    case "readPagedPart": {
      if (!w.readPagedPartDirect) return missing();
      const bytes = w.readPagedPartDirect(m.path, doc) ?? null;
      scope.postMessage(
        { kind: "directBytesReply", seq: m.seq, bytes },
        bytes ? [bytes.buffer] : [],
      );
      return;
    }
    case "placedAssetBytes": {
      if (!w.placedAssetBytesDirect) return missing();
      const asset = w.placedAssetBytesDirect(m.elementId, doc) ?? null;
      scope.postMessage(
        { kind: "directBytesReply", seq: m.seq, asset },
        asset ? [asset.encoded.buffer] : [],
      );
      return;
    }
    case "registerFont": {
      if (!w.registerFontDirect) return missing();
      settle(
        w.registerFontDirect(
          m.seq,
          m.family,
          m.style ?? undefined,
          m.bytes,
          m.scope ?? undefined,
          doc,
        ),
      );
      return;
    }
    case "decodeImage": {
      if (!w.decodeImageDirect) return missing();
      const asset =
        w.decodeImageDirect(
          m.bytes,
          m.maxDim ?? undefined,
          m.page ?? undefined,
        ) ?? null;
      scope.postMessage(
        { kind: "directBytesReply", seq: m.seq, asset },
        asset ? [asset.rgba.buffer] : [],
      );
      return;
    }
    case "pictureInfo": {
      if (!w.pictureInfoDirect) return missing();
      const asset = w.pictureInfoDirect(m.bytes, m.page ?? undefined) ?? null;
      scope.postMessage({ kind: "directBytesReply", seq: m.seq, asset });
      return;
    }
  }
}

const messageQueue: IncomingMessage[] = [];
let pumping = false;

const seqOf = (data: IncomingMessage): number | null =>
  data.kind === "channel"
    ? data.msg.seq
    : data.kind === "direct" || data.kind === "loadDocumentBinary"
      ? data.seq
      : null;

/** Tell the main thread the engine trapped (fatal there), for the request
 *  `seq` when one was being answered. */
function postEngineTrap(seq: number | null): void {
  postBack({
    seq,
    protocol: PROTOCOL_VERSION,
    kind: "warning",
    payload: { kind: ENGINE_TRAPPED, details: engineTrap ?? "" },
  });
}

/** The engine trapped: nothing calls it again. The loops that call it on
 *  their own (the render loop, the gesture drain, the background
 *  composition, the resolver) stop here; queued and later requests are
 *  answered with the trap instead of being dispatched. */
function haltEngine(err: unknown): void {
  engineTrap = String(err);
  renderer?.stop();
  if (gestureDrainHandle !== null) clearTimeout(gestureDrainHandle);
  gestureDrainHandle = null;
  if (composeTimer !== null) clearTimeout(composeTimer);
  composeTimer = null;
  if (resolutionTimer !== null) clearTimeout(resolutionTimer);
  resolutionTimer = null;
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (messageQueue.length > 0) {
      const data = messageQueue.shift()!;
      if (engineTrap !== null) {
        // The instance is poisoned: answer, never dispatch.
        postEngineTrap(seqOf(data));
        continue;
      }
      try {
        await dispatch(data);
      } catch (err) {
        if (isEngineTrap(err)) {
          // A trap is not one request's failure: the instance cannot be
          // used again. Reported as fatal, with the request it ended.
          haltEngine(err);
          postEngineTrap(seqOf(data));
          continue;
        }
        // Surface the failure but keep draining — a hung pump strands
        // every subsequent message (e.g. a failing attachCanvas would
        // block every requestSnapshot behind it).
        // Carry the failed request's seq (channel, direct and binary-load
        // messages have one), so the client rejects THAT caller instead of
        // leaving it pending (finding WRK-1: a throwing load was reported
        // with no seq and never settled).
        postBack({
          seq: seqOf(data),
          protocol: PROTOCOL_VERSION,
          kind: "warning",
          payload: {
            kind: "dispatchError",
            details: `${data.kind}: ${String(err)}`,
          },
        });
      }
    }
  } finally {
    pumping = false;
  }
}

self.addEventListener("message", (event: MessageEvent) => {
  const data = event.data as
    IncomingMessage | { kind: "engineWasm"; url: string };
  if (data.kind === "engineWasm") {
    startInit(data.url);
    return;
  }
  startInit(undefined);
  messageQueue.push(data);
  void pump();
});

async function dispatch(data: IncomingMessage): Promise<void> {
  if (data.kind === "cameraSab") {
    cameraBuffer = new CameraBuffer(data.buffer);
    return;
  }
  if (data.kind === "gestureSab") {
    gestureBuffer = new GestureBuffer(data.buffer);
    startGestureDrain();
    return;
  }
  if (data.kind === "gesturePush") {
    // No shared memory: the sample came by message, and the buffer is this
    // worker's own.
    const { handle, delta, modifiers } = data;
    gestureBuffer?.push(BigInt(handle), delta[0], delta[1], modifiers);
    return;
  }
  if (data.kind === "dataBridge") {
    await initPromise;
    const buffer = data.buffer;
    worker?.setScriptDataBridge?.(
      buffer
        ? createDataBridgeCaller(buffer, (message) =>
            (self as unknown as DedicatedWorkerGlobalScope).postMessage(
              message,
            ),
          )
        : undefined,
    );
    return;
  }
  if (data.kind === "setSnapshotBackend") {
    snapshotBackend = data.backend;
    return;
  }
  if (data.kind === "simulateGpuLoss") {
    await initPromise;
    worker?.simulateGpuLoss?.();
    return;
  }
  if (data.kind === "snapshotBackendInfo") {
    await initPromise;
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({
      kind: "snapshotBackendInfoReply",
      seq: data.seq,
      requested: snapshotBackend,
      gpuReady: worker?.gpuReady?.() ?? false,
      last: lastSnapshotBackend,
    });
    return;
  }
  if (data.kind === "channel" && data.msg.kind === "requestSnapshot") {
    await initPromise;
    if (await snapshotOnGpu(data.msg)) return;
    lastSnapshotBackend = "cpu";
    // Fall through to `handleMessage`: the CPU rasterizer answers.
  }
  if (data.kind === "journalDrain") {
    // Drain, never stream: the cost lands when somebody actually looks
    // (panel open, export), not on the render loop. Each drain says what
    // the worker's caches hold at that moment (editor ADR 1232, PRF-004).
    recordCaches();
    const drained = drainWorkerJournal();
    postBack({
      kind: "journalDrainReply",
      seq: data.seq,
      entries: drained.entries,
      ledger: drained.ledger,
      epochWallMs: drained.epochWallMs,
    } as unknown as WorkerToMain);
    return;
  }
  if (data.kind === "attachCanvas") {
    await initPromise;
    if (!cameraBuffer) {
      pendingAttach = data;
      return;
    }
    await attachRenderer(data.canvas, data.dpr, data.cssWidth, data.cssHeight);
    return;
  }
  if (data.kind === "attachView") {
    await initPromise;
    const host = {
      ...viewHost,
      adapter: () =>
        webgpuAdapterAvailable(
          data.cpu
            ? "the cells of a frame are drawn on the CPU"
            : "a worksheet cannot be shown",
        ),
      drawn: standIns.ask,
    };
    const served = await serveView(data, host, (v) => views.delete(v));
    if (served) views.add(served);
    return;
  }
  if (data.kind === "startViewPdf") {
    await initPromise;
    viewPdf?.end();
    viewPdf = serveViewPdf(data, viewHost);
    return;
  }
  if (data.kind === "direct") {
    await initPromise;
    if (!worker) {
      dispatchError(data.seq, `direct ${data.op}: worker not initialised`);
      return;
    }
    dispatchDirect(worker, data);
    return;
  }
  if (data.kind === "loadDocumentBinary") {
    await initPromise;
    if (!worker) {
      (self as unknown as DedicatedWorkerGlobalScope).postMessage({
        kind: "loadDocumentBinaryReply",
        seq: data.seq,
        replyJson: JSON.stringify({
          seq: data.seq,
          protocol: PROTOCOL_VERSION,
          kind: "loadFailed",
          payload: {
            error: { kind: "parse", message: "worker not initialised" },
          },
        }),
      });
      return;
    }
    const replyJson = worker.loadDocumentDirect(
      data.seq,
      data.bytes,
      data.font ?? undefined,
      data.cmykIccProfile ?? undefined,
      data.firstPages ? new Uint32Array(data.firstPages) : undefined,
      data.doc ?? undefined,
      data.open ?? undefined,
    );
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({
      kind: "loadDocumentBinaryReply",
      seq: data.seq,
      replyJson,
    });
    // Mirror the post-load side-effects of the JSON channel:
    // refresh the renderer's page layout + run the Tier 3 resolver.
    try {
      const reply = JSON.parse(replyJson) as WorkerToMain;
      if (reply.kind === "documentLoaded") {
        applyReplyEffects(reply);
        // v84 (engine ADR 1314) — a provisional document: compose the rest.
        if (reply.payload.provisional) {
          composing.add(reply.doc ?? reply.payload.docId);
          scheduleCompose(0);
        }
      }
    } catch (e) {
      // A trap is the pump's to report (fatal), not a warning here.
      if (isEngineTrap(e)) throw e;
      console.warn("loadDocumentBinary post-process:", e);
    }
    return;
  }
  if (data.kind === "renderPageVelloPng") {
    await initPromise;
    let pngBytes: Uint8Array | undefined;
    if (worker?.renderPageVelloPng) {
      try {
        pngBytes = await worker.renderPageVelloPng(data.pageId, data.dpi);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn("renderPageVelloPng threw:", err);
      }
    }
    // The PNG is a fresh `Uint8Array` of the glue's: it goes as bytes on
    // a transferred buffer, never as a `number[]`.
    const reply = velloPngReply(data.seq, pngBytes);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(
      reply.message,
      reply.transfer,
    );
    return;
  }
  if (data.kind === "resizeCanvas") {
    if (renderer) {
      renderer.applySize(data.dpr, data.cssWidth, data.cssHeight);
    }
    if (worker?.resizeGpu) {
      const w = Math.max(1, Math.round(data.cssWidth * data.dpr));
      const h = Math.max(1, Math.round(data.cssHeight * data.dpr));
      worker.resizeGpu(w, h);
    }
    return;
  }

  if (data.kind === "setPasteboard") {
    if (!/^#[0-9a-f]{6}$/i.test(data.color)) return;
    pasteboard = data.color;
    // Before the engine is up the colour waits for `attachRenderer`.
    if (worker) applyPasteboard(worker);
    renderer?.setBackground(pasteboard);
    return;
  }

  // S-13 (K-7) — text measurement rides the typed `channel` envelope
  // but is served by the dedicated `CanvasWorker.measureText` query
  // (the v38 wasm method) rather than the generic `handleMessage`
  // dispatch: it returns a plain JS object, not a JSON envelope. Reply
  // with the `measureTextResult` wire kind, correlated on `seq`. A
  // `null` shaper result (no document / unresolved face) normalises to
  // zeroed metrics so the `measureTextResult` payload stays total.
  if (data.kind === "channel" && data.msg.kind === "requestMeasureText") {
    await initPromise;
    if (!worker) return;
    const { family, style, text, sizePt } = data.msg.payload;
    const metrics = worker.measureText(family, style ?? null, text, sizePt);
    postBack({
      seq: data.msg.seq,
      protocol: PROTOCOL_VERSION,
      kind: "measureTextResult",
      payload: metrics ?? { advance: 0, ascender: 0, descender: 0 },
    });
    return;
  }

  // D-27 — the batched measure. An EDITOR-LOCAL channel kind, not an engine
  // wire kind: it is served here, before `handleMessage`, by looping the
  // same `measureText` shaper, so many strings cost one postMessage each
  // way instead of one per string. Same zeroing of a null answer.
  const local =
    data.kind === "channel"
      ? (data.msg as unknown as {
          kind: string;
          seq: number;
          payload?: {
            family: string;
            style?: string | null;
            texts: string[];
            sizePt: number;
          };
        })
      : null;
  if (local && local.kind === "requestMeasureTextBatch" && local.payload) {
    await initPromise;
    if (!worker) return;
    const { family, style, texts, sizePt } = local.payload;
    const zero = { advance: 0, ascender: 0, descender: 0 };
    const metrics = texts.map((text) => {
      const m = worker!.measureText(family, style ?? null, text, sizePt);
      return m
        ? { advance: m.advance, ascender: m.ascender, descender: m.descender }
        : zero;
    });
    postBack({
      seq: local.seq,
      protocol: PROTOCOL_VERSION,
      kind: "measureTextBatchResult",
      payload: { metrics },
    } as unknown as WorkerToMain);
    return;
  }

  // Default: the typed JSON channel.
  await initPromise;
  if (!worker) {
    return;
  }
  // A commit can arrive between the pointer's last SAB update and the
  // drain tick that would apply it; the gesture then committed one
  // pointer sample short of where the pointer let go. Apply it first.
  if (data.kind === "channel" && data.msg.kind === "commitGesture") {
    drainGestureSab();
  }
  // An export's file crosses as bytes on a moved buffer, in the reply's
  // own byte field: never as a `number[]` inside JSON text.
  if (data.kind === "channel" && DETACHED_REPLY_KINDS.has(data.msg.kind)) {
    const out = answerDetached(worker, JSON.stringify(data.msg));
    if (out) {
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(
        out.reply,
        out.transfer,
      );
      applyReplyEffects(out.reply as WorkerToMain);
    }
    return;
  }
  const replyJson = worker.handleMessage(JSON.stringify(data.msg));
  if (replyJson) {
    const reply = JSON.parse(replyJson) as WorkerToMain;
    postBack(reply);
    applyReplyEffects(reply);
  }
}

/**
 * Whether the browser hands out a WebGPU adapter at all.
 *
 * `initGpu` gets the OffscreenCanvas's WebGPU context before it asks for
 * an adapter, and a canvas with a WebGPU context never returns a 2D
 * context afterwards. Where `navigator.gpu` exists but no adapter does
 * (a blocklisted GPU, a virtual machine, `--disable-gpu`, Playwright's
 * bundled Chromium), a failed `initGpu` therefore left the CPU fallback
 * nothing to draw on: the viewport stayed blank under a "CPU" badge.
 * Asking first keeps the canvas free for the 2D path when WebGPU cannot
 * render. (A device or renderer failure after a granted adapter still
 * binds the canvas; that case is left to the GPU surface itself.)
 */
async function webgpuAdapterAvailable(
  without = "the canvas renders on the CPU",
): Promise<boolean> {
  const gpu = (
    navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }
  ).gpu;
  if (!gpu) {
    console.warn(`WebGPU: not available; ${without}`);
    return false;
  }
  try {
    if ((await gpu.requestAdapter()) != null) return true;
  } catch {
    // A throwing `requestAdapter` is no adapter, as a null one is.
  }
  console.warn(`WebGPU: no adapter; ${without}`);
  return false;
}

/** The engine's share of the pasteboard: it clears a presented frame with
 *  it (the CPU path's renderer has its own). */
function applyPasteboard(to: CanvasWorkerInstance): void {
  if (pasteboard === null) return;
  const rgb = parseInt(pasteboard.slice(1), 16);
  to.setPasteboard?.((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
}

async function attachRenderer(
  canvas: OffscreenCanvas,
  dpr: number,
  cssWidth: number,
  cssHeight: number,
): Promise<void> {
  if (!worker || !cameraBuffer) return;
  if (renderer) {
    renderer.stop();
  }

  // GPU-first attempt: a successful `initGpu` claims the
  // OffscreenCanvas's WebGPU context. The order matters — once
  // `getContext("2d")` is called, requesting WebGPU on the same canvas
  // is illegal. The reverse holds too: `initGpu` binds the canvas to
  // WebGPU BEFORE it asks for an adapter, so a failed `initGpu` can
  // leave the canvas with no 2D context for the CPU path. That is why
  // the adapter is asked for first (see `webgpuAdapterAvailable`).
  let gpuActive = false;
  if (worker.initGpu && !gpuDisabled && (await webgpuAdapterAvailable())) {
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    try {
      gpuActive = await worker.initGpu(canvas, w, h);
    } catch (err) {
      console.warn("initGpu threw:", err);
      gpuActive = false;
    }
  }

  const wasmShim: RendererWasm = {
    pageCount: () => worker!.pageCount(),
    pageInfo: (index) =>
      worker!.pageInfo(index) as unknown as PageInfo | undefined,
    renderTilePng: (pageId, widthPx) => worker!.renderTilePng(pageId, widthPx),
    screenExtent: (pageId, widthPx) => worker!.screenExtent?.(pageId, widthPx),
    pageComposed: (index) => worker!.pageComposed?.(index) ?? true,
    presentFrame:
      gpuActive && worker.presentFrame
        ? (s, x, y, d, r) => worker!.presentFrame!(s, x, y, d, r)
        : undefined,
    gpuLost:
      gpuActive && worker.gpuLostReason
        ? () => worker!.gpuLostReason!() !== undefined
        : undefined,
  };

  applyPasteboard(worker);
  renderer = new WorkerRenderer(
    canvas,
    wasmShim,
    cameraBuffer,
    dpr,
    cssWidth,
    cssHeight,
    {
      gpuActive,
      ...(pasteboard !== null ? { background: pasteboard } : {}),
      onPresentFailed: gpuActive ? () => void handleGpuLoss() : undefined,
    },
  );
  activeDoc = worker.activeDocument?.() ?? null;
  renderer.setDocument(activeDoc ?? "");
  if (worker.pageCount() > 0) {
    renderer.refreshLayout();
  }
  renderer.start();
  // Notify the main thread so the HUD can show the GPU/CPU badge
  // and the developer console can confirm initGpu's outcome.
  postBack({
    seq: null,
    protocol: PROTOCOL_VERSION,
    kind: "attachReady",
    payload: { gpuActive, sceneCacheBudget: 200 },
  });
}

/**
 * Set once a lost GPU device could not be replaced: every later canvas
 * draws on the CPU, with no second `initGpu`.
 */
let gpuDisabled = false;
let recoveringGpu = false;

function warn(kind: string, details: string) {
  postBack({
    seq: null,
    protocol: PROTOCOL_VERSION,
    kind: "warning",
    payload: { kind, details },
  });
}

/**
 * A present failed in GPU mode. A skipped frame needs nothing; a LOST
 * device (a GPU-process crash, a driver reset) never presents again, and
 * the HUD would keep saying "GPU" over a blank canvas. So: ask the
 * browser for a new device on the same canvas; if it grants one, the
 * cached scenes draw again. If not, the canvas keeps its WebGPU context
 * and cannot draw 2D, so the main thread is asked for a NEW canvas
 * (`canvasNeeded`), which attaches on the CPU path, and the HUD says CPU.
 * Snapshots fall to the CPU at once either way (`gpuReady` is false
 * after a loss).
 */
async function handleGpuLoss(): Promise<void> {
  if (!worker || recoveringGpu) return;
  const reason = worker.gpuLostReason?.();
  if (!reason) return; // a skipped frame, not a loss
  recoveringGpu = true;
  try {
    warn(
      "gpuLost",
      `the GPU device was lost (${reason}); requesting a new one`,
    );
    const recovered = (await worker.recoverGpu?.().catch(() => false)) ?? false;
    if (recovered) {
      warn("gpuRecovered", "a new GPU device draws the canvas");
      renderer?.markDirty();
      postBack({
        seq: null,
        protocol: PROTOCOL_VERSION,
        kind: "attachReady",
        payload: { gpuActive: true, sceneCacheBudget: 200 },
      });
      return;
    }
    gpuDisabled = true;
    renderer?.stop();
    postBack({
      seq: null,
      protocol: PROTOCOL_VERSION,
      kind: "attachReady",
      payload: { gpuActive: false, sceneCacheBudget: 200 },
    });
    warn(
      "canvasNeeded",
      "no new GPU device was granted; the canvas draws on the CPU",
    );
  } finally {
    recoveringGpu = false;
  }
}

function postBack(msg: WorkerToMain) {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
}

// Step 5d/5e — gesture SAB drain loop. Polls the gesture buffer
// every 8ms (~120 Hz so pointer-rate updates land in the next
// tick). On a fresh record the wasm `updateGestureRaw` applies
// the delta directly — no JSON envelope, no postMessage in. The
// returned JSON carries the dirty page set + the active snap
// guides; 5e surfaces those as an unsolicited
// `gestureSnapLines` notification so the overlay can still
// render guides while the gesture takes the SAB hot path.
const GESTURE_DRAIN_INTERVAL_MS = 8;

interface GestureRawOutcome {
  pageIds: string[];
  snapLines: SnapLine[];
  /** Protocol 80 — Alt held on a selection that cannot be copied. */
  duplicateRefused?: DuplicateRefusal;
  /** Where the gesture's targets lie in this preview (engine ADR 1518). */
  geometry: ElementGeometryItem[];
}

function startGestureDrain() {
  if (gestureDrainHandle !== null || engineTrap !== null) return;
  const tick = () => {
    gestureDrainHandle = setTimeout(tick, GESTURE_DRAIN_INTERVAL_MS);
    drainGestureSab();
  };
  tick();
}

/** Apply the gesture SAB's latest update, if one is waiting. */
function drainGestureSab() {
  if (!worker || !gestureBuffer) return;
  const record = gestureBuffer.drainLatest();
  if (!record) return;
  const handleLo = Number(record.handle & 0xffff_ffffn);
  const handleHi = Number((record.handle >> 32n) & 0xffff_ffffn);
  let mods = 0;
  if (record.modifiers.shift) mods |= 0b001;
  if (record.modifiers.alt) mods |= 0b010;
  if (record.modifiers.disableSnap) mods |= 0b100;
  const scale = cameraBuffer?.read().scale ?? 0;
  const outcomeJson = worker.updateGestureRaw(
    handleLo,
    handleHi,
    record.dx,
    record.dy,
    mods,
    scale > 0 ? scale : 0,
  );
  if (!outcomeJson) {
    // Stale handle or no document. The main thread's
    // `cancelGesture` path will clear the overlay separately.
    return;
  }
  let outcome: GestureRawOutcome;
  try {
    outcome = JSON.parse(outcomeJson) as GestureRawOutcome;
  } catch (e) {
    console.warn("updateGestureRaw outcome parse failed:", e);
    return;
  }
  renderer?.markDirty(outcome.pageIds);
  // Empty `snapLines` is meaningful — the gesture left a
  // previously-snapped axis and the overlay must clear its stale
  // guides. Post unconditionally so subscribers see every drain.
  postBack({
    seq: null,
    protocol: PROTOCOL_VERSION,
    kind: "gestureSnapLines",
    payload: {
      snapLines: outcome.snapLines,
      ...(outcome.duplicateRefused
        ? { duplicateRefused: outcome.duplicateRefused }
        : {}),
    },
  });
  const notice: GestureGeometryNotice = {
    kind: "gestureGeometry",
    handle: Number(record.handle),
    items: outcome.geometry,
  };
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(notice);
}
