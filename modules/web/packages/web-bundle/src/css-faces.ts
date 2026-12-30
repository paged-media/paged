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

// The `@font-face` rules of a source, as web-render's `inputs.rs` reads them,
// and the identity of a face's bytes.
//
// The engine (Blitz) loads these faces itself through the resource provider
// and lays text out with them; engine-inputs.ts hands the same bytes to the
// host's scene-layer face table so the canvas draws the runs in them too.

import { fnv1a32Hex } from "@paged-media/helpers";

import { ask } from "../../web-model/src/rust";

/** One `@font-face` rule: the family it declares, its `url()` sources in
 *  order, its style as a face name (`"Bold"`, `"Light Italic"`, undefined
 *  for a regular face or a weight range), and the directory its URLs
 *  resolve against. */
export interface CssFace {
  family: string;
  srcs: string[];
  style?: string;
  base: string;
}

/** The `@font-face` rules `text` (a document with inline CSS, or a
 *  stylesheet) declares that name a family and at least one `url()`. Never
 *  throws. */
export function fontFaceRules(text: string, base = ""): CssFace[] {
  return ask("faces", text, base);
}

/** FNV-1a over the bytes: the identity of a face's bytes. */
export function bytesHash(bytes: Uint8Array): string {
  return fnv1a32Hex(bytes) + bytes.byteLength.toString(16);
}
