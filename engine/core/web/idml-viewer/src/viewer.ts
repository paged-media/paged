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

import {
  clampScroll,
  clampZoom,
  currentPageAt,
  fitPage,
  scrollToPage,
  zoomAt,
  type Camera,
  type Viewport,
  type ZoomLimits,
} from "./camera.js";
import { Emitter } from "./events.js";
import { attachInput, type InputOptions } from "./input.js";
import {
  adaptSession,
  type SessionDiagnostics,
  type SessionPagesLayout,
  type SessionRaster,
  type ViewerSessionApi,
  type ViewerSessionLike,
} from "./session.js";

/** Structured load/init failure. */
export type ViewerErrorCode = "PARSE_ERROR" | "UNSUPPORTED" | "GPU_UNAVAILABLE";

export class ViewerError extends Error {
  readonly code: ViewerErrorCode;
  readonly diagnostics: SessionDiagnostics | undefined;

  constructor(
    code: ViewerErrorCode,
    message: string,
    diagnostics?: SessionDiagnostics,
  ) {
    super(message);
    this.name = "ViewerError";
    this.code = code;
    this.diagnostics = diagnostics;
  }
}

/**
 * How the pages are laid out: one page at a time, every page in one column
 * (the default), or the pages of a spread side by side with the spreads in
 * one column, as a layout editor shows a document with facing pages.
 */
export type LayoutMode = "single" | "continuous" | "spreads";

export interface ViewerEvents extends Record<string, unknown> {
  loaded: { pageCount: number };
  pageChanged: { page: number };
  zoomChanged: { zoom: number };
  scrollChanged: { x: number; y: number };
  error: ViewerError;
}

export interface CreateViewerOptions {
  canvas: HTMLCanvasElement;
  /**
   * The wasm session (or a factory). Embedders typically pass
   * `createSessionFromBundledWasm`, or `await ViewerSession.new()` from
   * `@paged-media/viewer/session` after `init(wasmUrl)`; tests pass a fake.
   * Either naming of the session's methods is accepted (`adaptSession`).
   */
  session:
    | ViewerSessionLike
    | ViewerSessionApi
    | (() => Promise<ViewerSessionLike | ViewerSessionApi>);
  /** Zoom clamps in CSS px per pt. Default `{ min: 0.1, max: 8 }`. */
  zoomLimits?: Partial<ZoomLimits>;
  /** Input lanes; each defaults to enabled. */
  input?: InputOptions;
  /** Initial layout mode. Default `"continuous"`. */
  layoutMode?: LayoutMode;
  /**
   * Frame scheduler — injectable for tests. Defaults to
   * `requestAnimationFrame` (microtask fallback off-DOM).
   */
  schedule?: (frame: () => void) => void;
  /**
   * A fixed device pixel ratio. Without it the viewer reads
   * `window.devicePixelRatio` and follows its changes (a browser zoom, a
   * move to another screen).
   */
  devicePixelRatio?: number;
}

export interface Viewer {
  /**
   * Load a document. A load still pending when the viewer is disposed, or
   * when a later `load` starts, settles without touching the session and
   * without an event: the later call owns the viewer.
   */
  load(source: ArrayBuffer | Uint8Array | Blob | string): Promise<void>;
  /**
   * Register a font face for the documents loaded after this call
   * (the session's `register_font`).
   */
  registerFont(
    family: string,
    style: string | undefined,
    bytes: Uint8Array,
  ): void;
  /**
   * Re-measure the canvas and the device pixel ratio and present again.
   * The viewer does this by itself where the browser has `ResizeObserver`
   * and `matchMedia`; call it after a size change it cannot see.
   */
  resize(): void;

  readonly zoom: number;
  setZoom(zoom: number, opts?: { anchor?: { x: number; y: number } }): void;
  zoomIn(): void;
  zoomOut(): void;
  fit(mode: "page" | "width"): void;
  readonly minZoom: number;
  readonly maxZoom: number;

  readonly scroll: { x: number; y: number };
  scrollTo(x: number, y: number): void;
  scrollBy(dx: number, dy: number): void;

