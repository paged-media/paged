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

// The worker's half of a view surface: it gives the canvas to the engine's
// GPU, draws each frame a module sends, and keeps the last one to draw it
// again in a face that arrived or on a new device. A view draws on the GPU or
// not at all: there is no CPU canvas behind it.

import type {
  AttachView,
  FromView,
  ToView,
  ViewFrame,
  ViewRefusal,
} from "@paged-media/client";

/** The engine's doors a view needs (the `gpu` build's). */
export interface ViewEngine {
  initView?(
    canvas: OffscreenCanvas,
    width: number,
    height: number,
  ): Promise<boolean>;
  resizeView?(width: number, height: number): void;
  presentView?(scene: Uint8Array, zoom: number, dpr: number): boolean;
  /** The frame as RGBA pixels, drawn without a GPU. */
  paintView?(
    scene: Uint8Array,
    width: number,
    height: number,
    zoom: number,
    dpr: number,
  ): Uint8ClampedArray<ArrayBuffer>;
  viewPicturesWanted?(): string[];
  setViewPicture?(key: string, bytes: Uint8Array): boolean;
  forgetViewPicture?(key?: string): void;
  viewLostReason?(): string | undefined;
  recoverView?(): Promise<boolean>;
  closeView?(): void;
  simulateViewLoss?(): boolean;
}

export interface ViewHost {
  /** The engine; null once it has stopped. */
  engine(): ViewEngine | null;
  /** Whether the browser hands out an adapter. */
  adapter(): Promise<boolean>;
  /** A call into the engine threw: the worker looks whether it trapped. */
  threw(err: unknown): void;
  /** A frame was drawn: it may want faces nobody has asked for. */
  drawn(): void;
}

export interface ServedView {
  /** Draw the last frame again: a face arrived. */
  redraw(): void;
  /** Another surface takes the engine's view. */
  end(): void;
}

/** The most the files of a view's pictures take, in bytes. Beyond it all go,
 *  and the next frame asks again for those it shows. */
const PICTURES = 256 * 1024 * 1024;

/** Draws frames the engine painted without a GPU; null where a canvas takes
 *  no pixels: it was a lost device's. */
function pixelsOn(
  canvas: OffscreenCanvas,
): ((engine: ViewEngine, frame: ViewFrame) => void) | null {
  const to = canvas.getContext("2d", { alpha: false });
  if (!to) return null;
  return (engine, { scene, width, height, zoom, dpr }) => {
    const rgba = engine.paintView!(scene, width, height, zoom, dpr);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    to.putImageData(new ImageData(rgba, width, height), 0, 0);
  };
}

/** Serve one view surface until it is closed. */
export async function serveView(
  attach: AttachView,
  host: ViewHost,
): Promise<ServedView | null> {
  const { port } = attach;
  const say = (message: FromView) => port.postMessage(message);
  const refuse = (why: ViewRefusal) => {
    say({ kind: "refused", why });
    port.close();
    return null;
  };
  const engine = host.engine();
  if (!engine?.presentView || !engine.initView) return refuse("engine");
  let size = [attach.width, attach.height];
  let onGpu = false;
  if (attach.cpu !== "only" && (await host.adapter())) {
    try {
      const { canvas, width, height } = attach;
      onGpu = await engine.initView(canvas, width, height);
    } catch (err) {
      host.threw(err);
      return refuse("engine");
    }
  }
  const pixels =
    !onGpu && attach.cpu && engine.paintView ? pixelsOn(attach.canvas) : null;
  if (!onGpu && !pixels) return refuse("unsupported");

  let last: ViewFrame | null = null;
  let over = false;
  let lost = false;
  let asking: Promise<boolean> | null = null;
  let noOther = false;
  /** The pictures asked for and not answered, and those there are not. */
  const asked = new Set<string>();
  const missing = new Set<string>();
  let held = 0;

  /** Ask for the pictures the last frame lacks, each once. */
  const askPictures = (now: ViewEngine) => {
    const keys = (now.viewPicturesWanted?.() ?? []).filter(
      (key) => !asked.has(key) && !missing.has(key),
    );
    if (keys.length === 0) return;
    for (const key of keys) asked.add(key);
    say({ kind: "pictures", keys });
  };

  const takePicture = (key: string, bytes: Uint8Array | null) => {
    asked.delete(key);
    const now = host.engine();
    if (!now) return;
    try {
      if (bytes && held > 0 && held + bytes.length > PICTURES) {
        now.forgetViewPicture?.();
        held = 0;
      }
      if (bytes && now.setViewPicture?.(key, bytes)) held += bytes.length;
      else missing.add(key);
    } catch (err) {
      host.threw(err);
      missing.add(key);
    }
    // One frame with all of them, not one for each.
    if (asked.size === 0) void draw();
  };

  /** A new device on the same canvas. */
  const recover = (): Promise<boolean> =>
    (asking ??= (async () => {
      let got = false;
      try {
        got = (!noOther && (await host.engine()?.recoverView?.())) || false;
      } catch (err) {
        host.threw(err);
      }
      asking = null;
      return got;
    })());

  /** Nothing shows until a `retry`, and the owner says so. */
  const giveUp = (why: string) => {
    if (lost || over) return;
    lost = true;
    say({ kind: "lost", why });
  };

  /** Draw the last frame; false when it does not show. */
  const draw = async (): Promise<boolean> => {
    const now = host.engine();
    if (!last || over || lost || !now) return false;
    try {
      if (pixels) {
        pixels(now, last);
        host.drawn();
        askPictures(now);
        return true;
      }
      if (size[0] !== last.width || size[1] !== last.height) {
        size = [last.width, last.height];
        now.resizeView?.(last.width, last.height);
      }
      if (now.presentView!(last.scene, last.zoom, last.dpr)) {
        host.drawn();
        askPictures(now);
        return true;
      }
    } catch (err) {
      host.threw(err);
      // A frame the engine cannot draw: an empty canvas would pass for a
      // drawn one.
      giveUp(err instanceof Error ? err.message : String(err));
      return false;
    }
    const why = now.viewLostReason?.();
    // Not lost: a frame the display skipped; the next one shows.
    if (!why) return false;
    if (await recover()) return draw();
    giveUp(why);
    return false;
  };

  const end = () => {
    if (over) return;
    over = true;
    last = null;
    port.close();
  };

  port.onmessage = (event: MessageEvent<ToView>) => {
    const m = event.data;
    if (over) return;
    switch (m.kind) {
      case "frame":
        last = m.frame;
        void draw().then((ok) => say({ kind: "shown", id: m.id, ok }));
        return;
      case "picture":
        takePicture(m.key, m.bytes);
        return;
      case "retry":
        noOther = false;
        void recover().then(async (got) => {
          if (got) {
            lost = false;
            await draw();
          }
          say({ kind: "retried", ok: got && !lost });
        });
        return;
      case "loseDevice":
        noOther = m.forGood;
        host.engine()?.simulateViewLoss?.();
        void draw();
        return;
      case "close":
        end();
        host.engine()?.closeView?.();
    }
  };
  say({ kind: "ready" });
  return { redraw: () => void draw(), end };
}
