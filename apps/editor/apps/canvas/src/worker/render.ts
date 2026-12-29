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

// Worker-side render loop for the IDML canvas.
//
// Owns the OffscreenCanvas, the camera SAB read side, the per-page
// tile cache, and the setTimeout-driven render loop (workers have no
// requestAnimationFrame; spec §3.1 accepts this).
//
// The CPU path: every tile is a `vello_cpu` raster of the page's screen
// extent (via `renderTilePng`): the trim grown to the bleed and the
// pasteboard artwork the page paints, on a transparent ground, the rect
// the GPU lane clips to (engine ADR 1306). A page is first drawn from a
// tile 256 px across the trim, which is quick; the tile it keeps is as wide
// as the page is on screen, in device pixels, to the next step of a √2
// ladder from 256 px (`tileWidthAt`), so its text is as sharp as the GPU
// lane's. A zoom keeps the tile there is on screen, stretched, until the
// scale has held still for `SETTLE_MS`; an edit keeps the old tile on
// screen until the new one is decoded. Composition is
// the paper over the trim, then `ctx.drawImage` of the tile at its extent,
// then the page edge (not in a proof). Two pages of a spread that touch
// (engine ADR 1011, amendment 2) meet at the spine with no edge between
// them: the first one's paper and artwork run on under the second, whose
// tile the engine cuts at the trim there (engine ADR 1011, amendment 3).
// The second page lays its paper and artwork down as ONE picture, so the
// spine's antialiased column blends that picture with what runs on under
// it, once — paper and artwork drawn one after the other there would each
// let the page under them through, a seam at every zoom and every turn.
// Per spec AC-V-7 no rendering happens on the main thread; the main
// thread only writes the camera SAB and posts attach/resize messages.
//
// Sub-phases B/C/D layer in WebGPU + Vello underneath the same render
// loop.

import { CameraBuffer, type Camera } from "@paged-media/client";
import { layoutPages, type PageRect } from "../ui/layout";
import type { PageId } from "@paged-media/client";
import { workerJournal } from "./journal";

/**
 * `[id, widthPt, heightPt, xPt?, yPt?, leftFrom?, leftTo?, rightFrom?,
 * rightTo?]`: the page's top-left on the canvas (v77, engine ADR 1011),
 * then the stretch of its left and of its right edge that the next page of
 * its spread touches, page-local pt (both 0: none).
 */
export type PageInfo = [
  string,
  number,
  number,
  number?,
  number?,
  number?,
  number?,
  number?,
  number?,
];

/**
 * Wasm-side bindings the renderer needs. Subset of the
 * `CanvasWorker` wasm-bindgen surface from `crates/paged-canvas-wasm`.
 * Declared as an interface so this module doesn't depend on the
 * generated wasm types at import time (the worker imports them
 * separately).
 */
export interface RendererWasm {
  pageCount(): number;
  pageInfo(index: number): PageInfo | undefined;
  renderTilePng(pageId: string, targetWidthPx: number): Uint8Array | undefined;
  /** v81 (engine ADR 1306) — the rect a page's tile covers, page-local pt
   *  `[x, y, w, h]`; an older engine has none, and its tile is the trim.
   *  With the tile's width (engine ADR 1011, amendment 3) the rect of the
   *  tile `renderTilePng` makes at that width. */
  screenExtent?(
    pageId: string,
    targetWidthPx?: number,
  ): ArrayLike<number> | undefined;
  /** v84 (engine ADR 1314) — whether page `index` is composed; false only
   *  while a progressive load has not laid it out yet. */
  pageComposed?(index: number): boolean;
  /**
   * When set, the renderer uses Vello via the worker's WebGPU
   * surface for the hot path. Returns true on a successful present;
   * false means the wasm side detected a fault, or has no surface, and
   * the renderer should fall back (snapshot blit) for this frame.
   */
  presentFrame?: (
    scale: number,
    tx: number,
    ty: number,
    dpr: number,
    rotation: number,
  ) => boolean;
  /**
   * GPU mode: whether the device has been lost. Read on idle ticks — a
   * GPU-process crash blanks the canvas without any present failing.
   */
  gpuLost?: () => boolean;
}

interface PageGeometry {
  pageId: PageId;
  rect: PageRect; // doc-space (pt)
  /** Index in the model's page vector, for staleness invalidation. */
  index: number;
  /** Where its sides touch another page of its spread. */
  left: PageJoin | null;
  right: PageJoin | null;
}

/** The stretch of a page's side that the page beside it touches. */
interface PageJoin {
  /** Page-local pt, from the page's top. */
  from: number;
  to: number;
  /** This page is drawn after the one it touches, over it. */
  over: boolean;
}

/** How close two page edges are to touch, pt. */
const TOUCH_PT = 0.5;

function joinOf(
  from: number | undefined,
  to: number | undefined,
  over: boolean,
): PageJoin | null {
  return from !== undefined && to !== undefined && to > from
    ? { from, to, over }
    : null;
}

interface TileKey {
  /** Editor ADR 1250 — the document the tile is of: two open copies of
   *  one template have the same page ids. */
  doc: string;
  pageId: PageId;
  widthPx: number;
}

interface CachedTile {
  bitmap: ImageBitmap;
  widthPx: number;
  heightPx: number;
  /** The tick it was last drawn in: the LRU order of eviction. */
  usedAt: number;
  /** Its top-left, page-local pt (the trim's when the engine does not say). */
  at: readonly [number, number];
  /** Its pixels across the trim: its scale. The engine rounds a tile up to
   *  whole pixels, so its size in points is its pixels over this. */
  trimPx: number;
  /** The paper is in it (a page drawn over the one beside it). */
  papered?: boolean;
  /** Drawn before the page last changed: shown until its new tile is
   *  decoded, so an edit never blanks the page in between. */
  stale?: boolean;
}

