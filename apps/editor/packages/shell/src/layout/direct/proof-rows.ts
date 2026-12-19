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

// The rows of the document row's Proof ▾: how the View menu shows the page
// (its "proof" group: Proof view, Outline, Overprint and Pixel preview),
// in its order, wherever in the View menu they stand. A test reads them
// from the menus' own placement tables, so a group that is renamed there
// does not empty the button.

/** The View menu's screen modes, in the menu's order. */
export function proofRows<
  M extends { path: string; command?: string; group?: string; order?: number },
>(menus: readonly M[]): M[] {
  return menus
    .filter(
      (m) =>
        m.group === "proof" &&
        m.path.startsWith("View/") &&
        m.command !== undefined,
    )
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
