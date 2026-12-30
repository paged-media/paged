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

// Which files this module takes, by the engine's list (engine ADR 1537).

import {
  PIXEL_PICTURE_FORMATS,
  pictureAccept,
  pictureFileTypes,
  pictureFormat,
} from "@paged-media/plugin-sdk";

/** What a file picker for pixels accepts. */
export const PIXEL_FILES = pictureAccept(PIXEL_PICTURE_FORMATS);

/** What the raster importer accepts: every format made of pixels, and an
 *  EPS through its preview. */
export const RASTER_IMPORT = pictureFileTypes([
  ...PIXEL_PICTURE_FORMATS,
  pictureFormat("eps"),
]);
