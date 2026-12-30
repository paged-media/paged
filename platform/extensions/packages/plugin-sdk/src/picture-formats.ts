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

// Engine ADR 1537 — what a page takes as a picture, read from the engine's
// catalog (`paged-sniff`, through `paged-introspect`'s `pictureFormats`).
// Pickers and drop zones take their lists from here instead of keeping one.
// A name only says what a file claims to be; what it is,
// `host.assets.pictureInfo` reads from its bytes.

import type { PictureFormatInfo } from "@paged-media/plugin-api";

// Named import, so the bundler keeps only this key of the catalog.
import { pictureFormats } from "../../plugin-api/src/catalog.json";

/** Every format a page takes as a picture, the most usual first. */
export const PICTURE_FORMATS: readonly PictureFormatInfo[] = pictureFormats;

/** The formats a graphic frame can hold. */
export const FRAME_PICTURE_FORMATS: readonly PictureFormatInfo[] =
  PICTURE_FORMATS.filter((f) => f.inAFrame);

/** The formats made of pixels: photos, scans and layered pictures. */
export const PIXEL_PICTURE_FORMATS: readonly PictureFormatInfo[] =
  PICTURE_FORMATS.filter((f) => !f.asItems);

/** The file types of `formats` as a picker and an importer list them:
 *  extensions with their dot, and media types. */
export function pictureFileTypes(formats: readonly PictureFormatInfo[]): {
  extensions: string[];
  mimeTypes: string[];
} {
  return {
    extensions: formats.flatMap((f) => f.extensions.map((e) => `.${e}`)),
    mimeTypes: formats.flatMap((f) => f.mediaTypes),
  };
}

/** What a file picker for a picture accepts: every format a frame can hold,
 *  or `formats`. */
export function pictureAccept(
  formats: readonly PictureFormatInfo[] = FRAME_PICTURE_FORMATS,
): string[] {
  const { extensions, mimeTypes } = pictureFileTypes(formats);
  return [...extensions, ...mimeTypes];
}

/** The format named `name` (`"svg"`); throws for a name the engine does not
 *  list. */
export function pictureFormat(name: string): PictureFormatInfo {
  const format = PICTURE_FORMATS.find((f) => f.name === name);
  if (!format) throw new Error(`no picture format is named ${name}`);
  return format;
}

/** The format a file claims to be by its name, or by its media type when the
 *  name says nothing; `undefined` for a file that is no picture. */
export function pictureFormatOf(
  name: string,
  mediaType?: string,
): PictureFormatInfo | undefined {
  const dot = name.lastIndexOf(".");
  const ext = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  const type = mediaType?.split(";")[0]!.trim().toLowerCase();
  return (
    PICTURE_FORMATS.find((f) => f.extensions.includes(ext)) ??
    (type
      ? PICTURE_FORMATS.find((f) => f.mediaTypes.includes(type))
      : undefined)
  );
}
