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

// How `host.shell.openPanel` opens a panel (extensions ADR 348, amendments 1
// and 4): the object it should edit, and the list row the focus returns to.
// Re-exported from host.ts, whose ShellSurface takes them.

/** Extensions ADR 348 amendment 1 — how `host.shell.openPanel` opens a
 *  panel. */
export interface OpenPanelOptions {
  /** The object the panel should edit (an ADR 131 address). */
  target?: string;
  /** Amendment 4 — the list row the focus returns to when the user comes
   *  back to the panel from a step it opened. A panel with no such row
   *  ignores it. */
  focus?: PanelFocus;
}

/** Extensions ADR 348 amendment 4 — a list row to give the focus to as a
 *  panel opens: the host shows the row (in its list's search, below),
 *  scrolls it into view, highlights it and focuses it. The selection is
 *  the bundle's own (its list's `selectionBinding`); the host leaves it. */
export interface PanelFocus {
  /** The row's id, as its list reads it (a schema list's `idField`). */
  id: string;
  /** The words the row's list searches by. Absent, the list keeps the
   *  search it has, unless that hides the row: then it is cleared. */
  query?: string;
}
