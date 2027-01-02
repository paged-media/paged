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

import type { ApplicationMenu, ApplicationMenuRow } from "./types";

/** The commands a table names, in order: what the preset guard checks. */
export function commandsOfTable(
  menus: readonly ApplicationMenu[],
): readonly string[] {
  const of = (rows: readonly ApplicationMenuRow[]): string[] =>
    rows.flatMap((row) => {
      if (typeof row === "string") return [row];
      if ("kind" in row) return [];
      return "menu" in row ? of(row.rows) : [row.command];
    });
  return menus.flatMap((m) => of(m.rows));
}
