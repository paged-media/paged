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

// The module's rules, which are Rust (packages/web-render, `calls.rs`): what
// a source is and how it is stored, the template pass, the sanitiser, the
// scans of its CSS and the bake planner. A host without an editor runs the
// same code (web ADR 418). They come as `web_source`, a small wasm without
// the layout engine, which this module instantiates while it is imported,
// so that every function built on it answers at once, as the panels ask.
//
// Where the wasm cannot be loaded (a checkout in which it was never built)
// the import still succeeds and the first question says why.

import { instantiateWasmBindgen } from "@paged-media/wasm-boot";

/** The wasm-bindgen glue; typed here, since the built file is not in the
 *  repository. */
interface SourceGlue {
  default(init?: unknown): Promise<unknown>;
  web_source(call: string, args: string): string;
  font_format(bytes: Uint8Array): string | undefined;
}

let glue: SourceGlue | null = null;
let failure: unknown = null;
try {
  glue = await instantiateWasmBindgen<SourceGlue>({
    // @ts-ignore: built by scripts/build-wasm.sh, absent from the source tree.
    glue: () => import("../../web-bundle/bin/web_source.js"),
    // @ts-ignore: `?url` is a bundler affordance.
    wasmUrl: () => import("../../web-bundle/bin/web_source_bg.wasm?url"),
    wasmFile: () =>
      new URL("../../web-bundle/bin/web_source_bg.wasm", import.meta.url),
    notBuilt:
      "the paged.web source wasm is not built: moon run web:wasm (modules/web/scripts/build-wasm.sh)",
  });
} catch (err) {
  failure = err;
}

function loaded(): SourceGlue {
  if (glue) return glue;
  throw failure instanceof Error ? failure : new Error(String(failure));
}

/** Half a surrogate pair, which `JSON.stringify` writes as an escape and no
 *  UTF-8 text can hold, becomes the replacement character. */
const wellFormed = (json: string): string =>
  json.replace(/\\(?:u[dD][89a-fA-F][0-9a-fA-F]{2}|.)/g, (m) =>
    m.length > 2 ? "\ufffd" : m,
  );

/** What `call` answers for `args`, which travel as JSON. */
export function ask<T>(call: string, ...args: readonly unknown[]): T {
  const json = wellFormed(JSON.stringify(args));
  return JSON.parse(loaded().web_source(call, json)) as T;
}

/** {@link ask} while a module is imported: `none` in a checkout whose wasm
 *  was never built, where the import must still succeed. */
export const askAtStart = <T>(call: string, none: T): T =>
  glue ? ask<T>(call) : none;

/** The container of a font file by its first bytes. */
export function fontFormat(
  bytes: Uint8Array,
): "sfnt" | "woff" | "woff2" | null {
  const format = loaded().font_format(bytes.subarray(0, 4));
  return (format as "sfnt" | "woff" | "woff2" | undefined) ?? null;
}