interface RendererOptions {
  /** Width of the first tile of a page in device pixels, and the
   *  narrowest tile (the floor of `tileWidthAt`'s ladder). */
  snapshotWidthPx?: number;
  /** The clock `SETTLE_MS` is measured on (tests); `performance.now`. */
  now?: () => number;
  /** Background fill drawn beneath pages. Defaults to spec-grey. */
  background?: string;
  /**
   * When true, the worker has claimed the OffscreenCanvas for
   * WebGPU rendering (via `wasm.initGpu`) — the renderer must NOT
   * call `getContext("2d")` on it. The render loop dispatches to
   * `wasm.presentFrame` instead of the blit path.
   */
  gpuActive?: boolean;
  /**
   * Called when `presentFrame` returns false in GPU mode — a skipped
   * frame or a lost device. The worker tells the two apart
   * (`gpuLostReason`) and recovers; the renderer only reports.
   */
  onPresentFailed?: () => void;
  /** The CPU tiles' memory budget, bytes (`TILE_BUDGET_BYTES`). */
  tileBudgetBytes?: number;
}

/**
 * Editor ADR "Performance budgets" (UXI-PRF-004) — the CPU path's tile
 * cache holds at most this many bytes of decoded tiles (4 bytes a pixel).
 * Past it the tiles drawn longest ago go first; a tile on screen this
 * tick never does. 64 MB is ~190 snapshot tiles of a Letter page at
 * 256 px, or ~33 Pixel Preview tiles at 72 ppi: every page of a long
 * document at thumbnail size, a screenful at full size.
 */
export const TILE_BUDGET_BYTES = 64 * 1024 * 1024;

/** Pages next to the visible ones that are rendered ahead, while nothing
 *  on screen is missing (UXI-PRF-005: the viewport first, neighbours next). */
export const PREFETCH_NEIGHBOURS = 2;

const DEFAULT_SNAPSHOT_WIDTH_PX = 256;
const DEFAULT_BACKGROUND = "#e5e7eb";

/** The most pixels one tile may have (24 MB decoded): a Letter page at
 *  2048 px, so a tall page gets a narrower tile, not a huge one. */
export const MAX_TILE_PIXELS = 6_000_000;

/** How long the scale holds still before the pages in view are drawn
 *  again at its tile width: a pinch or a zoom key held down renders once,
 *  at the end, not at every step. */
export const SETTLE_MS = 200;

/**
 * The tile width for a page `devicePx` device pixels across on screen: the
 * first step of the ladder `floorPx · √2ⁿ` that covers it, never past
 * `capPx` (but never under `floorPx`). √2 steps keep a tile within 41 % of
 * the page's width, so a tile costs at most twice the pixels it shows, and
 * a small change of zoom keeps the tile it has.
 */
export function tileWidthAt(
  devicePx: number,
  floorPx: number,
  capPx: number,
): number {
  let width = floorPx;
  for (let n = 1; width < devicePx; n++) {
    const next = Math.round(floorPx * Math.SQRT2 ** n);
    if (next > capPx) break;
    width = next;
  }
  return width;
}

export class WorkerRenderer {
  private readonly canvas: OffscreenCanvas;
  /**
   * 2D context — `undefined` when the renderer is in GPU mode and
   * the OffscreenCanvas's WebGPU context is owned by Vello via
   * wasm. The render loop checks `gpuActive` first; if not in GPU
   * mode it falls back to `ctx`.
   */
  private readonly ctx: OffscreenCanvasRenderingContext2D | undefined;
  private readonly wasm: RendererWasm;
  private readonly cameraBuffer: CameraBuffer;
  private readonly snapshotWidthPx: number;
  private readonly now: () => number;
  /** The document-to-device scale of the last draw, and when it last
   *  changed: a page is drawn at a new tile width once it has held. */
  private settledScale = { k: 0, since: 0 };
  private background: string;
  private readonly gpuActive: boolean;
  private readonly onPresentFailed: (() => void) | undefined;

  /** Tiles in cache, of every open document; key = {@link tileKey}. */
  private readonly tiles = new Map<string, CachedTile>();
  /** The {@link tileKey}s being decoded, each with the number of the load
   *  that has it: a page that changes meanwhile starts a newer load under
   *  the same key, and only that one's tile is kept. */
  private readonly pendingTiles = new Map<string, number>();
  private loadNo = 0;
  private readonly tileBudgetBytes: number;
  /** The draw count, the clock of the tiles' LRU. */
  private tickNo = 0;
  /** Since the layout was (re)built: when, and whether a page has shown
   *  yet (the first visible paint, journaled once per layout). */
  private layoutAt = 0;
  private painted = false;
  /** The pages the last draw showed: their tiles are never evicted. */
  private visibleNow: readonly PageGeometry[] = [];
  /** The viewport's centre at the last draw, document space. */
  private visibleCentre = { x: 0, y: 0 };
  /** Tiles the engine could not render (no bytes, a throw, a failed
   *  decode), until the page or the layout changes: asked again every
   *  tick, one would hold the loop busy for good. */
  private readonly failedTiles = new Set<string>();

  private dpr = 1;
  /** Editor ADR 1250 — the document drawn: the engine's active one. */
  private doc = "";
  /** Page layout in document space. Recomputed when the document changes. */
  private pages: PageGeometry[] = [];