  readonly pageCount: number;
  readonly currentPage: number;
  goToPage(index: number): void;
  layoutMode(mode?: LayoutMode): LayoutMode;
  renderPageThumbnail(
    index: number,
    opts?: { width?: number },
  ): Promise<SessionRaster>;

  on<K extends keyof ViewerEvents>(
    event: K,
    listener: (payload: ViewerEvents[K]) => void,
  ): () => void;

  dispose(): void;
}

const ZOOM_STEP = Math.SQRT2;

function mapDiagnostics(diags: SessionDiagnostics): ViewerError {
  const first = diags.messages.find((m) => m.severity === "error");
  const code: ViewerErrorCode =
    first?.code === "no_gpu" ||
    first?.code === "gpu_init" ||
    first?.code === "gpu_lost"
      ? "GPU_UNAVAILABLE"
      : first?.code === "open" || first?.code === "build"
        ? "PARSE_ERROR"
        : "UNSUPPORTED";
  return new ViewerError(code, first?.message ?? "load failed", diags);
}

async function sourceBytes(
  source: ArrayBuffer | Uint8Array | Blob | string,
): Promise<Uint8Array> {
  if (typeof source === "string") {
    const res = await fetch(source);
    if (!res.ok) {
      throw new ViewerError(
        "PARSE_ERROR",
        `fetch ${source}: ${res.status} ${res.statusText}`,
      );
    }
    return new Uint8Array(await res.arrayBuffer());
  }
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  return new Uint8Array(await source.arrayBuffer());
}

