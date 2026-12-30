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

// Bytes helpers of the public SDK. It cannot import the internal
// @paged-media/helpers (PM-0002), so it keeps its own copy, one per SDK.

/** Standard base64 of bytes (the SDK's one encoder: the data: URIs of
 *  `object-schema.ts` and the local image host's jobs). Chunked through `String.fromCharCode`, so a large
 *  image never exceeds the argument limit; `btoa` exists in every realm. */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The bytes of base64 text, or of a `data:` URI that carries them; null
 *  when it is neither. */
export function fromBase64(text: string): Uint8Array | null {
  const comma = text.startsWith("data:") ? text.indexOf(",") : -1;
  if (text.startsWith("data:") && !text.slice(0, comma).endsWith(";base64"))
    return null;
  const payload = text.slice(comma + 1).trim();
  if (!BASE64.test(payload) || payload.length % 4 !== 0) return null;
  return Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
}
