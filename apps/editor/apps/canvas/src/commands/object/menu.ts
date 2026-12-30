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

// The Object menu's rows of the object layer.

import type { RouteContribution } from "@paged-media/shell";
import { placed } from "@paged-media/shell";
import { t } from "@paged-media/strings";

import {
  PAGED_OBJECT_BRING_FORWARD,
  PAGED_OBJECT_BRING_TO_FRONT,
  PAGED_OBJECT_DELETE,
  PAGED_OBJECT_EDIT_CLIPPING_CONTENTS,
  PAGED_OBJECT_GROUP,
  PAGED_OBJECT_HIDE,
  PAGED_OBJECT_LOCK,
  PAGED_OBJECT_MAKE_CLIPPING_MASK,
  PAGED_OBJECT_NUDGE_DOWN,
  PAGED_OBJECT_NUDGE_LEFT,
  PAGED_OBJECT_NUDGE_RIGHT,
  PAGED_OBJECT_NUDGE_UP,
  PAGED_OBJECT_RELEASE_CLIPPING_MASK,
  PAGED_OBJECT_SELECT_PARENT_GROUP,
  PAGED_OBJECT_SEND_BACKWARD,
  PAGED_OBJECT_SEND_TO_BACK,
  PAGED_OBJECT_SHOW_ALL_ON_SPREAD,
  PAGED_OBJECT_UNGROUP,
  PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD,
} from "./ids";
import { M } from "./messages";
import {
  notInsideAnEditContext,
  objectKeysApply,
  objectVerbApplies,
} from "./when";

/** Menu projection. The Object menu already had its slot in the kit's
 *  nine-menu line and its `Arrange` / `Group` rows as DISABLED seams
 *  (`cockpit-menus.ts`); those two are deleted by this change, which
 *  is the honest-stub convention doing its job — a seam lights up when
 *  its backing lands. Titles are sentence case, per the brand content
 *  rules the rest of the menu follows. */
/** D1 — the MENU items carry the same `when` their COMMANDS do.
 *
 *  Every `paged.object.*` command already declared
 *  `when: notInsideAnEditContext`, and the menu entries declared
 *  nothing — so inside a plugin edit context the menu rendered them
 *  ENABLED, the user clicked, `CommandRegistry.invoke` checked the
 *  predicate and returned undefined, and nothing happened with no
 *  feedback whatsoever. The INSERT items got this right from the start
 *  (`when: insertApplies` on every entry); these did not.
 *
 *  A false `when` greys WITHOUT a "soon" badge, which is the distinction
 *  MenuBar draws deliberately: `disabled` means the feature does not
 *  exist yet, a false `when` means it does not apply where you are
 *  standing. The second is exactly the fact a user inside a vector
 *  graphic needs told about Group and Send to back.
 */
/** Object ▸ Delete's label: "Delete 3 objects" over several, the row's
 *  own ("Delete") over one or none. */
export function deleteLabel(state: unknown): string | null {
  const count =
    (state as { selection?: { elementSelection?: readonly unknown[] } } | null)
      ?.selection?.elementSelection?.length ?? 0;
  return count > 1 ? t(M.deleteCount, { count }) : null;
}

export const OBJECT_MENU_ITEMS: RouteContribution[] = [
  placed(PAGED_OBJECT_BRING_TO_FRONT, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_BRING_FORWARD, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_SEND_BACKWARD, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_SEND_TO_BACK, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_GROUP, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_UNGROUP, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_SELECT_PARENT_GROUP, { when: notInsideAnEditContext }),
  // The four single-step nudges. The ×10 four are reachable by key and
  // palette only ("Nudge left ×10") — eight rows of arrows would bury
  // the rest of the menu.
  placed(PAGED_OBJECT_NUDGE_LEFT, { when: objectKeysApply }),
  placed(PAGED_OBJECT_NUDGE_RIGHT, { when: objectKeysApply }),
  placed(PAGED_OBJECT_NUDGE_UP, { when: objectKeysApply }),
  placed(PAGED_OBJECT_NUDGE_DOWN, { when: objectKeysApply }),
  // Over more than one object the row names the count, as the object
  // context menu's does (the brief's 08.04 and chapter 33).
  placed(PAGED_OBJECT_DELETE, {
    when: objectKeysApply,
    labelFor: deleteLabel,
  }),
  // Illustrator's Object ▸ Clipping Mask submenu (engine ADR 1010).
  placed(PAGED_OBJECT_MAKE_CLIPPING_MASK, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_RELEASE_CLIPPING_MASK, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_EDIT_CLIPPING_CONTENTS, { when: notInsideAnEditContext }),
  // F-41 — InDesign's lock and hide band.
  placed(PAGED_OBJECT_LOCK, { when: objectVerbApplies }),
  placed(PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD, { when: notInsideAnEditContext }),
  placed(PAGED_OBJECT_HIDE, { when: objectVerbApplies }),
  placed(PAGED_OBJECT_SHOW_ALL_ON_SPREAD, { when: notInsideAnEditContext }),
];
