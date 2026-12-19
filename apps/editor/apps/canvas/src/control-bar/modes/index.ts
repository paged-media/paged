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

// The workspaces' bars (Direct Layout 09.58, 09.59, 09.62, 09.71 to 09.74): the controls a
// workflow mode other than Design adds after the selection's, gathered here
// for `registerHostControls`. A module's workspace (Data) contributes its
// own through `host.contribute.control`.

import type { BarContribution } from "../contexts/types";
import { contentModeContribution } from "./content";
import { exportModeContribution } from "./export";
import { prepressModeContribution } from "./prepress";
import { reviewModeContribution } from "./review";

export function modeContributions(): BarContribution {
  const parts = [
    contentModeContribution(),
    prepressModeContribution(),
    reviewModeContribution(),
    exportModeContribution(),
  ];
  return {
    groups: parts.flatMap((p) => p.groups),
    controls: parts.flatMap((p) => p.controls),
  };
}
