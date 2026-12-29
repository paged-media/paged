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

// The `paged.object.*` command contributions.

import type { CommandContribution } from "@paged-media/shell";
import { commandNeeds } from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import {
  type NudgeDirection,
  PAGED_OBJECT_BRING_FORWARD,
  PAGED_OBJECT_BRING_TO_FRONT,
  PAGED_OBJECT_DELETE,
  PAGED_OBJECT_EDIT_CLIPPING_CONTENTS,
  PAGED_OBJECT_GROUP,
  PAGED_OBJECT_HIDE,
  PAGED_OBJECT_LOCK,
  PAGED_OBJECT_MAKE_CLIPPING_MASK,
  PAGED_OBJECT_NUDGE_DOWN,
  PAGED_OBJECT_NUDGE_DOWN_LARGE,
  PAGED_OBJECT_NUDGE_LEFT,
  PAGED_OBJECT_NUDGE_LEFT_LARGE,
  PAGED_OBJECT_NUDGE_RIGHT,
  PAGED_OBJECT_NUDGE_RIGHT_LARGE,
  PAGED_OBJECT_NUDGE_UP,
  PAGED_OBJECT_NUDGE_UP_LARGE,
  PAGED_OBJECT_RELEASE_CLIPPING_MASK,
  PAGED_OBJECT_SELECT_PARENT_GROUP,
  PAGED_OBJECT_SEND_BACKWARD,
  PAGED_OBJECT_SEND_TO_BACK,
  PAGED_OBJECT_SHOW_ALL_ON_SPREAD,
  PAGED_OBJECT_UNGROUP,
  PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD,
} from "./ids";
import {
  notInsideAnEditContext,
  onSelectedObjects,
  onSelectionOutsidePathEdit,
  onSelectionWhereKeysApply,
} from "./when";

/** The closures a host binds to the commands. `nudge` is ONE closure
 *  for eight commands — direction and step are the command's identity,
 *  not the host's business. */
export interface ObjectCommandHandlers {
  bringToFront: () => void | Promise<void>;
  bringForward: () => void | Promise<void>;
  sendBackward: () => void | Promise<void>;
  sendToBack: () => void | Promise<void>;
  group: () => void | Promise<void>;
  ungroup: () => void | Promise<void>;
  selectParentGroup: () => void | Promise<void>;
  delete: () => void | Promise<void>;
  nudge: (direction: NudgeDirection, large: boolean) => void | Promise<void>;
  makeClippingMask: () => void | Promise<void>;
  releaseClippingMask: () => void | Promise<void>;
  editClippingContents: () => void | Promise<void>;
  lock: () => void | Promise<void>;
  unlockAllOnSpread: () => void | Promise<void>;
  hide: () => void | Promise<void>;
  showAllOnSpread: () => void | Promise<void>;
}

/** The eight nudge commands, as data: id, title, direction, step. */
const NUDGE_COMMANDS: ReadonlyArray<{
  id: string;
  title: string;
  direction: NudgeDirection;
  large: boolean;
}> = [
  {
    id: PAGED_OBJECT_NUDGE_LEFT,
    title: M.nudgeLeft,
    direction: "left",
    large: false,
  },
  {
    id: PAGED_OBJECT_NUDGE_RIGHT,
    title: M.nudgeRight,
    direction: "right",
    large: false,
  },
  {
    id: PAGED_OBJECT_NUDGE_UP,
    title: M.nudgeUp,
    direction: "up",
    large: false,
  },
  {
    id: PAGED_OBJECT_NUDGE_DOWN,
    title: M.nudgeDown,
    direction: "down",
    large: false,
  },
  {
    id: PAGED_OBJECT_NUDGE_LEFT_LARGE,
    title: M.nudgeLeft10,
    direction: "left",
    large: true,
  },
  {
    id: PAGED_OBJECT_NUDGE_RIGHT_LARGE,
    title: M.nudgeRight10,
    direction: "right",
    large: true,
  },
  {
    id: PAGED_OBJECT_NUDGE_UP_LARGE,
    title: M.nudgeUp10,
    direction: "up",
    large: true,
  },
  {
    id: PAGED_OBJECT_NUDGE_DOWN_LARGE,
    title: M.nudgeDown10,
    direction: "down",
    large: true,
  },
];

