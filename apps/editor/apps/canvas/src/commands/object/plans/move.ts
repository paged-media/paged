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

// The one write that moves a selection, shared by the nudge, the Transform
// panel's X / Y, a constraint's fix and the customer preview.

import type { ElementId, Mutation } from "@paged-media/client";
import {
  NUDGE_LARGE_STEP_PT,
  NUDGE_STEP_PT,
  type NudgeDirection,
} from "../ids";
import { isPageItem } from "./tree";

/** The step a nudge command stands for, in spread space (y grows
 *  DOWN the page, so "up" is negative). */
export function nudgeDelta(
  direction: NudgeDirection,
  large: boolean,
): [number, number] {
  const step = large ? NUDGE_LARGE_STEP_PT : NUDGE_STEP_PT;
  switch (direction) {
    case "left":
      return [-step, 0];
    case "right":
      return [step, 0];
    case "up":
      return [0, -step];
    case "down":
      return [0, step];
  }
}

/** The page items of `items` moved by `(dx, dy)` points along the page's
 *  axes, whatever they are and however they are turned (engine ADR 1528). */
export function moveItems(
  items: readonly ElementId[],
  dx: number,
  dy: number,
): Mutation {
  return {
    op: "transformItems",
    args: { items: items.filter(isPageItem), change: { translate: [dx, dy] } },
  };
}
