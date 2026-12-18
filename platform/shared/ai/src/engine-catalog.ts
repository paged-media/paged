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

// The engine catalog, shipped with this package so a consumer does not have
// to install @paged-media/canvas-wasm (its introspect entry alone is 11.5 MB of wasm) to read 140 KB of
// JSON. A separate entry point: the editor loads it on the first AI request,
// not at boot.
//
// It is the engine's own file, which plugin-api vendors byte for byte
// (`platform/extensions/scripts/sync-catalog.mjs --check` holds the two
// equal). It is not plugin-api's copy: plugin-sdk reads a few keys of that
// one at boot, and a whole-file import of the same module here would put
// the entire catalog in the editor's first load (Direct Layout BUD-2).

import catalog from "../../../../engine/core/crates/paged-introspect/catalog.json";

import type { ApiCatalog } from "./catalog";

const ENGINE_CATALOG = catalog as unknown as ApiCatalog;

export default ENGINE_CATALOG;
