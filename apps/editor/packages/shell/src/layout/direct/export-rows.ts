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

// The rows of the header's Export ▾ (Direct Layout chapter 03): the File
// menu's own production rows (its `produce` group, wherever the menu puts
// them, a bundle's included), without the PDF export the button's face
// runs and without Print and Package, which hand the publication over
// rather than write a format. Read by group, not by path: the rows moved
// with the menus once (the brief's chapter 33) and the menu went empty.

import type { MenuItemContribution } from "../../registries/menu";

/** The export the split button's face runs. */
export const PRIMARY_EXPORT = "paged.file.exportPdf";

const NOT_A_FORMAT: ReadonlySet<string> = new Set([
  PRIMARY_EXPORT,
  "paged.file.print",
  "paged.file.package",
]);

export function exportRows<
  M extends Pick<MenuItemContribution, "path" | "command" | "group" | "order">,
>(rows: readonly M[]): M[] {
  return rows
    .filter(
      (m) =>
        m.path.startsWith("File/") &&
        m.group === "produce" &&
        m.command !== undefined &&
        !NOT_A_FORMAT.has(m.command),
    )
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
