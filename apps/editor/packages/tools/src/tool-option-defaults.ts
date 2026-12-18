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

// The value each built-in tool option reads as while the user has not set
// it, per settings key (Direct Layout 12.12). The app hands them to the
// shell's tool-settings store, so the rail's popover, the contextual bar,
// Settings ▸ Tool options and the gesture read the same number, and
// Reset this tool returns to it. Each is the handler's own fallback. A
// select reads as its first option without one.

import type { ToolSettings } from "@paged-media/shell";

import {
  ARTBOARD_OPTION_DEFAULTS,
  ARTBOARD_TOOL_ID,
} from "./handlers/artboard-tool";
import {
  EYEDROPPER_DEFAULTS,
  EYEDROPPER_TOOL_ID,
} from "./handlers/eyedropper-tool";
import {
  FRAME_OPTION_DEFAULTS,
  FRAME_SETTINGS_ID,
} from "./handlers/frame-options";
import {
  FEATHER_DEFAULTS,
  GRADIENT_FEATHER_TOOL_ID,
} from "./handlers/gradient-feather-tool";
import { GRADIENT_SWATCH_TOOL_ID } from "./handlers/gradient-tool";
import { PENCIL_DEFAULTS, PENCIL_TOOL_ID } from "./handlers/pencil-tool";
import { POLYGON_OPTION_DEFAULTS } from "./handlers/polygon-tool";
import { DEFAULT_TOLERANCE_PT } from "./handlers/smooth-tool";

export const TOOL_OPTION_DEFAULTS: Readonly<Record<string, ToolSettings>> = {
  "paged.tool.polygon": { ...POLYGON_OPTION_DEFAULTS },
  [FRAME_SETTINGS_ID]: { ...FRAME_OPTION_DEFAULTS },
  [PENCIL_TOOL_ID]: { ...PENCIL_DEFAULTS },
  "paged.tool.smooth": { tolerance: DEFAULT_TOLERANCE_PT },
  [GRADIENT_SWATCH_TOOL_ID]: { spread: 0 },
  [GRADIENT_FEATHER_TOOL_ID]: { ...FEATHER_DEFAULTS },
  [EYEDROPPER_TOOL_ID]: { ...EYEDROPPER_DEFAULTS },
  [ARTBOARD_TOOL_ID]: { ...ARTBOARD_OPTION_DEFAULTS },
};
