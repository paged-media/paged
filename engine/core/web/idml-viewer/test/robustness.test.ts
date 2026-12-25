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

import { describe, expect, it } from "bun:test";

import {
  adaptSession,
  type SessionDiagnostics,
  type SessionRaster,
} from "../src/session.js";
import { createViewer, ViewerError } from "../src/viewer.js";
import { fakeCanvas, FakeSession, syncSchedule } from "./fake-session.js";

const IDML = new Uint8Array([0x50, 0x4b]);

/** Let the pending promise callbacks run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Install a `ResizeObserver` the test notifies, for the time of `run`. */
async function withResizeObserver(
  run: (notify: () => void) => Promise<void>,
): Promise<void> {
  const scope = globalThis as { ResizeObserver?: unknown };
  const original = scope.ResizeObserver;
  const callbacks = new Set<() => void>();
  scope.ResizeObserver = class {
    constructor(private readonly callback: () => void) {}
    observe(): void {
      callbacks.add(this.callback);
    }
    disconnect(): void {
      callbacks.delete(this.callback);
    }
  };
  try {
    await run(() => {
      for (const callback of [...callbacks]) callback();
    });
  } finally {
    scope.ResizeObserver = original;
  }
}

interface LayoutCanvas {
  canvas: HTMLCanvasElement;
  /** `display: none` while true. */
  hidden: boolean;
  /** The size a style sheet gives it; none: the attributes decide. */
  css: { width: number; height: number } | null;
}

/**
 * A canvas laid out as the browser does it: an inline or style sheet size
 * wins, else the `width`/`height` attributes are the CSS size.
 */
function layoutCanvas(width = 300, height = 150): LayoutCanvas {
  const canvas = fakeCanvas();
  const box: LayoutCanvas = { canvas, hidden: false, css: null };
  const style = canvas.style as { width?: string; height?: string };
  canvas.width = width;
  canvas.height = height;
  const px = (axis: "width" | "height") => () => {
    if (box.hidden) return 0;
    const inline = style[axis];
    if (inline) return Number.parseFloat(inline);
    return box.css?.[axis] ?? canvas[axis];
  };
  Object.defineProperty(canvas, "clientWidth", { get: px("width") });
  Object.defineProperty(canvas, "clientHeight", { get: px("height") });
  return box;
}

/** A session whose surface sizes the canvas, as wgpu's `configure` does. */
class SurfaceSession extends FakeSession {
  constructor(private readonly canvas: HTMLCanvasElement) {
    super();
  }
  override resize(width: number, height: number, dpr: number): void {
    super.resize(width, height, dpr);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
  }
}

async function surfaceViewer(box: LayoutCanvas) {
  const session = new SurfaceSession(box.canvas);
  const viewer = await createViewer({
    canvas: box.canvas,
    session,
    schedule: syncSchedule,
    devicePixelRatio: 2,
  });
  return { viewer, session };
}

describe("canvas size", () => {
  it("a canvas without a CSS size keeps the size it was bound at", async () => {
    await withResizeObserver(async (notify) => {
      const box = layoutCanvas(300, 150);
      const { viewer, session } = await surfaceViewer(box);
      await viewer.load(IDML);
      for (let i = 0; i < 4; i++) notify();

      expect(box.canvas.clientWidth).toBe(300);
      expect(box.canvas.clientHeight).toBe(150);
      expect(session.resizes).toEqual([{ width: 300, height: 150, dpr: 2 }]);
      // The surface has the device pixels, the page the CSS ones.
      expect(box.canvas.width).toBe(600);
    });
  });

  it("a canvas with a CSS size is left to its style sheet", async () => {
    await withResizeObserver(async (notify) => {
      const box = layoutCanvas(300, 150);
      box.css = { width: 500, height: 400 };
      const { viewer, session } = await surfaceViewer(box);
      await viewer.load(IDML);
      expect(box.canvas.style.width ?? "").toBe("");

      box.css = { width: 640, height: 480 };
      notify();
      expect(session.resizes.at(-1)).toEqual({
        width: 640,
        height: 480,
        dpr: 2,
      });
    });
  });

  it("draws nothing while hidden, and the page once it shows", async () => {
    await withResizeObserver(async (notify) => {
      const box = layoutCanvas();
      box.css = { width: 800, height: 600 };
      box.hidden = true;
      const { viewer, session } = await surfaceViewer(box);
      await viewer.load(IDML);
      expect(session.presents).toHaveLength(0);
      expect(session.resizes).toHaveLength(0);

      box.hidden = false;
      notify();
      expect(session.resizes).toEqual([{ width: 800, height: 600, dpr: 2 }]);
      expect(session.presents).toHaveLength(1);
      // Fitted to the size it is shown at, not to the hidden one.
      expect(viewer.zoom).toBeCloseTo((600 / 792) * 0.95, 5);
    });
  });

  it("hiding and showing again keeps the camera and what changed", async () => {
    await withResizeObserver(async (notify) => {
      const box = layoutCanvas();
      box.css = { width: 800, height: 600 };
      const { viewer, session } = await surfaceViewer(box);
      await viewer.load(IDML);
      viewer.setZoom(2);
      viewer.scrollTo(-100, -500);
      const at = viewer.scroll;

      box.hidden = true;
      notify();
      const presents = session.presents.length;
      viewer.scrollBy(0, -40);
      expect(session.presents).toHaveLength(presents);

      box.hidden = false;
      notify();
      expect(viewer.scroll).toEqual({ x: at.x, y: at.y - 40 });
      expect(session.presents).toHaveLength(presents + 1);
      expect(session.presents.at(-1)?.scrollY).toBe(at.y - 40);
    });
  });
});

