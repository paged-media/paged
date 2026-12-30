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

// The names of the Image Trace presets, Illustrator's. What each stands for is
// the kernel's (`paged-trace`, `presets.rs`).

import type { TracePreset } from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

/** The preset ids, in Illustrator's menu order. */
export const TRACE_PRESET_IDS = [
  "default",
  "highFidelityPhoto",
  "lowFidelityPhoto",
  "colors3",
  "colors6",
  "colors16",
  "shadesOfGray",
  "blackAndWhiteLogo",
  "sketchedArt",
  "silhouettes",
  "lineArt",
  "technicalDrawing",
] as const satisfies readonly TracePreset[];

export type TracePresetId = TracePreset;

/** The preset names, message keys read in the editor's locale. */
export const TRACE_PRESET_NAMES = defineMessages("draw.tracePreset", {
  default: "Default",
  highFidelityPhoto: "High fidelity photo",
  lowFidelityPhoto: "Low fidelity photo",
  colors3: "3 colors",
  colors6: "6 colors",
  colors16: "16 colors",
  shadesOfGray: "Shades of gray",
  blackAndWhiteLogo: "Black and white logo",
  sketchedArt: "Sketched art",
  silhouettes: "Silhouettes",
  lineArt: "Line art",
  technicalDrawing: "Technical drawing",
});
