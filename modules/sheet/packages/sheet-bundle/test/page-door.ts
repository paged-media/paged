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

// The page modules for specs whose engine is a fake: the real wasm's `page`
// door, and the content a fake range shows. What the doors answer is tested
// in Rust (`sheet_file::page`).

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { wrapEngine, type SheetEngine } from "../src";
import type { PageDoor } from "../src/page-doors";
import type { LoweredContent } from "../../sheet-host-model/src";

const WASM = fileURLToPath(new URL("../bin/sheet_js_bg.wasm", import.meta.url));
export const ENGINE_BUILT = existsSync(WASM);

/** From its file: the DOM specs have a window, and no server to fetch from. */
async function boot(): Promise<SheetEngine> {
  const glue = await import(WASM.replace("_bg.wasm", ".js"));
  glue.initSync({ module: readFileSync(WASM) });
  return wrapEngine(new glue.SheetEngine());
}

const real = ENGINE_BUILT ? await boot() : null;

export const page: PageDoor = (door, ask) => {
  if (!real)
    throw new Error("the sheet wasm is not built (moon run sheet:wasm)");
  return real.page(door, ask);
};

export const EMPTY_CONTENT: LoweredContent = {
  cols: [],
  rows: [],
  rules: { h: [], v: [] },
  merges: [],
};

/** The placement half of a fake engine: every range and window shows
 *  `content`. */
export const placementDoors = (
  content: () => LoweredContent = () => EMPTY_CONTENT,
): Pick<
  SheetEngine,
  "page" | "placedRange" | "placedWindow" | "firstRows"
> => ({
  page,
  placedRange: () => content(),
  placedWindow: () => ({ content: content(), range: null, starts: [] }),
  firstRows: () => null,
});