export async function createViewer(
  options: CreateViewerOptions,
): Promise<Viewer> {
  const { canvas } = options;
  let session: ViewerSessionApi;
  try {
    session = adaptSession(
      typeof options.session === "function"
        ? await options.session()
        : options.session,
    );
  } catch (e) {
    throw new ViewerError(
      "GPU_UNAVAILABLE",
      e instanceof Error ? e.message : String(e),
    );
  }

  const limits: ZoomLimits = {
    min: options.zoomLimits?.min ?? 0.1,
    max: options.zoomLimits?.max ?? 8,
  };
  const readDpr = (): number =>
    options.devicePixelRatio ??
    (typeof window !== "undefined" && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1);
  let dpr = readDpr();
  const schedule =
    options.schedule ??
    (typeof requestAnimationFrame === "function"
      ? (frame: () => void) => void requestAnimationFrame(frame)
      : (frame: () => void) => void queueMicrotask(frame));

  const events = new Emitter<ViewerEvents>();

  let layout: SessionPagesLayout = { gapPt: 0, pages: [] };
  let camera: Camera = { zoom: 1, x: 0, y: 0 };
  let mode: LayoutMode = options.layoutMode ?? "continuous";
  let page = 0;
  let bound = false;
  let disposed = false;
  let frameQueued = false;
  /** The canvas size the session's surface was last given (CSS px). */
  let surface: Viewport = { width: 0, height: 0 };
  let surfaceDpr = dpr;
  /** Counts `load` calls: a load acts only while it is the latest one. */
  let generation = 0;
  let binding: Promise<SessionDiagnostics> | null = null;

  function viewport(): Viewport {
    return {
      width: canvas.clientWidth || canvas.width || 1,
      height: canvas.clientHeight || canvas.height || 1,
    };
  }

  /** Layout the camera works against — single mode sees one page at y=0. */
  function activeLayout(): SessionPagesLayout {
    if (mode !== "single") return layout;
    const p = layout.pages[page];
    return p
      ? { gapPt: layout.gapPt, pages: [{ ...p, xPt: 0, yPt: 0, index: 0 }] }
      : { gapPt: layout.gapPt, pages: [] };
  }

  /** Tell the session which arrangement the mode shows. */
  function arrange(): void {
    session.setPageArrangement?.(mode === "spreads");
  }
  arrange();

  function requestFrame(): void {
    if (frameQueued || disposed || !bound) return;
    frameQueued = true;
    schedule(() => {
      frameQueued = false;
      if (disposed) return;
      // The surface is resized in the frame that draws into it, so a
      // resize never leaves a cleared canvas on screen for a frame.
      const view = viewport();
      if (
        view.width !== surface.width ||
        view.height !== surface.height ||
        dpr !== surfaceDpr
      ) {
        surface = view;
        surfaceDpr = dpr;
        session.resize(view.width, view.height, dpr);
      }
      const diags = session.present(
        camera.zoom,
        camera.x,
        camera.y,
        dpr,
        mode === "single" ? page : null,
      );
      if (diags.ok) return;
      if (diags.messages.some((m) => m.code === "gpu_lost")) {
        void recoverFromGpuLoss(diags);
        return;
      }
      events.emit("error", mapDiagnostics(diags));
    });
  }

  // A lost device (a GPU-process crash, a driver reset) fails every
  // present until a new one is bound. Ask for one once; when the browser
  // grants it the page draws again, otherwise the viewer says the GPU is
  // gone rather than leaving a stale canvas.
  let recovering = false;
  async function recoverFromGpuLoss(diags: SessionDiagnostics): Promise<void> {
    if (recovering) return;
    recovering = true;
    const recovered =
      (await session.recoverGpu?.().catch(() => false)) ?? false;
    recovering = false;
    if (disposed) return;
    if (recovered) {
      requestFrame();
      return;
    }
    events.emit("error", mapDiagnostics(diags));
  }

  function applyCamera(next: Camera, force = false): void {
    if (disposed) return;
    const clamped = clampScroll(next, activeLayout(), viewport());
    const zoomChanged = clamped.zoom !== camera.zoom;
    const scrollChanged = clamped.x !== camera.x || clamped.y !== camera.y;
    if (!zoomChanged && !scrollChanged && !force) return;
    camera = clamped;
    if (zoomChanged) events.emit("zoomChanged", { zoom: camera.zoom });
    if (scrollChanged)
      events.emit("scrollChanged", { x: camera.x, y: camera.y });
    if (mode !== "single") {
      const now = currentPageAt(camera, layout, viewport());
      if (now !== page) {
        page = now;
        session.setPage(page);
        events.emit("pageChanged", { page });
      }
    }
    requestFrame();
  }

  function setPage(index: number): void {
    if (disposed) return;
    const clamped = Math.max(0, Math.min(layout.pages.length - 1, index));
    if (clamped === page && layout.pages.length > 0) return;
    page = clamped;
    session.setPage(page);
    events.emit("pageChanged", { page });
    if (mode !== "single") {
      applyCamera(scrollToPage(camera, layout, page, viewport()), true);
    } else {
      applyCamera(fitPage(activeLayout(), 0, "page", viewport(), limits), true);
    }
  }

  const detachInput = attachInput(canvas, options.input ?? {}, {
    zoomAt: (factor, anchor) =>
      applyCamera(
        zoomAt(camera, camera.zoom * factor, limits, viewport(), anchor),
      ),
    panBy: (dx, dy) =>
      applyCamera({ zoom: camera.zoom, x: camera.x + dx, y: camera.y + dy }),
    zoomStep: (dir, anchor) =>
      applyCamera(
        zoomAt(
          camera,
          camera.zoom * (dir > 0 ? ZOOM_STEP : 1 / ZOOM_STEP),
          limits,
          viewport(),
          anchor,
        ),
      ),
    fit: () => viewer.fit("page"),
    pageStep: (dir) => setPage(page + dir),
    home: () => setPage(0),
    end: () => setPage(layout.pages.length - 1),
  });

  /**
   * The canvas or the device pixel ratio changed: keep the document point
   * at the viewport centre where it is and present at the new size.
   */
  let measured: Viewport = viewport();
  function syncSize(): void {
    if (disposed) return;
    const view = viewport();
    const nextDpr = readDpr();
    if (
      view.width === measured.width &&
      view.height === measured.height &&
      nextDpr === dpr
    ) {
      return;
    }
    const dx = (view.width - measured.width) / 2;
    const dy = (view.height - measured.height) / 2;
    measured = view;
    dpr = nextDpr;
    applyCamera(
      { zoom: camera.zoom, x: camera.x + dx, y: camera.y + dy },
      true,
    );
  }

  const stopObserving: Array<() => void> = [];
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => syncSize());
    observer.observe(canvas);
    stopObserving.push(() => observer.disconnect());
  }
  // A `resolution` media query matches one ratio, so it is asked again
  // after each change.
  if (
    options.devicePixelRatio === undefined &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    let unwatch = (): void => {};
    const watch = (): void => {
      const query = window.matchMedia(`(resolution: ${readDpr()}dppx)`);
      const changed = (): void => {
        unwatch();
        if (disposed) return;
        watch();
        syncSize();
      };
      query.addEventListener("change", changed);
      unwatch = () => query.removeEventListener("change", changed);
    };
    watch();
    stopObserving.push(() => unwatch());
  }

  const viewer: Viewer = {
    async load(source) {
      if (disposed) return;
      const mine = ++generation;
      const stale = (): boolean => disposed || mine !== generation;
      const bytes = await sourceBytes(source);
      if (stale()) return;
      const diags = session.load(bytes);
      if (!diags.ok) {
        const error = mapDiagnostics(diags);
        events.emit("error", error);
        throw error;
      }
      if (!bound) {
        // One bind, shared by the loads that overlap it.
        binding ??= session.renderToCanvasMain(canvas);
        let bind: SessionDiagnostics;
        try {
          bind = await binding;
        } finally {
          binding = null;
        }
        if (disposed) return;
        if (!bind.ok) {
          if (stale()) return;
          const error = mapDiagnostics(bind);
          events.emit("error", error);
          throw error;
        }
        bound = true;
        if (stale()) return;
      }
      measured = viewport();
      dpr = readDpr();
      layout = session.pageLayout();
      page = 0;
      session.setPage(0);
      events.emit("loaded", { pageCount: layout.pages.length });
      applyCamera(fitPage(activeLayout(), 0, "page", viewport(), limits), true);
    },
    registerFont(family, style, bytes) {
      if (disposed) return;
      session.registerFont(family, style, bytes);
    },
    resize() {
      syncSize();
    },

    get zoom() {
      return camera.zoom;
    },
    setZoom(zoom, opts) {
      applyCamera(
        zoomAt(
          camera,
          clampZoom(zoom, limits),
          limits,
          viewport(),
          opts?.anchor,
        ),
      );
    },
    zoomIn() {
      this.setZoom(camera.zoom * ZOOM_STEP);
    },
    zoomOut() {
      this.setZoom(camera.zoom / ZOOM_STEP);
    },
    fit(fitMode) {
      const idx = mode === "single" ? 0 : page;
      applyCamera(
        fitPage(activeLayout(), idx, fitMode, viewport(), limits),
        true,
      );
    },
    get minZoom() {
      return limits.min;
    },
    get maxZoom() {
      return limits.max;
    },

    get scroll() {
      return { x: camera.x, y: camera.y };
    },
    scrollTo(x, y) {
      applyCamera({ zoom: camera.zoom, x, y });
    },
    scrollBy(dx, dy) {
      applyCamera({ zoom: camera.zoom, x: camera.x + dx, y: camera.y + dy });
    },

    get pageCount() {
      return layout.pages.length;
    },
    get currentPage() {
      return page;
    },
    goToPage(index) {
      setPage(index);
    },
    layoutMode(next) {
      if (next && next !== mode) {
        mode = next;
        arrange();
        layout = session.pageLayout();
        applyCamera(
          fitPage(
            activeLayout(),
            mode === "single" ? 0 : page,
            "page",
            viewport(),
            limits,
          ),
          true,
        );
      }
      return mode;
    },
    renderPageThumbnail(index, opts) {
      return session.renderPageToBytes(index, opts?.width ?? 160);
    },

    on(event, listener) {
      return events.on(event, listener);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      detachInput();
      for (const stop of stopObserving) stop();
      events.clear();
      session.free?.();
    },
  };

  return viewer;
}
