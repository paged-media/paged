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

// The names of media parts (extensions ADR 345, amendment 1): what
// `host.media.add` stores a movie's or a sound's bytes under.

import type { MediaKind } from "@paged-media/plugin-api";

/** Extensions ADR 345, amendment 1 — a media part's name: the first 128 bits of the
 *  bytes' SHA-256, in hex. */
export async function sha256Name(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
  );
  return Array.from(digest.slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** The extension a media part of type `mime` is named with. */
export function mediaExtension(mime: string, kind?: MediaKind): string {
  const known: Record<string, string> = {
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "video/ogg": "ogv",
    "video/x-m4v": "m4v",
    "video/x-msvideo": "avi",
    "video/x-ms-wmv": "wmv",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/ogg": "ogg",
    "audio/webm": "weba",
    "audio/aac": "aac",
    "audio/flac": "flac",
  };
  const m = mime.toLowerCase().split(";")[0]!.trim();
  return (
    known[m] ?? (kind === "sound" || m.startsWith("audio/") ? "m4a" : "mp4")
  );
}
