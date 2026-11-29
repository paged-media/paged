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

// The two writes of an element's cursor (the cursor contract, editor ADR
// 1206). They live with the input primitives so a scrub can write its cursor
// without the shell; the shell re-exports them (`tools/cursor.ts`).

/** Write `css` as `element`'s cursor; null clears it. `important` outranks
 *  the cursors the chrome's own subtrees set. One of the two writes. */
export function writeCursor(
  element: HTMLElement,
  css: string | null,
  important = false,
): void {
  if (css === null) element.style.removeProperty("cursor");
  else element.style.setProperty("cursor", css, important ? "important" : "");
}

/** Show `css` on `element` over everything below it (a mode that owns
 *  every press: a loaded thread, an armed placement) until the returned
 *  function puts back what was there. The other write. */
export function holdCursor(element: HTMLElement, css: string): () => void {
  const previous = element.style.getPropertyValue("cursor");
  const priority = element.style.getPropertyPriority("cursor");
  writeCursor(element, css, true);
  return () => {
    if (previous) writeCursor(element, previous, priority === "important");
    else writeCursor(element, null);
  };
}
