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

// The messages of a view surface: a canvas the engine draws a module's own
// frames on, with no page in it (engine ADR 1584). They travel on a port of
// the surface's own, so a frame needs no envelope and waits behind no request.

/** Hands the worker the canvas and the port. Sizes are device pixels. */
export interface AttachView {
  kind: "attachView";
  canvas: OffscreenCanvas;
  port: MessagePort;
  width: number;
  height: number;
  /** Draw without a GPU where there is none, or ask for none. */
  cpu: boolean | "only";
}

/** One frame: the scene, and the surface it is drawn on. */
export interface ViewFrame {
  /** `paged-view-scene` bytes, in points. */
  scene: Uint8Array;
  /** The canvas's size in device pixels. */
  width: number;
  height: number;
  /** 1 is 96 CSS pixels an inch. */
  zoom: number;
  dpr: number;
}

/** To the engine. */
export type ToView =
  | { kind: "frame"; id: number; frame: ViewFrame }
  /** A picture `pictures` asked for, as its file has it; null: there is none.
   *  Every key that was asked for is answered. */
  | { kind: "picture"; key: string; bytes: Uint8Array | null }
  /** Ask for a device again, after `lost`. */
  | { kind: "retry" }
  /** Test hook: destroy the device as a GPU-process crash would; `forGood`
   *  as a browser that grants no other until `retry`. */
  | { kind: "loseDevice"; forGood: boolean }
  | { kind: "close" };

/** Why there is no view surface. */
export type ViewRefusal =
  /** The browser has no WebGPU, or grants no device. */
  | "unsupported"
  /** The engine stopped, or is one that draws no views. */
  | "engine";

/** From the engine. */
export type FromView =
  | { kind: "ready" }
  | { kind: "refused"; why: ViewRefusal }
  /** Frame `id` was handed to the display; `ok` false: it was not drawn. */
  | { kind: "shown"; id: number; ok: boolean }
  /** The frame names these pictures, which the engine does not have. */
  | { kind: "pictures"; keys: string[] }
  /** The device is gone and no other was granted, or the engine cannot draw
   *  the frame; the surface waits for `retry`. */
  | { kind: "lost"; why: string }
  /** What a `retry` came to; `ok`: the last frame shows again. */
  | { kind: "retried"; ok: boolean };

// A PDF of a module's own pages (engine ADR 1586), on a port of its own too.

/** Starts one. The engine makes one at a time: another ends the first. */
export interface StartViewPdf {
  kind: "startViewPdf";
  port: MessagePort;
  /** What a reader shows for the file. */
  title?: string;
}

/** To the engine. */
export type ToViewPdf =
  /** The next page, `paged-view-scene` bytes as large as the paper, in
   *  points. Answered with `added`, maybe after a `wants`. */
  | { kind: "page"; scene: Uint8Array }
  /** A picture `wants` asked for, as its file has it; null: there is none. */
  | { kind: "picture"; key: string; bytes: Uint8Array | null }
  /** Everything `wants` asked for that can be had is there. */
  | { kind: "given" }
  | { kind: "finish" }
  | { kind: "cancel" };

/** The printed pages. */
export interface ViewPdf {
  bytes: Uint8Array;
  pages: number;
  /** The faces that are not here, by name: their text is set in another. */
  missingFaces: string[];
  /** The faces a file may not embed: their text is drawn and cannot be
   *  searched. */
  outlinedFaces: string[];
}

/** From the engine. */
export type FromViewPdf =
  /** The page shows these pictures and is set in these stand-in faces, which
   *  the engine does not have. It waits for `given`. */
  | {
      kind: "wants";
      pictures: string[];
      faces: { family: string; style: string }[];
    }
  /** The page is in the file, which has this many now. */
  | { kind: "added"; pages: number }
  | { kind: "done"; pdf: ViewPdf }
  /** There will be no file. */
  | { kind: "failed"; why: string };
