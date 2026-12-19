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

// Shared headless-host bootstrap for the paged.web conformance specs.
// One wasm boot per SUITE FILE (in `beforeAll`), reused across the
// file's tests — booting per test would dominate the runtime.

import {
  createHeadlessHost,
  type HeadlessHost,
  mapBacking,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";
import { fileURLToPath } from "node:url";

// The engine is this package's own @paged-media/canvas-wasm devDependency.
// Without an anchor the headless harness resolves it from plugin-sdk's
// install location, which in the root Bun workspace is whichever version the
// store hoists, not the one this package pins.
const ENGINE_ANCHOR = fileURLToPath(new URL(".", import.meta.url));

export { mapBacking, silent };

export const openHost = (
  extra: Partial<Parameters<typeof createHeadlessHost>[0]> = {},
): Promise<HeadlessHost> =>
  createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silent,
    storage: mapBacking(),
    ...extra,
  });

/** Open `bytes` beside the document on screen, which comes back on screen:
 *  the other one waits behind, its id the answer. `h.documents.show(id)`
 *  puts either in front. The same bytes twice are two copies, whose element
 *  ids are the same. */
export async function openBehind(
  h: HeadlessHost,
  bytes: Uint8Array,
): Promise<string> {
  const front = h.documents.activeId()!;
  const behind = await h.documents.openBeside(bytes);
  await h.documents.show(front);
  return behind;
}
