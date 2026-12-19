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

// The bar's "Expand grid" (Direct Layout 09.63): the entered frame's grid
// goes full screen, the way the frame surface's own ⤢ takes it there. The
// bar is not inside the surface, so it asks through this per-session
// channel and the surface that is showing the session's grid answers. The
// open cell edit is the session's, so it stays bound to its cell.

type Listener = () => void;

const LISTENERS = new WeakMap<object, Set<Listener>>();

function of(session: object): Set<Listener> {
  let set = LISTENERS.get(session);
  if (!set) {
    set = new Set();
    LISTENERS.set(session, set);
  }
  return set;
}

/** The frame surface listens while it shows the session's grid. */
export function onExpandRequest(
  session: object,
  listener: Listener,
): () => void {
  const set = of(session);
  set.add(listener);
  return () => set.delete(listener);
}

/** Ask the surface showing the session's grid to expand it; false when no
 *  surface shows it. */
export function requestExpand(session: object): boolean {
  const set = of(session);
  for (const l of [...set]) l();
  return set.size > 0;
}
