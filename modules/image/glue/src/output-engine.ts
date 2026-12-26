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

// The engine doors around a decode, an export and a commit (image ADRs 492,
// 493): samples at their own depth, how they were read, a new PSD, and the
// picture a frame holds.

import { displayTreatmentOf, type DisplayTreatment } from "./display-treatment";
import type { DecodedRGBA } from "./decode-pool";
import type {
  AdjustParams,
  DecodedHandleWasm,
  DecodedInfo,
  ImageEngine,
} from "./engine";

/** The panel's values as the engine's adjust doors take them. */
type AdjustArgs =
  Parameters<OutputWasm["adjust_image_handle"]> extends [number, ...infer R]
    ? Readonly<R>
    : never;

/** The raw wasm exports these doors wrap. */
export interface OutputWasm {
  adjust_image_handle(
    handle: number,
    exposure_ev: number,
    brightness: number,
    contrast: number,
    saturation: number,
    temp: number,
    tint: number,
    in_black: number,
    in_white: number,
    gamma: number,
    out_black: number,
    out_white: number,
    curve_lut: Uint8Array,
    blur_sigma: number,
    sharpen_amount: number,
    hue_degrees: number,
    invert: boolean,
    ext: Float32Array,
  ): Promise<DecodedHandleWasm>;
  ingest_rgba32f(
    width: number,
    height: number,
    samples: Float32Array,
  ): DecodedHandleWasm;
  image_samples32f(handle: number): Float32Array;
  image_note_ingest(
    handle: number,
    display: number,
    depth_reduced: boolean,
  ): DecodedHandleWasm;
  layers_frame_image(ppi: number): Promise<Uint8Array>;
  layers_adopt_inks(handle: number, bytes: Uint8Array): boolean;
  psd_new(width: number, height: number): number;
}

export interface OutputEngine {
  /** {@link adjust} at the image's own depth, as a NEW engine-held image
   *  (free it): what an export of the adjusted picture encodes. */
  adjustHandle(handle: number, params: AdjustParams): Promise<DecodedInfo>;
  /** The float twin: linear light, values above white kept. */
  ingestRgba32f(
    width: number,
    height: number,
    samples: Float32Array,
  ): DecodedInfo;
  /** A float image's own samples (`width*height*4`, linear light). */
  imageSamples32f(handle: number): Float32Array;
  /** Say how a handed-over image was read: the worker's display code and
   *  whether its decoder reduced the depth. */
  noteIngest(
    handle: number,
    display: number,
    depthReduced: boolean,
  ): DecodedInfo;
  /** The open stack's picture for its frame where a PNG in sRGB would
   *  change its colors: a CMYK document's inks as a CMYK TIFF, an RGB
   *  document in its own space as a PNG that says so (image ADR 493).
   *  Null: any other document. */
  layersFrameImage(ppi: number | null): Promise<Uint8Array | null>;
  /** The stack just opened over `handle` takes the inks and the profile of
   *  the flat CMYK file `bytes` (image ADR 493). False: not such a file. */
  layersAdoptInks(handle: number, bytes: Uint8Array): boolean;
  /** Retain a new, empty PSD (a PSB when a side is over 30 000 px) for a
   *  stack that came from no Photoshop file (image ADR 492). */
  psdNew(width: number, height: number): number;
}

/** A handle's readout, with its wasm object freed. */
const infoOf = (h: DecodedHandleWasm): DecodedInfo => {
  const info = {
    handle: h.handle,
    width: h.width,
    height: h.height,
    display: displayTreatmentOf(h.display),
    depthReduced: h.depth_reduced === true,
  };
  h.free();
  return info;
};

export function outputEngine(
  wasm: OutputWasm,
  adjustArgs: (p: AdjustParams) => AdjustArgs,
): OutputEngine {
  return {
    adjustHandle: async (handle, p) =>
      infoOf(await wasm.adjust_image_handle(handle, ...adjustArgs(p))),
    ingestRgba32f: (width, height, samples) =>
      infoOf(wasm.ingest_rgba32f(width, height, samples)),
    imageSamples32f: (handle) => wasm.image_samples32f(handle),
    noteIngest: (handle, display, reduced) =>
      infoOf(wasm.image_note_ingest(handle, display, reduced)),
    layersAdoptInks: (handle, bytes) => wasm.layers_adopt_inks(handle, bytes),
    layersFrameImage: async (ppi) => {
      const bytes = await wasm.layers_frame_image(ppi ?? 0);
      return bytes.length > 0 ? bytes : null;
    },
    psdNew: (width, height) => wasm.psd_new(width, height),
  };
}

/** The picture a commit puts in the frame, from the stack as it is now:
 *  `rgba` as an sRGB PNG, or the document's own space (ADR 493). */
export async function framePicture(
  engine: ImageEngine,
  src: { handle: number; width: number; height: number },
  ppi: number | null,
): Promise<{ png: Uint8Array; own: boolean }> {
  const { handle, width, height } = src;
  // Read before the first wait: the engine may hold another picture then.
  const rgba = engine.tile(handle, 0, 0, width, height);
  const plain = engine.encode(rgba, width, height, "png");
  const own = await engine.layersFrameImage(ppi);
  if (own) return { png: own, own: true };
  return {
    png: ppi === null ? plain : engine.stampPpi(plain, ppi),
    own: false,
  };
}

/** Register what a decode worker answered. A deeper source crosses as its
 *  samples, so the document keeps the depth the main-thread decode would
 *  have; raw pixels carry neither the display transform the worker ran nor
 *  what it reduced, so both are said (ADRs 479, 492). */
export function registerDecoded(
  engine: ImageEngine,
  decoded: DecodedRGBA,
): DecodedInfo {
  const { width, height, samples16, samples32f } = decoded;
  const { handle } = samples32f
    ? engine.ingestRgba32f(width, height, samples32f)
    : samples16
      ? engine.ingestRgba16(width, height, samples16)
      : engine.ingestRgba8(width, height, decoded.rgba);
  return engine.noteIngest(
    handle,
    decoded.display ?? 1,
    decoded.depthReduced === true,
  );
}

/** A flat CMYK picture just opened stays in its inks (ADR 493). */
export function adoptInks(
  engine: ImageEngine,
  src: { handle: number; display: DisplayTreatment },
  bytes: Uint8Array,
  log: { warn(message: string, err: unknown): void },
): boolean {
  if (src.display !== "cmyk-converted") return false;
  try {
    return engine.layersAdoptInks(src.handle, bytes);
  } catch (err) {
    log.warn("the picture's inks were not read", err);
    return false;
  }
}