describe("after dispose", () => {
  it("layoutMode and renderPageThumbnail leave the session alone", async () => {
    const box = layoutCanvas();
    const { viewer, session } = await surfaceViewer(box);
    await viewer.load(IDML);
    viewer.dispose();

    session.spreads = null;
    expect(viewer.layoutMode("spreads")).toBe("continuous");
    expect(session.spreads).toBeNull();
    await expect(viewer.renderPageThumbnail(0)).rejects.toMatchObject({
      name: "ViewerError",
      code: "DISPOSED",
    });
    expect(session.thumbnails).toEqual([]);
  });
});

describe("GPU recovery", () => {
  class SlowRecovery extends FakeSession {
    answer!: (recovered: boolean) => void;
    lost = false;
    override present(
      ...args: Parameters<FakeSession["present"]>
    ): SessionDiagnostics {
      if (this.lost) this.lostPresents = 1;
      return super.present(...args);
    }
    override recoverGpu(): Promise<boolean> {
      this.recoveries += 1;
      return new Promise((resolve) => {
        this.answer = (recovered) => {
          if (recovered) this.lost = false;
          resolve(recovered);
        };
      });
    }
  }

  async function lostViewer() {
    const canvas = fakeCanvas();
    const session = new SlowRecovery();
    const viewer = await createViewer({
      canvas,
      session,
      schedule: syncSchedule,
      devicePixelRatio: 2,
    });
    await viewer.load(IDML);
    const errors: ViewerError[] = [];
    viewer.on("error", (e) => errors.push(e));
    session.lost = true;
    viewer.zoomIn();
    return { canvas, session, viewer, errors };
  }

  it("a scroll and a resize while it runs wait for the new device", async () => {
    const { canvas, session, viewer, errors } = await lostViewer();
    const presents = session.presents.length;
    const resizes = session.resizes.length;
    viewer.scrollBy(0, -40);
    Object.assign(canvas, { clientWidth: 1000, clientHeight: 700 });
    viewer.resize();
    expect(session.presents).toHaveLength(presents);
    expect(session.resizes).toHaveLength(resizes);

    session.answer(true);
    await settle();
    expect(errors).toEqual([]);
    expect(session.recoveries).toBe(1);
    expect(session.resizes.at(-1)).toEqual({
      width: 1000,
      height: 700,
      dpr: 2,
    });
    expect(session.presents).toHaveLength(presents + 1);
  });

  it("a failed one is reported once and tried again on the next frame", async () => {
    const { session, viewer, errors } = await lostViewer();
    session.answer(false);
    await settle();
    expect(errors.map((e) => e.code)).toEqual(["GPU_UNAVAILABLE"]);

    viewer.scrollBy(0, -10);
    expect(session.recoveries).toBe(2);
    session.answer(false);
    await settle();
    expect(errors).toHaveLength(1);

    viewer.scrollBy(0, -10);
    session.answer(true);
    await settle();
    expect(session.recoveries).toBe(3);
    const presents = session.presents.length;
    viewer.scrollBy(0, -10);
    expect(session.presents).toHaveLength(presents + 1);
    expect(errors).toHaveLength(1);
  });
});

