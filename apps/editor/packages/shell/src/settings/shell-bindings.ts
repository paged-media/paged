/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Bindings for settings whose owner keeps a store of its own that the
// directory reaches without changing it: the command search's recent
// commands (chrome/palette-recents.ts). Clear recent commands is its
// reset; it removes that key and nothing else.

import { paletteRecentsOf } from "../chrome/palette-recents";
import { bindSetting } from "./bindings";

/** The same array for the same stored text, so a render reading it
 *  through `useSyncExternalStore` sees a stable snapshot. */
const lists = new WeakMap<object, { raw: string | null; ids: string[] }>();

bindSetting<string[]>("paged.palette.recents.v1", {
  get: (scope) => {
    const recents = paletteRecentsOf(scope);
    const raw = recents.raw();
    const known = lists.get(recents);
    if (known && known.raw === raw) return known.ids;
    const ids = recents.list();
    lists.set(recents, { raw, ids });
    return ids;
  },
  set: (scope, ids) => {
    const recents = paletteRecentsOf(scope);
    recents.clear();
    for (const id of [...ids].reverse()) recents.push(id);
  },
  reset: (scope) => paletteRecentsOf(scope).clear(),
  subscribe: (scope, listener) => paletteRecentsOf(scope).subscribe(listener),
  defaults: [],
});
