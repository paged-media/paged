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

// The text contexts' share of the host's controls (CB-2b): one module per
// context, gathered here for `registerHostControls`.
//
//   paged.layout.text, .cell, .caret  ./range (09.16–09.19, 09.75)
//   paged.layout.cell                 ./cell (09.21)
//   paged.layout.textFrame, .overset  ./frame (09.13, 09.14)
//   paged.layout.thread               ./thread (09.15)

import { cellContribution } from "./cell";
import { frameContribution } from "./frame";
import type { TextBarContribution } from "./kit";
import { rangeContribution } from "./range";
import { threadContribution } from "./thread";

export function textContextContributions(): TextBarContribution {
  const parts = [
    cellContribution(),
    rangeContribution(),
    frameContribution(),
    threadContribution(),
  ];
  return {
    groups: parts.flatMap((p) => p.groups),
    controls: parts.flatMap((p) => p.controls),
  };
}
