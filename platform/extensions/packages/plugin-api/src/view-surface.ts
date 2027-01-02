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

// The view surface: a canvas of a bundle's own that the engine draws on.

import type { Disposable } from "./editor.js";

export interface ViewSurfaceDoors {
  /**
   * Open a VIEW SURFACE: a canvas of the bundle's own on which the engine
   * draws the bundle's frames, text included, with no page in it (a
   * worksheet's grid). `canvas` comes from `transferControlToOffscreen()`
   * and is the engine's from then on. It is drawn on the GPU or, without
   * {@link ViewSurfaceOptions.cpu}, not at all; `opened` says which.
   *
   * Capability-gated: `capabilities.rendering` must include `"viewSurface"`.
   * Probe `supports("rendering.viewSurface@1")`; without it `opened` answers
   * `"engine"`. Several show at once, each on a canvas and a device of its
   * own.
   */
  viewSurface(
    canvas: OffscreenCanvas,
    options: ViewSurfaceOptions,
  ): ViewSurface;

  /**
   * Begin a PDF whose pages are the bundle's own view scenes, written by the
   * engine as it draws them on a {@link ViewSurface}: text as text, in sRGB.
   * No GPU is needed.
   *
   * Capability-gated as `viewSurface` is. Probe
   * `supports("rendering.viewPdf@1")`; without it every call is refused. The
   * engine writes one at a time: another ends the first.
   */
  viewPdf(options?: ViewPdfOptions): ViewPdfWriter;
}

/** What {@link ViewSurfaceDoors.viewPdf} needs to start. */
export interface ViewPdfOptions {
  /** What a reader shows for the file. */
  title?: string;
  /** As {@link ViewSurfaceOptions.picture}. */
  picture?(key: string): Uint8Array | null;
}

/** A PDF being written. Disposing it before its end cancels it. */
export interface ViewPdfWriter extends Disposable {
  /** Write a page: a view scene as large as the paper, in points. Its bytes
   *  are handed over. Settles with the number of pages once it is in the
   *  file: make the next one then, so that one is held at a time. */
  add(scene: Uint8Array): Promise<number>;
  /** The file. Nothing can be added any more. */
  finish(): Promise<ViewPdfFile>;
}

/** A finished {@link ViewPdfWriter}. */
export interface ViewPdfFile {
  bytes: Uint8Array;
  pages: number;
  /** The faces that are not here, by name: their text is set in another. */
  missingFaces: string[];
  /** The faces a file may not embed: their text is drawn, and cannot be
   *  searched. */
  outlinedFaces: string[];
}

/** What {@link ViewSurfaceDoors.viewSurface} needs to start. */
export interface ViewSurfaceOptions {
  /** The canvas's size in device pixels. */
  width: number;
  height: number;
  /** Draw without a GPU where the browser has none to give: slower, and the
   *  same picture. `"only"` asks for none, as after a loss: a canvas the GPU
   *  had takes no other drawing, so that is a new surface's. */
  cpu?: boolean | "only";
  /** The GPU was lost and the browser grants no other for now, or the engine
   *  cannot draw a frame: nothing more shows until {@link ViewSurface.retry}
   *  succeeds. */
  onLost(why: string): void;
  /** The file's bytes of the picture a frame names `key` (PNG, JPEG and the
   *  other formats a page places); null without one. Asked once for each
   *  picture that shows, and again when the engine has let it go. The bytes
   *  are handed over: the array is empty afterwards. */
  picture?(key: string): Uint8Array | null;
}

/** One frame of a {@link ViewSurface}. */
export interface ViewSurfaceFrame {
  /** The engine's view scene, in points. Its bytes are handed over: the
   *  array is empty afterwards. */
  scene: Uint8Array;
  /** The canvas's size in device pixels; a new size resizes it. */
  width: number;
  height: number;
  /** 1 is 96 CSS pixels an inch. */
  zoom: number;
  /** Device pixels per CSS pixel. */
  dpr: number;
}

/** A canvas the engine draws a bundle's frames on. */
export interface ViewSurface extends Disposable {
  /** `"ready"` once the engine draws on the canvas; else why it does not:
   *  the browser has no WebGPU device to give, or the engine stopped or
   *  draws no such surface. */
  readonly opened: Promise<"ready" | "unsupported" | "engine">;
  /** Show a frame. One is under way at a time and only the newest waits.
   *  True once the display has it; false when a newer one took its place or
   *  nothing could draw it. */
  draw(frame: ViewSurfaceFrame): Promise<boolean>;
  /** After a loss: ask for a device again. True: the last frame shows. */
  retry(): Promise<boolean>;
}
