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

// Image ▸ New image… (image ADR 490): an image to paint in. Made as a file
// would be (a PNG of one colour), so it is opened, converted and placed by
// the same steps as a picture that was opened, and lands in a frame of its
// own on the page in view. Where the picture is the document (image ADR
// 498) the same file is opened as one (picture-kind.ts).

import type { BundleHost } from "@paged-media/plugin-api";
import { hostHere } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import type { ImageEngine } from "./engine";
import { placeOpenImage } from "./open-picture";
import type { ImageSession } from "./session";

const M = defineMessages("image.newImage", {
  untitled: "Untitled image",
  badSize:
    "An image is 1 to {side} pixels on a side, and at most {area} megapixels.",
  failed: "The image was not made: {error}",
  made: "{width} × {height} px, ready to paint in.",
  notEntered:
    "The image is on the page, but its pixels could not be opened for editing. Double-click it to try again.",
});

/** The longest side, and the most pixels, a new image has: Photoshop's
 *  30 000 px, and what one 16-bit layer still fits in memory with. */
export const MAX_SIDE = 30_000;
export const MAX_MEGAPIXELS = 100;

export interface NewImageOptions {
  width: number;
  height: number;
  ppi: number;
  color: "rgb" | "cmyk" | "gray";
  bits: 8 | 16;
  background: "white" | "foreground" | "transparent";
}

export const NEW_IMAGE_DEFAULTS: NewImageOptions = {
  width: 1600,
  height: 1200,
  ppi: 300,
  color: "rgb",
  bits: 8,
  background: "white",
};

export const validSize = (width: number, height: number): boolean =>
  [width, height].every(
    (n) => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE,
  ) && width * height <= MAX_MEGAPIXELS * 1e6;

/** What a new image is, before its size is known. */
type Ground = Pick<NewImageOptions, "width" | "height" | "ppi" | "background">;

/** A PNG of one colour: the file a new image is opened from. */
export function newImagePng(
  engine: ImageEngine,
  foreground: readonly number[],
  { width, height, ppi, background }: Ground,
): Uint8Array {
  const paint: readonly number[] =
    background === "transparent"
      ? [0, 0, 0, 0]
      : background === "white"
        ? [255, 255, 255, 255]
        : [...foreground.slice(0, 3).map((v) => Math.round(v * 255)), 255];
  const rgba = new Uint8Array(width * height * 4);
  new Uint32Array(rgba.buffer).fill(
    new Uint32Array(Uint8Array.from(paint).buffer)[0]!,
  );
  return engine.stampPpi(engine.encode(rgba, width, height, "png"), ppi);
}

/** The session's verbs that make an image. */
export interface NewImageVerbs {
  /** Image ▸ New image…: make it, place it in a frame of its own and enter
   *  it. False, and the status says why, when any of that failed. */
  newImage(options: NewImageOptions): Promise<boolean>;
  /** The file of a new image. Rejects with the reason. */
  newImageFile(options: Ground): Promise<Uint8Array>;
  /** Boot the engine; whether it has a GPU. */
  engineGpu(): Promise<boolean>;
}

export function createNewImageVerbs(
  host: BundleHost,
  session: () => ImageSession,
  ensureEngine: () => Promise<ImageEngine | null>,
  say: (status: string) => void,
): NewImageVerbs {
  return {
    newImage: (options) =>
      createNewImage(host, session(), ensureEngine, say, options),
    async newImageFile(options) {
      if (!validSize(options.width, options.height))
        throw new Error(t(M.badSize, { side: MAX_SIDE, area: MAX_MEGAPIXELS }));
      const engine = await ensureEngine();
      if (!engine) throw new Error(session().state().status);
      return newImagePng(engine, session().state().colors.fg, options);
    },
    engineGpu: async () =>
      (await ensureEngine()) !== null && session().state().gpu,
  };
}

export async function createNewImage(
  host: BundleHost,
  session: ImageSession,
  ensureEngine: () => Promise<ImageEngine | null>,
  say: (status: string) => void,
  o: NewImageOptions,
): Promise<boolean> {
  if (!validSize(o.width, o.height)) {
    say(t(M.badSize, { side: MAX_SIDE, area: MAX_MEGAPIXELS }));
    return false;
  }
  const here = hostHere(host);
  try {
    const engine = await ensureEngine();
    if (!engine) throw new Error(session.state().status);
    const png = newImagePng(engine, session.state().colors.fg, o);
    if (!(await session.importBytes(`${t(M.untitled)}.png`, png, true)))
      throw new Error(session.state().status);
    // Exactly this: a PNG keeps whole pixels per metre.
    session.setResolution(o.ppi);
    if (o.color !== "rgb") await session.setColorMode(o.color);
    if (o.bits !== 8) await session.setBits(o.bits);
    const { mode } = session.state();
    if (mode.color !== o.color || mode.bits !== o.bits)
      throw new Error(session.state().status);
    const frame = await placeOpenImage(here, session);
    await session.closeDialog();
    await here.selection.set([frame]);
    const entered =
      !here.supports("shell.enterEditContext@1") ||
      (await host.shell
        .enterEditContext("rasterImage", frame)
        .catch(() => false));
    if (!entered) {
      say(t(M.notEntered));
      return false;
    }
    say(t(M.made, { width: o.width, height: o.height }));
    return true;
  } catch (err) {
    const why = err instanceof Error ? err : new Error(String(err));
    const error =
      why.cause === undefined ? why.message : `${why.message} (${why.cause})`;
    say(t(M.failed, { error }));
    return false;
  }
}
