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

// A surface mounted on a session, in place of the one an entered frame gets:
// it keeps every scene the grid hands it.

import type { GridScene } from "../../sheet-host-model/src";
import type { WorkbookSession } from "../src";

export interface ShownGrid {
  readonly scenes: GridScene[];
  /** The text of the cells shown last. */
  texts(): string[];
}

export function shownGrid(
  session: WorkbookSession,
  area = { wPt: 400, hPt: 200 },
): ShownGrid {
  const scenes: GridScene[] = [];
  session.attachFrameSurface((scene) => scenes.push(scene), area);
  return {
    scenes,
    texts: () => (scenes.at(-1)?.cells ?? []).map((cell) => cell.text),
  };
}
