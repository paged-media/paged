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

/**
 * One format a page takes as a picture, as the engine publishes it (engine
 * ADR 1537): the catalog's `pictureFormats` rows, which plugin-sdk exports
 * as `PICTURE_FORMATS`. Pickers, drop zones and modules read this list and
 * keep none of their own.
 */
export interface PictureFormatInfo {
  /** The format's id: its usual extension (`jpg`, `psd`, `svg`). */
  name: string;
  /** Its name in a sentence (`JPEG`, `Photoshop`). */
  label: string;
  /** Its extensions, the usual one first, without the dot. */
  extensions: string[];
  /** Its media types, the usual one first. */
  mediaTypes: string[];
  /** A graphic frame can hold it. */
  inAFrame: boolean;
  /** It can become page items: paths, groups and text. */
  asItems: boolean;
}

/** What a file is as a picture, by its content (`host.assets.pictureInfo`). */
export interface PictureInfo {
  /** The {@link PictureFormatInfo.name} of its format. An Illustrator file
   *  saved with its PDF is a `pdf`, one saved as PostScript an `eps`. */
  format: string;
  /** Its natural size in points: a pixel, or an SVG's user unit, is one. */
  width: number;
  height: number;
  /** The pages of a PDF; 1 for anything else. */
  pages: number;
}
