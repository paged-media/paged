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

// The order of copies and pastes. Writing the system clipboard takes a
// moment, on a slow machine a tenth of a second and more: a paste typed
// right after its copy read what was there before, or nothing. The page has
// one system clipboard, so every write of an editing copy (page items, a
// bundle's cells, text) is noted here, and every read waits for the last one.

let last: Promise<unknown> = Promise.resolve();

/** Note a write of the system clipboard; answers it. */
export function copying<T>(write: Promise<T>): Promise<T> {
  // A refused copy is the copy's own answer, not the next paste's.
  last = write.catch(() => undefined);
  return write;
}

/** Settles when the last copy is on the clipboard, or was refused. */
export const copyDone = (): Promise<unknown> => last;