describe("a trap in the engine", () => {
  /** Every call after the first trap traps too, as a poisoned instance does. */
  class TrappingSession extends FakeSession {
    trapIn: string | null = null;
    calls = 0;
    private trap(name: string): void {
      if (this.trapIn !== name && this.trapIn !== "*") return;
      this.trapIn = "*";
      this.calls += 1;
      throw new WebAssembly.RuntimeError("unreachable");
    }
    override load(): SessionDiagnostics {
      this.trap("load");
      return super.load();
    }
    override present(
      ...args: Parameters<FakeSession["present"]>
    ): SessionDiagnostics {
      this.trap("present");
      return super.present(...args);
    }
    override set_page(index: number): void {
      this.trap("set_page");
      super.set_page(index);
    }
    override render_page_to_bytes(
      index: number,
      width: number,
    ): Promise<SessionRaster> {
      this.trap("render_page_to_bytes");
      return super.render_page_to_bytes(index, width);
    }
    override free(): void {
      this.trap("free");
      super.free();
    }
  }

  async function trappingViewer() {
    const session = new TrappingSession();
    const viewer = await createViewer({
      canvas: fakeCanvas(),
      session,
      schedule: syncSchedule,
      devicePixelRatio: 2,
    });
    const errors: ViewerError[] = [];
    viewer.on("error", (e) => errors.push(e));
    return { session, viewer, errors };
  }

  it("while drawing is one fatal error, and later calls are refused", async () => {
    const { session, viewer, errors } = await trappingViewer();
    await viewer.load(IDML);
    session.trapIn = "present";
    viewer.zoomIn();
    expect(errors.map((e) => e.code)).toEqual(["ENGINE_FAILED"]);

    viewer.zoomIn();
    viewer.goToPage(1);
    viewer.layoutMode("spreads");
    viewer.registerFont("Inter", undefined, new Uint8Array(1));
    viewer.resize();
    await expect(viewer.load(IDML)).rejects.toBe(errors[0]);
    await expect(viewer.renderPageThumbnail(0)).rejects.toBe(errors[0]);
    expect(session.calls).toBe(1);
    expect(errors).toHaveLength(1);
    viewer.dispose();
    expect(session.calls).toBe(1);
  });

  it("in load rejects it with the fatal error", async () => {
    const { session, viewer, errors } = await trappingViewer();
    session.trapIn = "load";
    await expect(viewer.load(IDML)).rejects.toMatchObject({
      code: "ENGINE_FAILED",
    });
    expect(errors).toHaveLength(1);
  });

  it("in a thumbnail rejects it with the fatal error", async () => {
    const { session, viewer, errors } = await trappingViewer();
    await viewer.load(IDML);
    session.trapIn = "render_page_to_bytes";
    await expect(viewer.renderPageThumbnail(0)).rejects.toMatchObject({
      code: "ENGINE_FAILED",
    });
    expect(errors).toHaveLength(1);
  });

  it("settles what was waiting on the session", async () => {
    const { session, viewer, errors } = await trappingViewer();
    await viewer.load(IDML);
    // Its future died with the engine: the promise never settles by itself.
    session.render_page_to_bytes = () => new Promise(() => {});
    const thumbnail = viewer.renderPageThumbnail(0);
    session.trapIn = "present";
    viewer.zoomIn();
    await expect(thumbnail).rejects.toBe(errors[0]);
  });

  it("first met in dispose does not leave it", async () => {
    const { session, viewer } = await trappingViewer();
    await viewer.load(IDML);
    session.trapIn = "free";
    expect(() => viewer.dispose()).not.toThrow();
  });

  it("an ordinary error of the session is not a trap", async () => {
    const { session, viewer, errors } = await trappingViewer();
    session.load = () => {
      throw new TypeError("expected a Uint8Array");
    };
    await expect(viewer.load(IDML)).rejects.toBeInstanceOf(TypeError);
    expect(errors).toEqual([]);
  });
});

describe("diagnostics and rasters", () => {
  it("loaded carries the warnings of the load", async () => {
    const session = new FakeSession();
    const warning = {
      severity: "warning",
      code: "effect_unsupported",
      message: "Noise is drawn without its effect",
    };
    session.loadResult = { ok: true, messages: [warning] };
    const viewer = await createViewer({
      canvas: fakeCanvas(),
      session,
      schedule: syncSchedule,
    });
    const seen: unknown[] = [];
    viewer.on("loaded", (e) => seen.push(e));
    await viewer.load(IDML);
    expect(seen).toEqual([{ pageCount: 3, warnings: [warning] }]);
  });

  it("a readback is a plain object, its wasm twin freed after one copy", async () => {
    const session = new FakeSession();
    let copies = 0;
    let freed = 0;
    session.render_page_to_bytes = () =>
      Promise.resolve({
        width: 1,
        height: 1,
        get rgba() {
          copies += 1;
          return new Uint8Array(4);
        },
        free: () => void (freed += 1),
      });
    const raster = await adaptSession(session).renderPageToBytes(0, 1);
    expect(raster).toEqual({ width: 1, height: 1, rgba: new Uint8Array(4) });
    expect(raster.rgba).toBe(raster.rgba);
    expect([copies, freed]).toEqual([1, 1]);
  });
});
