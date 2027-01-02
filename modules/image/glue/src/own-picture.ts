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

// Whether a picture is the open document itself (image ADR 498) rather than
// one on a page. Settled once, when the bundle activates, for its host and its
// session: the panels leave out what speaks of the page's frame, and the tools
// have keys of their own.

const own = new WeakSet<object>();

/** `of`: the bundle's host or its session. */
export const ownPicture = (of: object): boolean => own.has(of);

export function markOwnPicture(...of: object[]): void {
  for (const one of of) own.add(one);
}
