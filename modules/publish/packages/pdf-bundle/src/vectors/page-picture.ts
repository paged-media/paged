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

// One page of a PDF or Illustrator file as a picture, drawn by the engine as
// a frame that shows the page draws it (extensions ADR 1105).

import { encodePng } from "@paged-media/helpers";
import type { BundleHost } from "@paged-media/plugin-api";

import type { PageInfo } from "./ir";

/** The 1-based `page` of `bytes`, `width` pixels wide, as a PNG over
 *  nothing; `null` when it cannot be drawn. */
export async function pagePicture(
  host: BundleHost,
  bytes: Uint8Array,
  page: number,
  source: PageInfo,
  width: number,
): Promise<Uint8Array | null> {
  const tall = source.height_pt / source.width_pt;
  const maxDimension = Math.max(1, Math.round(width * Math.max(1, tall)));
  const pixels = await host.assets.decodeImage?.(bytes, { page, maxDimension });
  return pixels ? encodePng(pixels) : null;
}