  /** v77 (editor ADR 287) — the engine's view mode, from the
   *  `viewSettingsApplied` reply. Pixel Preview draws the CPU tiles at
   *  72 ppi (one pixel per point) and enlarges them unsmoothed. */
  private viewMode: string = "preview";
  /** v81 (engine ADR 1306) — a proof draws the pages without their edge. */
  private proof = false;
  /** v92 (engine ADR 1391) — the separations plates shown, as a key. */
  private plates = "null";

  /** The draw's document-to-device mapping along x, and whether the view
   *  is level (not turned). */
  private toDevicePx = { k: 1 };

  /** What `readLayout` last read, to tell whether a page moved since. */
  private layoutRead = "";

  private lastCameraGeneration = -1n;
  /** Set when something changed and the next tick must redraw even if camera is steady. */
  private dirty = true;
  private running = false;
  private loopHandle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    canvas: OffscreenCanvas,
    wasm: RendererWasm,
    cameraBuffer: CameraBuffer,
    dpr: number,
    cssWidth: number,
    cssHeight: number,
    opts: RendererOptions = {},
  ) {
    this.canvas = canvas;
    this.gpuActive = opts.gpuActive ?? false;
    this.onPresentFailed = opts.onPresentFailed;
    if (!this.gpuActive) {
      const ctx = canvas.getContext("2d");
      // A failed GPU init can still leave the OffscreenCanvas with a
      // context locked to webgpu, so the 2D fallback may not be
      // available. We log + continue with no compositor; snapshot
      // PNGs flow through `handleMessage` independently of `ctx`.
      this.ctx = ctx ?? undefined;
      if (!ctx) {
        console.warn(
          "OffscreenCanvas 2D context unavailable — live tile compositor disabled (snapshots still work)",
        );
      }
    } else {
      this.ctx = undefined;
    }
    this.wasm = wasm;
    this.cameraBuffer = cameraBuffer;
    this.snapshotWidthPx = opts.snapshotWidthPx ?? DEFAULT_SNAPSHOT_WIDTH_PX;
    this.now = opts.now ?? (() => performance.now());
    this.tileBudgetBytes = opts.tileBudgetBytes ?? TILE_BUDGET_BYTES;
    this.background = opts.background ?? DEFAULT_BACKGROUND;
    this.applySize(dpr, cssWidth, cssHeight);
  }

  /**
   * Refresh the per-page layout from the wasm model. Call after
   * `LoadDocument` succeeds (worker.ts wires this).
   */
  refreshLayout(): void {
    this.readLayout();
    // New document → previous tiles are stale. Clear them.
    this.dropTiles(this.doc, []);
  }

  /**
   * Refresh the layout if a page moved. Call after a change whose reply does
   * not say so: pages put in another order, or a book bound on the other
   * side, stand elsewhere in their spreads (engine ADR 1011, amendment 2).
   */
  followLayout(): void {
    if (JSON.stringify(this.pageInfos()) !== this.layoutRead)
      this.refreshLayout();
  }

  /**
   * Editor ADR 1250 — draw document `doc` (the engine's active one) from
   * now on. The other documents keep their tiles: switching back finds
   * them, unless a change of that document dropped them meanwhile
   * ({@link markDirty} with its id).
   */
  setDocument(doc: string): void {
    if (doc === this.doc) return;
    this.doc = doc;
    this.readLayout();
  }

  private pageInfos(): PageInfo[] {
    const infos: PageInfo[] = [];
    for (let i = 0; i < this.wasm.pageCount(); i++) {
      const info = this.wasm.pageInfo(i);
      if (info) infos.push(info);
    }
    return infos;
  }

  /** Re-read where each page of the drawn document sits. */
  private readLayout(): void {
    const infos = this.pageInfos();
    this.layoutRead = JSON.stringify(infos);
    const sizes: Array<[number, number]> = [];
    const origins: Array<[number, number]> = [];
    for (const info of infos) {
      sizes.push([info[1], info[2]]);
      if (info[3] !== undefined && info[4] !== undefined) {
        origins.push([info[3], info[4]]);
      }
    }
    // Each page at its place on the canvas; an older engine reports none
    // and the pages stack.
    const rects = layoutPages(sizes, origins);
    this.pages = infos.map((info, i) => {
      const rect = rects[i];
      // The pages of a spread follow each other: a page is drawn over the
      // page before it where that one touches it, on the side it lies on
      // (the page before may end the spread above, which touches nothing).
      const before = rects[i - 1];
      const beside =
        before !== undefined &&
        before.y < rect.y + rect.h &&
        rect.y < before.y + before.h;
      const afterOnLeft =
        beside && Math.abs(before.x + before.w - rect.x) < TOUCH_PT;
      const afterOnRight =
        beside && Math.abs(rect.x + rect.w - before.x) < TOUCH_PT;
      return {
        pageId: info[0],
        rect,
        index: i,
        left: joinOf(info[5], info[6], afterOnLeft),
        right: joinOf(info[7], info[8], afterOnRight),
      };
    });
    this.dirty = true;
    this.layoutAt = performance.now();
    this.painted = false;
  }

  /** The decoded bytes the tile cache holds now. */
  tileBytes(): number {
    let n = 0;
    for (const t of this.tiles.values()) n += t.widthPx * t.heightPx * 4;
    return n;
  }

  /** One CPU draw with the camera as it is now, outside the loop (the
   *  unit tests drive the schedule with it). */
  drawNow(): void {
    this.draw(this.cameraBuffer.read());
  }

  /** How many tiles the cache holds (tests, the perf probe). */
  tileCount(): number {
    return this.tiles.size;
  }

  applySize(dpr: number, cssWidth: number, cssHeight: number): void {
    this.dpr = dpr;
    // In GPU mode the surface owns the bitmap dimensions through
    // `surface.configure()` (worker.ts also calls `wasm.resizeGpu`).
    // Setting canvas.width/height directly here would invalidate the
    // WebGPU surface — skip the resize when GPU is active.
    if (!this.gpuActive) {
      const w = Math.max(1, Math.round(cssWidth * dpr));
      const h = Math.max(1, Math.round(cssHeight * dpr));
      if (this.canvas.width !== w) this.canvas.width = w;
      if (this.canvas.height !== h) this.canvas.height = h;
    }
    this.dirty = true;
  }

  /**
   * v77 — the view mode changed (`viewSettingsApplied`): every tile was
   * drawn in the old mode, so all go, and both paths redraw (the GPU
   * scene cache is keyed by the mode on the wasm side).
   */
  setViewMode(mode: string): void {
    if (mode === this.viewMode) return;
    this.viewMode = mode;
    this.dropAllTiles();
  }

  /** The pasteboard around the pages, `#rrggbb` (the GPU path's is the
   *  engine's, `setPasteboard`). Takes effect with the next frame. */
  setBackground(color: string): void {
    if (color === this.background) return;
    this.background = color;
    this.dirty = true;
  }

  /**
   * v81 (engine ADR 1306) — the view settings now in force: the mode (as
   * {@link setViewMode}), whether the screen is a proof (no page edge), the
   * separations plates it shows (v92), and whether the change rebuilt the
   * pages (every tile goes).
   */
  setViewSettings(
    settings: {
      mode?: string | null;
      proof?: boolean | null;
      plates?: unknown;
    },
    rebuilt: boolean,
  ): void {
    const mode = settings.mode ?? "preview";
    const proof = settings.proof === true;
    const plates = JSON.stringify(settings.plates ?? null);
    const same =
      mode === this.viewMode && proof === this.proof && plates === this.plates;
    if (same && !rebuilt) return;
    this.viewMode = mode;
    this.proof = proof;
    this.plates = plates;
    this.dropAllTiles();
  }

  /** The width of `page`'s first tile: the snapshot width, or the page's
   *  own width in points in Pixel Preview (72 ppi). */
  private firstWidthFor(page: PageGeometry): number {
    if (this.viewMode === "pixelPreview") {
      return Math.max(1, Math.round(page.rect.w));
    }
    return this.snapshotWidthPx;
  }

  /** The width of the tile `page` keeps at the last draw's scale: as wide
   *  as the page is on screen (`tileWidthAt`), within `MAX_TILE_PIXELS`;
   *  Pixel Preview's stays 72 ppi. */
  private keptWidthFor(page: PageGeometry): number {
    if (this.viewMode === "pixelPreview") return this.firstWidthFor(page);
    const { w, h } = page.rect;
    const cap = h > 0 ? Math.floor(Math.sqrt((MAX_TILE_PIXELS * w) / h)) : 0;
    return tileWidthAt(w * this.toDevicePx.k, this.snapshotWidthPx, cap);
  }

  /**
   * Mark the next tick as dirty so it redraws even if the camera
   * generation hasn't changed. Called by worker.ts after the wasm
   * reports `mutationApplied` / `undoApplied` / `redoApplied`. On the
   * CPU path it also marks the affected pages' tiles stale, so the next
   * draw renders them again and shows the old picture until the new one
   * is decoded (a load still running for them is forgotten); on the GPU
   * path the worker already cleared its scene_cache so presentFrame
   * rebuilds.
   */
  markDirty(pageIds: ReadonlyArray<PageId> = [], doc = this.doc): void {
    if (doc === this.doc) this.dirty = true;
    const hit = tilesOf(doc, pageIds);
    for (const key of [...this.failedTiles]) {
      if (hit(key)) this.failedTiles.delete(key);
    }
    for (const key of [...this.pendingTiles.keys()]) {
      if (hit(key)) this.pendingTiles.delete(key);
    }
    for (const [key, cached] of this.tiles) {
      if (hit(key)) cached.stale = true;
    }
  }

  /** Drop document `doc`'s tiles of `pageIds`, every width (Pixel
   *  Preview's 72 ppi tile too); all of its tiles when `pageIds` is empty. */
  private dropTiles(doc: string, pageIds: ReadonlyArray<PageId>): void {
    const hit = tilesOf(doc, pageIds);
    for (const key of [...this.failedTiles]) {
      if (hit(key)) this.failedTiles.delete(key);
    }
    for (const key of [...this.pendingTiles.keys()]) {
      if (hit(key)) this.pendingTiles.delete(key);
    }
    for (const [key, cached] of [...this.tiles]) {
      if (!hit(key)) continue;
      cached.bitmap.close();
      this.tiles.delete(key);
    }
  }

  /** Drop `pageId`'s stale tiles: a picture of the page as it was is
   *  not shown once its new one cannot be made. */
  private dropStale(doc: string, pageId: PageId): void {
    const prefix = pagePrefix(doc, pageId);
    for (const [key, cached] of [...this.tiles]) {
      if (!key.startsWith(prefix) || !cached.stale) continue;
      cached.bitmap.close();
      this.tiles.delete(key);
    }
  }

  /** Drop the tiles of every document but `open` (the others closed). */
  retainDocuments(open: readonly string[]): void {
    const keep = open.map(docPrefix);
    for (const [key, cached] of [...this.tiles]) {
      if (keep.some((p) => key.startsWith(p))) continue;
      cached.bitmap.close();
      this.tiles.delete(key);
    }
  }

  /** Every tile of every document goes (the view changed). */
  private dropAllTiles(): void {
    this.dirty = true;
    this.failedTiles.clear();
    this.pendingTiles.clear();
    for (const t of this.tiles.values()) t.bitmap.close();
    this.tiles.clear();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.loopHandle !== null) {
      clearTimeout(this.loopHandle);
      this.loopHandle = null;
    }
  }

  private tick = (): void => {
    if (!this.running) return;
    this.loopHandle = setTimeout(this.tick, 16);
    const generation = this.cameraBuffer.generation();
    if (!this.dirty && generation === this.lastCameraGeneration) {
      // Nothing to draw, but a lost device has already blanked what is on
      // screen: one flag read per idle tick lets the worker recover now
      // rather than at the next pan or edit.
      if (this.gpuActive && this.wasm.gpuLost?.()) this.onPresentFailed?.();
      return;
    }
    this.lastCameraGeneration = generation;
    this.dirty = false;
    const camera = this.cameraBuffer.read();
    if (this.gpuActive && this.wasm.presentFrame) {
      // GPU hot path: hand the camera to wasm; wasm builds the
      // composite Vello scene and presents directly to the surface.
      // No CPU work in this branch.
      //
      // ADR 025 — two `performance.now()` calls per frame buy the single
      // highest-value measurement in the editor: how long a present actually
      // takes. The HUD has shown FPS since W1 with no way to tell whether a
      // dropped frame was the GPU, the layout or the main thread. The entry
      // is an `aggregate` code, so this emits ONE rollup per second, never
      // per frame.
      const t0 = performance.now();
      // The pages in view, for the order a progressive composition takes
      // (engine ADR 1314); the GPU path draws them itself.
      this.noteVisible(camera);
      const presented = this.wasm.presentFrame(
        camera.scale,
        camera.tx,
        camera.ty,
        this.dpr,
        camera.rotation ?? 0,
      );
      if (!presented) {
        // Nothing reached the screen: draw again next tick, and let the
        // worker find out why (a lost device stays lost until recovered).
        this.dirty = true;
        this.onPresentFailed?.();
      } else if (!this.painted && this.pages.length > 0) {
        // The GPU path builds every visible page's scene before its first
        // present: that present is the first visible paint.
        this.notePainted(true);
      }
      workerJournal.record({
        code: "worker.frame",
        durMs: performance.now() - t0,
        data: { gpu: true },
      });
      return;
    }
    const t0 = performance.now();
    // Without a presenter this draws nothing: it tells the engine the scale
    // on screen, which its hit test reaches beside a thin line by.
    this.wasm.presentFrame?.(camera.scale, camera.tx, camera.ty, this.dpr, 0);
    this.draw(camera);
    workerJournal.record({
      code: "worker.frame",
      durMs: performance.now() - t0,
      data: { gpu: false },
    });
  };

  private draw(camera: Camera): void {
    const ctx = this.ctx;
    if (!ctx) return;
    // Reset transform + background.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // Apply the camera × DPR transform. The camera operates in CSS
    // pixels (the main thread writes it that way for input events);
    // we multiply by DPR so the doc-space units land on device
    // pixels. setTransform = a, b, c, d, e, f corresponds to
    // matrix(scale*dpr, 0, 0, scale*dpr, tx*dpr, ty*dpr).
    const k = camera.scale * this.dpr;
    // v77 — Rotate View turns the document about its origin.
    const r = camera.rotation ?? 0;
    const c = Math.cos(r) * k;
    const sn = Math.sin(r) * k;
    ctx.setTransform(c, sn, -sn, c, camera.tx * this.dpr, camera.ty * this.dpr);
    this.toDevicePx = { k };
    // Pixel Preview's 72 ppi tiles are enlarged as blocks.
    ctx.imageSmoothingEnabled = this.viewMode !== "pixelPreview";

    // Per-page draws. Visibility-cull by viewport bounds in doc
    // space so we don't issue drawImage for off-screen pages —
    // matters for the 500-page target. The doc-space viewport is
    // the inverse camera mapping of the device viewport.
    const docViewport = this.docSpaceViewport(camera);
    this.tickNo += 1;
    if (k !== this.settledScale.k) this.settledScale = { k, since: this.now() };
    const settled = this.now() - this.settledScale.since >= SETTLE_MS;

    // PROGRESSIVE (editor ADR "Performance budgets", UXI-PRF-001/005):
    // the visible pages draw what they have; of those still missing a
    // tile, ONE is rendered per tick — the nearest to the viewport's
    // centre — and the next tick asks again from the camera it then
    // has. A page that scrolled out before its turn is never rendered:
    // nothing is queued that the camera could make stale. With every
    // visible page drawn, one per tick is drawn again at the width it
    // keeps (sharpened) where its tile is stale or, once the scale has
    // held, of another width; then one neighbour per tick is rendered
    // ahead.
    const visible: PageGeometry[] = [];
    const missing: PageGeometry[] = [];
    const sharpen: PageGeometry[] = [];
    let unsettled = false;
    let shown = 0;
    for (const page of this.pages) {
      if (!intersects(page.rect, docViewport)) continue;
      visible.push(page);
      // v84 (engine ADR 1314) — a page a progressive load has not
      // composed yet is empty, not blank: its place is outlined and no
      // tile is asked for until a composition step lays it out.
      if (this.wasm.pageComposed?.(page.index) === false) {
        this.drawUncomposed(page);
        continue;
      }
      const tile = this.drawPage(page);
      if (!tile) {
        missing.push(page);
        continue;
      }
      shown += 1;
      if (!tile.stale && tile.trimPx === this.keptWidthFor(page)) continue;
      if (tile.stale || settled) sharpen.push(page);
      else unsettled = true;
    }
    this.visibleCentre = {
      x: docViewport.x + docViewport.w / 2,
      y: docViewport.y + docViewport.h / 2,
    };
    const centre = this.visibleCentre;
    const ready = (widthOf: (p: PageGeometry) => number) => (p: PageGeometry) =>
      !this.waiting(p, widthOf(p));
    const first = (p: PageGeometry) => this.firstWidthFor(p);
    const kept = (p: PageGeometry) => this.keptWidthFor(p);
    let next: [PageGeometry, number] | null = null;
    const quick = nearest(missing.filter(ready(first)), centre);
    if (quick) next = [quick, first(quick)];
    else if (missing.length === 0) {
      const sharper = nearest(sharpen.filter(ready(kept)), centre);
      const ahead = sharper ? null : this.neighbourToPrefetch(visible, centre);
      if (sharper) next = [sharper, kept(sharper)];
      else if (ahead) next = [ahead, first(ahead)];
    }
    if (next) {
      // Rendered now, shown next tick (the decode is asynchronous).
      void this.loadTile(next[0].pageId, next[1]);
      this.dirty = true;
    }
    // A page waits for the scale to hold: look again next tick.
    if (unsettled) this.dirty = true;
    // The first visible paint: the first page that shows its content.
    if (!this.painted && shown > 0) {
      this.notePainted(false);
    }
    this.visibleNow = visible;
    this.evictOverBudget(visible);
  }

  /**
   * v84 (engine ADR 1314) — the pages in view, nearest the viewport's
   * centre first, as page indices: the order a progressive composition
   * lays them out in. Read from the last draw, so a camera move between
   * two composition steps changes what the next one composes.
   */
  priorityPages(): number[] {
    const c = this.visibleCentre;
    const d = (p: PageGeometry) => {
      const dx = p.rect.x + p.rect.w / 2 - c.x;
      const dy = p.rect.y + p.rect.h / 2 - c.y;
      return dx * dx + dy * dy;
    };
    return [...this.visibleNow].sort((a, b) => d(a) - d(b)).map((p) => p.index);
  }

  /** Record the pages `camera` shows and the viewport's centre (the GPU
   *  path, which draws them in the engine). */
  private noteVisible(camera: Camera): void {
    const vp = this.docSpaceViewport(camera);
    this.visibleNow = this.pages.filter((p) => intersects(p.rect, vp));
    this.visibleCentre = { x: vp.x + vp.w / 2, y: vp.y + vp.h / 2 };
  }

  /** A page not composed yet: its outline, no paper and no tile. */
  private drawUncomposed(page: PageGeometry): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.lineWidth = 1 / (this.dpr || 1);
    ctx.strokeStyle = "#9ca3af";
    this.strokeEdge(page);
  }

  /** The outline of `page`, left out where another page touches it. */
  private strokeEdge(page: PageGeometry): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { x, y, w, h } = page.rect;
    const { left, right } = page;
    if (!left && !right) {
      ctx.strokeRect(x, y, w, h);
      return;
    }
    ctx.beginPath();
    const line = (x0: number, y0: number, x1: number, y1: number) => {
      if (x0 === x1 && y1 - y0 < 1e-3) return;
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    };
    line(x, y, x + w, y);
    line(x, y + h, x + w, y + h);
    for (const [at, join] of [
      [x, left],
      [x + w, right],
    ] as const) {
      line(at, y, at, y + (join ? join.from : h));
      if (join) line(at, y + join.to, at, y + h);
    }
    ctx.stroke();
  }

  /** The first page that shows after a layout: journaled once (the
   *  perf probe's first visible paint, from the worker's own clock). */
  private notePainted(gpu: boolean): void {
    this.painted = true;
    workerJournal.record({
      code: "worker.paint.first",
      durMs: performance.now() - this.layoutAt,
      data: { pages: this.pages.length, gpu },
    });
  }

  /** The nearest page within `PREFETCH_NEIGHBOURS` of the visible ones
   *  that has no tile yet, or null. */
  private neighbourToPrefetch(
    visible: readonly PageGeometry[],
    centre: { x: number; y: number },
  ): PageGeometry | null {
    if (visible.length === 0) return null;
    const lo = Math.min(...visible.map((p) => p.index));
    const hi = Math.max(...visible.map((p) => p.index));
    const around = this.pages.filter(
      (p) =>
        (p.index < lo && p.index >= lo - PREFETCH_NEIGHBOURS) ||
        (p.index > hi && p.index <= hi + PREFETCH_NEIGHBOURS),
    );
    // Only into room the budget has: a tile rendered ahead and evicted at
    // once would be rendered again every tick.
    const room = this.tileBudgetBytes - this.tileBytes();
    return nearest(
      around.filter((p) => {
        const widthPx = this.firstWidthFor(p);
        const bytes = widthPx * Math.ceil((widthPx * p.rect.h) / p.rect.w) * 4;
        return (
          this.wasm.pageComposed?.(p.index) !== false &&
          bytes <= room &&
          !this.hasTile(p) &&
          !this.waiting(p, widthPx)
        );
      }),
      centre,
    );
  }

  /** Whether `page` has a tile of any width, stale or not. */
  private hasTile(page: PageGeometry): boolean {
    const prefix = pagePrefix(this.doc, page.pageId);
    for (const key of this.tiles.keys())
      if (key.startsWith(prefix)) return true;
    return false;
  }

  /** Whether `page`'s tile of `widthPx` is being made, or cannot be. */
  private waiting(page: PageGeometry, widthPx: number): boolean {
    const key = tileKey({ doc: this.doc, pageId: page.pageId, widthPx });
    return this.pendingTiles.has(key) || this.failedTiles.has(key);
  }

  /** Drop the tiles drawn longest ago until the cache is in budget; the
   *  tiles of `visible` pages stay whatever it costs. */
  private evictOverBudget(visible: readonly PageGeometry[]): void {
    let bytes = this.tileBytes();
    if (bytes <= this.tileBudgetBytes) return;
    const keep = new Set(visible.map((p) => pagePrefix(this.doc, p.pageId)));
    const oldest = [...this.tiles.entries()]
      .filter(([key]) => ![...keep].some((k) => key.startsWith(k)))
      .sort((a, b) => a[1].usedAt - b[1].usedAt);
    for (const [key, tile] of oldest) {
      if (bytes <= this.tileBudgetBytes) break;
      tile.bitmap.close();
      this.tiles.delete(key);
      bytes -= tile.widthPx * tile.heightPx * 4;
    }
  }

  /** Draw `page`; the tile it drew, undefined when it has none yet. */
  private drawPage(page: PageGeometry): CachedTile | undefined {
    const ctx = this.ctx;
    if (!ctx) return undefined;
    const r = page.rect;

    // Page chrome: the paper over the trim, then the tile (the artwork out
    // to the page's screen extent, engine ADR 1306), then a thin border
    // unless the screen is a proof. The browser device-pixel-rounds 1px
    // strokes so they stay visible at any camera scale.
    const { left, right } = page;
    const tile = this.bestTileFor(page);
    // A page over its neighbour has its paper in its picture (`papered`).
    ctx.fillStyle = "#ffffff";
    if (!tile?.papered) ctx.fillRect(r.x, r.y, r.w, r.h);
    // One under it runs its paper a device pixel on, so no background shows
    // through the antialiased edge of the page over it, in any turn.
    const on = 1 / (this.toDevicePx.k || 1);
    for (const [join, from, to] of [
      [left, r.x - on, r.x + r.w / 2],
      [right, r.x + r.w / 2, r.x + r.w + on],
    ] as const) {
      if (join && !join.over)
        ctx.fillRect(from, r.y + join.from, to - from, join.to - join.from);
    }

    // Bind a tile to this page. Sub-phase A only has one tile size
    // (snapshot). Sub-phase B introduces mid-res; this method is
    // where the tier decision lives.
    if (tile) {
      const [ex, ey] = tile.at;
      const perPt = tile.trimPx / r.w;
      const ew = tile.widthPx / perPt;
      const eh = tile.heightPx / perPt;
      ctx.drawImage(tile.bitmap, r.x + ex, r.y + ey, ew, eh);
    }

    // Border drawn last so it sits on top of the tile.
    if (!this.proof) {
      ctx.lineWidth = 1 / (this.dpr || 1);
      ctx.strokeStyle = "#cccccc";
      this.strokeEdge(page);
    }
    return tile;
  }

  /** The page's tile, or undefined: the draw plans the render (`draw`),
   *  so a miss here asks for nothing. The tile of the width the page
   *  keeps, else the best it has meanwhile: a current one before a stale
   *  one, the sharper of two. */
  private bestTileFor(page: PageGeometry): CachedTile | undefined {
    const widthPx = this.keptWidthFor(page);
    const exact = this.tiles.get(
      tileKey({ doc: this.doc, pageId: page.pageId, widthPx }),
    );
    let best = exact && !exact.stale ? exact : undefined;
    if (!best) {
      const prefix = pagePrefix(this.doc, page.pageId);
      const rank = (t: CachedTile) => (t.stale ? 0 : 1e6) + t.trimPx;
      for (const [key, tile] of this.tiles) {
        if (key.startsWith(prefix) && (!best || rank(tile) > rank(best)))
          best = tile;
      }
    }
    if (best) best.usedAt = this.tickNo;
    return best;
  }

  /**
   * Async tile load. Decodes PNG bytes into an ImageBitmap, stores
   * in the cache, marks dirty so the next render-loop tick blits it.
   * Deduplicates concurrent requests for the same key.
   */
  private async loadTile(pageId: PageId, widthPx: number): Promise<void> {
    const doc = this.doc;
    const key = tileKey({ doc, pageId, widthPx });
    if (this.pendingTiles.has(key)) return;
    if (this.tiles.has(key) && !this.tiles.get(key)!.stale) return;
    const load = ++this.loadNo;
    this.pendingTiles.set(key, load);
    /** Whether the tile is still this load's to answer for. */
    const current = () => this.pendingTiles.get(key) === load;
    try {
      const bytes = this.wasm.renderTilePng(pageId, widthPx);
      if (!bytes) {
        // Unknown page or no document — drop, and do not ask again.
        this.failedTiles.add(key);
        this.dropStale(doc, pageId);
        return;
      }
      // Read in the same turn as the tile, so both describe one build.
      const e = this.wasm.screenExtent?.(pageId, widthPx);
      const at =
        e && e.length >= 2 ? ([e[0], e[1]] as const) : ([0, 0] as const);
      // ImageBitmap is the fastest decode path in workers — the
      // browser does the PNG decode + GPU upload in parallel and
      // returns a transferable handle.
      const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
      const decoded = await createImageBitmap(blob);
      if (!current()) {
        // Its page, document or view changed during the decode: stale. A
        // newer load may have the key already; it stays that load's.
        decoded.close();
        return;
      }
      const page = this.pages.find((p) => p.pageId === pageId);
      const tile =
        (page && papered(decoded, page, at, widthPx)) ??
        ({
          bitmap: decoded,
          widthPx: decoded.width,
          heightPx: decoded.height,
          at,
        } as const);
      // The page's other tiles go: narrower, stale, or of another zoom.
      const prefix = pagePrefix(doc, pageId);
      for (const [other, old] of [...this.tiles]) {
        if (!other.startsWith(prefix)) continue;
        old.bitmap.close();
        this.tiles.delete(other);
      }
      this.tiles.set(key, {
        ...tile,
        usedAt: this.tickNo,
        trimPx: widthPx,
      });
      this.evictOverBudget(this.visibleNow);
      this.dirty = true;
    } catch {
      // The engine threw or the decode failed: the page shows its outline
      // (the chrome border), or a current tile it has, until it changes,
      // and the loop goes on.
      if (current()) {
        this.failedTiles.add(key);
        this.dropStale(doc, pageId);
      }
    } finally {
      if (current()) this.pendingTiles.delete(key);
    }
  }

  private docSpaceViewport(camera: Camera): PageRect {
    // Device-pixel viewport is (0, 0, canvas.width, canvas.height).
    // Camera transform: doc → device. Invert to find which doc-space
    // rectangle is visible.
    const k = camera.scale * this.dpr;
    if (k <= 0) {
      return { x: 0, y: 0, w: 0, h: 0 };
    }
    // The device viewport's corners mapped back to document space; a
    // rotated view (v77) shows their bounding box.
    const r = camera.rotation ?? 0;
    const c = Math.cos(r);
    const sn = Math.sin(r);
    const toDoc = (px: number, py: number): [number, number] => {
      const u = (px - camera.tx * this.dpr) / k;
      const v = (py - camera.ty * this.dpr) / k;
      return [c * u + sn * v, -sn * u + c * v];
    };
    const w = this.canvas.width;
    const h = this.canvas.height;
    const pts = [toDoc(0, 0), toDoc(w, 0), toDoc(w, h), toDoc(0, h)];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
}

