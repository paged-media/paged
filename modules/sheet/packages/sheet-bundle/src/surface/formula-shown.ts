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

import type { WorkbookSession } from "../session";

/** The formula a bar shows for a cell: its input, or nothing for a hidden
 *  formula on a protected sheet (sheet ADR 517). The frame surface's bar
 *  and the control bar (Direct Layout 09.63) read it the same way. */
export function formulaShown(
  session: Pick<WorkbookSession, "cellProtectionAt" | "cellInputAt">,
  row: number,
  col: number,
): string {
  const p = session.cellProtectionAt(row, col);
  if (p?.sheetProtected && p.formulaHidden) return "";
  return session.cellInputAt(row, col);
}
