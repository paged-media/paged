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

// The object and selection contexts' share of the host's controls (CB-2a):
// one module per context, gathered here for `registerHostControls`.

import { cellRangeContribution } from "./cell-range";
import { copyFieldContribution } from "./copy-field";
import { defaultsContribution } from "./defaults";
import { frameToolsContribution } from "./frame-tools";
import { freeTransformContribution } from "./free-transform";
import { gradientToolContribution } from "./gradient-tool";
import { groupContribution } from "./group";
import { lockedContribution } from "./locked";
import { multipleContribution } from "./multiple";
import { pageToolsContribution } from "./page-tools";
import { pictureContribution } from "./picture";
import { placingContribution } from "./placing";
import { selectionContribution } from "./selection";
import { textFrameContribution } from "./text-frame";
import { typeToolContribution } from "./type-tool";
import type { BarContribution } from "./types";

export function objectContextContributions(
  hasFrames: () => boolean,
): BarContribution {
  const parts = [
    selectionContribution(),
    multipleContribution(),
    groupContribution(),
    lockedContribution(),
    pictureContribution(),
    textFrameContribution(),
    freeTransformContribution(),
    defaultsContribution(),
    placingContribution(),
    cellRangeContribution(),
    // The tools in hand whose bar reads or writes the document or the
    // tools' shared options (CB-2c): the Type tool, frames and shapes,
    // pages and artboards.
    typeToolContribution(),
    frameToolsContribution(hasFrames),
    // The Gradient tool's target, stops and axis (09.32).
    gradientToolContribution(),
    pageToolsContribution(),
    // The copy editor's field (09.76): its limits beside the caret.
    copyFieldContribution(),
  ];
  return {
    groups: parts.flatMap((p) => p.groups),
    controls: parts.flatMap((p) => p.controls),
  };
}
