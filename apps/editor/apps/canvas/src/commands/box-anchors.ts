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

// The nine points of a box, by the engine's names (`BoxAnchor`, IDML's
// AnchorPoint), for the editor's two spellings of them.

import type { BoxAnchor } from "@paged-media/client";
import type { TransformAnchor } from "@paged-media/shell";

/** The nine reference points of a dialog's grid, row by row. */
export const REFERENCE_POINTS = [
  "topLeft",
  "top",
  "topRight",
  "left",
  "center",
  "right",
  "bottomLeft",
  "bottom",
  "bottomRight",
] as const;
export type ReferencePoint = (typeof REFERENCE_POINTS)[number];

export const REFERENCE_ANCHOR: Readonly<Record<ReferencePoint, BoxAnchor>> = {
  topLeft: "TopLeftAnchor",
  top: "TopCenterAnchor",
  topRight: "TopRightAnchor",
  left: "LeftCenterAnchor",
  center: "CenterAnchor",
  right: "RightCenterAnchor",
  bottomLeft: "BottomLeftAnchor",
  bottom: "BottomCenterAnchor",
  bottomRight: "BottomRightAnchor",
};

/** The handle names of a canvas gesture. */
export const HANDLE_ANCHOR: Readonly<Record<TransformAnchor, BoxAnchor>> = {
  northWest: "TopLeftAnchor",
  north: "TopCenterAnchor",
  northEast: "TopRightAnchor",
  west: "LeftCenterAnchor",
  center: "CenterAnchor",
  east: "RightCenterAnchor",
  southWest: "BottomLeftAnchor",
  south: "BottomCenterAnchor",
  southEast: "BottomRightAnchor",
};
