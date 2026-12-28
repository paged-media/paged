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

// Lists as long as a workbook has rows. `push(...list)` and `Math.min(...list)`
// pass every entry as an argument, and the call stack ends at about a hundred
// thousand of them ("Maximum call stack size exceeded").

/** Add every entry of `more` to the end of `list`. */
export function append<T>(list: T[], more: Iterable<T>): void {
  for (const entry of more) list.push(entry);
}

/** The smallest of `values`; `Infinity` of none, as `Math.min()`. */
export function minOf(values: Iterable<number>): number {
  let least = Infinity;
  for (const v of values) least = Math.min(least, v);
  return least;
}

/** The largest of `values`; `-Infinity` of none, as `Math.max()`. */
export function maxOf(values: Iterable<number>): number {
  let most = -Infinity;
  for (const v of values) most = Math.max(most, v);
  return most;
}