/**
 * Engine ADR 1011, amendment 3 — the tile of a page drawn over the page
 * beside it, with its paper under its artwork, as one picture: cut at the
 * trim on the side it lies over (an engine before amendment 3 hands that
 * side out past the trim). Null for a page under no other, or where no
 * OffscreenCanvas draws (the picture then goes over a paper of its own).
 */
function papered(
  tile: ImageBitmap,
  page: PageGeometry,
  at: readonly [number, number],
  trimPx: number,
): Pick<
  CachedTile,
  "bitmap" | "widthPx" | "heightPx" | "at" | "papered"
> | null {
  const { left, right, rect } = page;
  if (!left?.over && !right?.over) return null;
  if (typeof OffscreenCanvas === "undefined") return null;
  const perPt = trimPx / rect.w;
  const from = left?.over ? Math.max(0, Math.round(-at[0] * perPt)) : 0;
  const to = right?.over
    ? Math.min(tile.width, Math.round((rect.w - at[0]) * perPt))
    : tile.width;
  if (to <= from) return null;
  const canvas = new OffscreenCanvas(to - from, tile.height);
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#ffffff";
  g.fillRect(
    (0 - at[0]) * perPt - from,
    (0 - at[1]) * perPt,
    rect.w * perPt,
    rect.h * perPt,
  );
  g.drawImage(tile, -from, 0);
  const heightPx = tile.height;
  tile.close();
  return {
    bitmap: canvas.transferToImageBitmap(),
    widthPx: to - from,
    heightPx,
    at: [at[0] + from / perPt, at[1]],
    papered: true,
  };
}

