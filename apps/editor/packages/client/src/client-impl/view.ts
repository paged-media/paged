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

// The main thread's half of a view surface (engine ADR 1584). One frame is
// under way at a time and only the newest waits behind it, so a fast scroll
// drops frames instead of queueing them.

import type {
  AttachView,
  FromView,
  ToView,
  ViewFrame,
  ViewRefusal,
} from "../view-messages";

export interface ViewSurfaceOptions {
  /** The canvas's size in device pixels. */
  width: number;
  height: number;
  /** Draw without a GPU where there is none, or ask for none. */
  cpu?: boolean | "only";
  /** The device is gone and the browser grants no other for now. */
  onLost(why: string): void;
  /** The file's bytes of the picture a frame names `key`, which are handed
   *  over; null without one. */
  picture?(key: string): Uint8Array | null;
}

export interface ClientViewSurface {
  /** Whether the engine draws on the canvas, once it knows. */
  readonly opened: Promise<"ready" | ViewRefusal>;
  /** Show `frame`, whose bytes are handed over. True once the display has
   *  it, false when a newer one took its place or nothing could draw it. */
  draw(frame: ViewFrame): Promise<boolean>;
  /** Ask for a device again after a loss. */
  retry(): Promise<boolean>;
  /** Test hook: take the device away. */
  loseDevice(forGood: boolean): void;
  dispose(): void;
}

/** A picture that cannot be had is one the frame shows without. */
function pictureOf(options: ViewSurfaceOptions, key: string) {
  try {
    return options.picture?.(key) ?? null;
  } catch (err) {
    console.warn(`view surface: no picture "${key}"`, err);
    return null;
  }
}

interface Waiting {
  frame: ViewFrame;
  done(shown: boolean): void;
}

export function openView(
  worker: Pick<Worker, "postMessage">,
  canvas: OffscreenCanvas,
  options: ViewSurfaceOptions,
): ClientViewSurface {
  const { port1: port, port2 } = new MessageChannel();
  const say = (message: ToView, transfer: Transferable[] = []) =>
    port.postMessage(message, transfer);
  let opened!: (how: "ready" | ViewRefusal) => void;
  let under: { id: number; done(shown: boolean): void } | null = null;
  let next: Waiting | null = null;
  let retries: ((ok: boolean) => void)[] = [];
  let count = 0;
  let over = false;

  const send = () => {
    if (under || !next) return;
    const { frame, done } = next;
    next = null;
    under = { id: ++count, done };
    say({ kind: "frame", id: count, frame }, [frame.scene.buffer]);
  };
  const settle = () => {
    under?.done(false);
    next?.done(false);
    under = next = null;
    for (const r of retries) r(false);
    retries = [];
  };

  port.onmessage = (event: MessageEvent<FromView>) => {
    const m = event.data;
    switch (m.kind) {
      case "ready":
        opened("ready");
        return;
      case "refused":
        over = true;
        opened(m.why);
        settle();
        return;
      case "shown":
        if (under?.id !== m.id) return;
        under.done(m.ok);
        under = null;
        send();
        return;
      case "pictures":
        for (const key of m.keys) {
          const bytes = pictureOf(options, key);
          say({ kind: "picture", key, bytes }, bytes ? [bytes.buffer] : []);
        }
        return;
      case "lost":
        options.onLost(m.why);
        return;
      case "retried":
        for (const r of retries) r(m.ok);
        retries = [];
    }
  };
  const attach: AttachView = {
    kind: "attachView",
    canvas,
    port: port2,
    width: options.width,
    height: options.height,
    cpu: options.cpu ?? false,
  };
  worker.postMessage(attach, [canvas, port2]);

  return {
    opened: new Promise((resolve) => {
      opened = resolve;
    }),
    draw(frame) {
      if (over) return Promise.resolve(false);
      return new Promise((done) => {
        next?.done(false);
        next = { frame, done };
        send();
      });
    },
    retry() {
      if (over) return Promise.resolve(false);
      return new Promise((done) => {
        retries.push(done);
        say({ kind: "retry" });
      });
    },
    loseDevice: (forGood) => say({ kind: "loseDevice", forGood }),
    dispose() {
      if (over) return;
      over = true;
      say({ kind: "close" });
      settle();
      port.close();
    },
  };
}
