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

// The `paged.object.*` command ids and the constants their verbs share.

export const PAGED_OBJECT_BRING_TO_FRONT = "paged.object.bringToFront";
export const PAGED_OBJECT_BRING_FORWARD = "paged.object.bringForward";
export const PAGED_OBJECT_SEND_BACKWARD = "paged.object.sendBackward";
export const PAGED_OBJECT_SEND_TO_BACK = "paged.object.sendToBack";
export const PAGED_OBJECT_GROUP = "paged.object.group";
export const PAGED_OBJECT_UNGROUP = "paged.object.ungroup";
export const PAGED_OBJECT_SELECT_PARENT_GROUP =
  "paged.object.selectParentGroup";
export const PAGED_OBJECT_DELETE = "paged.object.delete";
export const PAGED_OBJECT_NUDGE_LEFT = "paged.object.nudgeLeft";
export const PAGED_OBJECT_NUDGE_RIGHT = "paged.object.nudgeRight";
export const PAGED_OBJECT_NUDGE_UP = "paged.object.nudgeUp";
export const PAGED_OBJECT_NUDGE_DOWN = "paged.object.nudgeDown";
// The keybinding registry maps a key to a command ID and nothing else
// — no argument, no event — so "Shift is ×10" has to be four commands
// of its own rather than a flag on the four above.
export const PAGED_OBJECT_NUDGE_LEFT_LARGE = "paged.object.nudgeLeftLarge";
export const PAGED_OBJECT_NUDGE_RIGHT_LARGE = "paged.object.nudgeRightLarge";
export const PAGED_OBJECT_NUDGE_UP_LARGE = "paged.object.nudgeUpLarge";
export const PAGED_OBJECT_NUDGE_DOWN_LARGE = "paged.object.nudgeDownLarge";
export const PAGED_OBJECT_MAKE_CLIPPING_MASK = "paged.object.makeClippingMask";
export const PAGED_OBJECT_LOCK = "paged.object.lock";
export const PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD =
  "paged.object.unlockAllOnSpread";
export const PAGED_OBJECT_HIDE = "paged.object.hide";
export const PAGED_OBJECT_SHOW_ALL_ON_SPREAD = "paged.object.showAllOnSpread";
export const PAGED_OBJECT_RELEASE_CLIPPING_MASK =
  "paged.object.releaseClippingMask";
export const PAGED_OBJECT_EDIT_CLIPPING_CONTENTS =
  "paged.object.editClippingContents";

/** One arrow press, in points — InDesign's default cursor-key
 *  increment. */
export const NUDGE_STEP_PT = 1;
/** One Shift+arrow press: ten steps. */
export const NUDGE_LARGE_STEP_PT = 10;

export type NudgeDirection = "left" | "right" | "up" | "down";

/** Attribution the object layer publishes diagnostics under. */
export const OBJECT_DIAGNOSTIC_SOURCE = "paged.object";

/** The four Arrange verbs, spelled the way the wire spells them. */
export type ArrangeTarget = "front" | "forward" | "backward" | "back";
