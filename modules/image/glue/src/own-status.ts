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

// Whether a picture is the open document itself (image ADR 498) rather than
// What the session says of an edit where the picture is the document (image
// ADR 498): there is no frame it is shown in, no page that stays as it was
// and nothing to apply, so the lines that speak of them are said otherwise.

import { defineMessages } from "@paged-media/strings";

import { ownPicture } from "./own-picture";
import { S } from "./session-status";

const OWN = defineMessages("image.ownStatus", {
  psdExport: "Written as a Photoshop picture with its layers.",
  noneOpen: "No picture is open.",
  committingTheImageToTheDocument: "Getting the picture ready to save…",
  committed: "Ready to save: {count, plural, one {# layer} other {# layers}}.",
  committedInRgb:
    "The file has no CMYK profile, so the project holds the picture in RGB.",
  autoEnhanceSetLevelsWhiteBalance:
    "Auto-enhance set levels and white balance.",
  proofOn: "Proof view on.",
  filledSelection: "Filled the selection with {what}{how}",
  filledImage: "Filled the whole image with {what}{how}",
  resampled: "Resampled to {width}×{height} px ({filter}).",
  paintedUndoable: ".",
  croppedStraightened:
    "Cropped to {width}×{height} px and straightened by {angle}°.",
  cropped: "Cropped to {width}×{height} px.",
  compositedMasked: "{width}×{height} px, adjusted in the selection only.",
  composited: "{width}×{height} px.",
});

const ALL = { ...S, ...OWN } as typeof S;

/** In place of a status where no picture is open. */
export const NONE_OPEN = OWN.noneOpen;

/** The status lines of `session`. */
export const wordsOf = (session: object): typeof S =>
  ownPicture(session) ? ALL : S;
