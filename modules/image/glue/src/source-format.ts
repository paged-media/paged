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

// Which container a file is, by its first bytes.

import type { SaveBackFormat } from "./engine";

/** The largest side a PSD can have; a larger image is a PSB. */
export const PSD_MAX_SIDE = 30_000;

/** "8BPS" — the PSD/PSB magic. */
export const isPsd = (bytes: Uint8Array): boolean =>
  bytes.length >= 4 &&
  bytes[0] === 0x38 &&
  bytes[1] === 0x42 &&
  bytes[2] === 0x50 &&
  bytes[3] === 0x53;

/** Sniff the ORIGINAL container so the save-back lane re-encodes into
 *  the format the file already was (never inventing a lossy one): JPEG,
 *  TIFF and WebP go back as themselves. Every other container (GIF,
 *  BMP, AVIF, HDR, ...) falls to PNG — the lossless default. */
export const sniffFormat = (bytes: Uint8Array): SaveBackFormat | "psd" => {
  if (isPsd(bytes)) return "psd";
  const b = (i: number) => bytes[i] ?? -1;
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "jpeg";
  const tiff =
    (b(0) === 0x49 && b(1) === 0x49 && b(2) === 42 && b(3) === 0) ||
    (b(0) === 0x4d && b(1) === 0x4d && b(2) === 0 && b(3) === 42);
  if (tiff) return "tiff";
  const riff = b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46;
  const webp =
    b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50;
  if (riff && webp) return "webp";
  return "png";
};