/** The page whose centre is nearest `at`, or null. */
function nearest(
  pages: readonly PageGeometry[],
  at: { x: number; y: number },
): PageGeometry | null {
  let best: PageGeometry | null = null;
  let bestD = Infinity;
  for (const p of pages) {
    const dx = p.rect.x + p.rect.w / 2 - at.x;
    const dy = p.rect.y + p.rect.h / 2 - at.y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

function tileKey(k: TileKey): string {
  return `${pagePrefix(k.doc, k.pageId)}${k.widthPx}`;
}

/** Whether a tile key is one of document `doc`'s tiles of `pageIds`, any
 *  width; of any of its pages when `pageIds` is empty. */
function tilesOf(
  doc: string,
  pageIds: ReadonlyArray<PageId>,
): (key: string) => boolean {
  const prefixes =
    pageIds.length === 0
      ? [docPrefix(doc)]
      : pageIds.map((pageId) => pagePrefix(doc, pageId));
  return (key) => prefixes.some((p) => key.startsWith(p));
}

/** The start of every key of document `doc`'s tiles. */
function docPrefix(doc: string): string {
  return `${doc}\n`;
}

/** The start of every key of `pageId`'s tiles in document `doc`. */
function pagePrefix(doc: string, pageId: PageId): string {
  return `${docPrefix(doc)}${pageId}:`;
}

function intersects(a: PageRect, b: PageRect): boolean {
  return (
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
  );
}