/** Build the object command set. `handlers` is the bag of closures
 *  owned by `CanvasAppIntegration` — the same shape `buildAppCommands`
 *  takes, so both register through one path. */

export function buildObjectCommands(
  handlers: ObjectCommandHandlers,
): CommandContribution[] {
  return [
    {
      id: PAGED_OBJECT_BRING_TO_FRONT,
      title: t(M.bringToFront),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.bringToFront(),
    },
    {
      id: PAGED_OBJECT_BRING_FORWARD,
      title: t(M.bringForward),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.bringForward(),
    },
    {
      id: PAGED_OBJECT_SEND_BACKWARD,
      title: t(M.sendBackward),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.sendBackward(),
    },
    {
      id: PAGED_OBJECT_SEND_TO_BACK,
      title: t(M.sendToBack),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.sendToBack(),
    },
    {
      id: PAGED_OBJECT_GROUP,
      title: t(M.group),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.group(),
    },
    {
      id: PAGED_OBJECT_UNGROUP,
      title: t(M.ungroup),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.ungroup(),
    },
    {
      id: PAGED_OBJECT_SELECT_PARENT_GROUP,
      title: t(M.selectParentGroup),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.selectParentGroup(),
    },
    {
      id: PAGED_OBJECT_DELETE,
      title: t(M.delete),
      category: "Object",
      when: onSelectionWhereKeysApply,
      applicability: commandNeeds(
        "outsideContext",
        "noText",
        "noPoint",
        "selection",
      ),
      handler: () => handlers.delete(),
    },
    ...NUDGE_COMMANDS.map(
      ({ id, title, direction, large }): CommandContribution => ({
        id,
        title: t(title),
        category: "Object",
        when: onSelectionWhereKeysApply,
        applicability: commandNeeds(
          "outsideContext",
          "noText",
          "noPoint",
          "selection",
        ),
        handler: () => handlers.nudge(direction, large),
      }),
    ),
    {
      id: PAGED_OBJECT_MAKE_CLIPPING_MASK,
      title: t(M.makeClippingMask),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.makeClippingMask(),
    },
    {
      id: PAGED_OBJECT_RELEASE_CLIPPING_MASK,
      title: t(M.releaseClippingMask),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.releaseClippingMask(),
    },
    {
      id: PAGED_OBJECT_EDIT_CLIPPING_CONTENTS,
      title: t(M.editClippingContents),
      category: "Object",
      when: onSelectedObjects,
      applicability: commandNeeds("outsideContext", "selection"),
      handler: () => handlers.editClippingContents(),
    },
    {
      id: PAGED_OBJECT_LOCK,
      title: t(M.lock),
      category: "Object",
      when: onSelectionOutsidePathEdit,
      applicability: commandNeeds(
        "outsideContext",
        "noText",
        "noPathEdit",
        "selection",
      ),
      handler: () => handlers.lock(),
    },
    {
      id: PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD,
      title: t(M.unlockAllOnSpread),
      category: "Object",
      when: notInsideAnEditContext,
      applicability: commandNeeds("document", "outsideContext"),
      handler: () => handlers.unlockAllOnSpread(),
    },
    {
      id: PAGED_OBJECT_HIDE,
      title: t(M.hide),
      category: "Object",
      when: onSelectionOutsidePathEdit,
      applicability: commandNeeds(
        "outsideContext",
        "noText",
        "noPathEdit",
        "selection",
      ),
      handler: () => handlers.hide(),
    },
    {
      id: PAGED_OBJECT_SHOW_ALL_ON_SPREAD,
      title: t(M.showAllOnSpread),
      category: "Object",
      when: notInsideAnEditContext,
      applicability: commandNeeds("document", "outsideContext"),
      handler: () => handlers.showAllOnSpread(),
    },
  ];
}
