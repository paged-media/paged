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

import type { MenuItemContribution } from "@paged-media/shell";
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
import { notInsideAnEditContext, objectVerbApplies } from "./when";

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
export const OBJECT_MENU_ITEMS: MenuItemContribution[] = [
  {
    path: "Object/Bring to front",
    command: PAGED_OBJECT_BRING_TO_FRONT,
    order: 11,
    group: "arrange",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Bring forward",
    command: PAGED_OBJECT_BRING_FORWARD,
    order: 12,
    group: "arrange",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Send backward",
    command: PAGED_OBJECT_SEND_BACKWARD,
    order: 13,
    group: "arrange",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Send to back",
    command: PAGED_OBJECT_SEND_TO_BACK,
    order: 14,
    group: "arrange",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Group",
    command: PAGED_OBJECT_GROUP,
    order: 20,
    group: "group",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Ungroup",
    command: PAGED_OBJECT_UNGROUP,
    order: 21,
    group: "group",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Select parent group",
    command: PAGED_OBJECT_SELECT_PARENT_GROUP,
    order: 22,
    group: "group",
    when: notInsideAnEditContext,
  },
  // The four single-step nudges. The ×10 four are reachable by key and
  // palette only ("Nudge left ×10") — eight rows of arrows would bury
  // the rest of the menu.
  //
  // ORDERS 23–27, and not the round 30/40 that would have been the
  // obvious next band: the menu is sorted by `order` alone, and 30–33
  // are already taken on this menu (the plugin-insert fallbacks, the
  // `Effects…` seam, paged.draw's rows on the tens). Sharing a number
  // with them shuffled these rows between "Insert web frame…" and
  // "Insert spreadsheet…".
  {
    path: "Object/Nudge left",
    command: PAGED_OBJECT_NUDGE_LEFT,
    order: 23,
    group: "nudge",
    when: objectVerbApplies,
  },
  {
    path: "Object/Nudge right",
    command: PAGED_OBJECT_NUDGE_RIGHT,
    order: 24,
    group: "nudge",
    when: objectVerbApplies,
  },
  {
    path: "Object/Nudge up",
    command: PAGED_OBJECT_NUDGE_UP,
    order: 25,
    group: "nudge",
    when: objectVerbApplies,
  },
  {
    path: "Object/Nudge down",
    command: PAGED_OBJECT_NUDGE_DOWN,
    order: 26,
    group: "nudge",
    when: objectVerbApplies,
  },
  // In a group of its own: the one destructive row should not sit a
  // pixel away from its neighbours.
  {
    path: "Object/Delete",
    command: PAGED_OBJECT_DELETE,
    order: 27,
    group: "delete",
    when: objectVerbApplies,
  },
  // 28–29: the last free pair below the 30s (see the nudge note above).
  // Illustrator's Object ▸ Clipping Mask submenu (engine ADR 1010).
  {
    path: "Object/Clipping mask/Make",
    command: PAGED_OBJECT_MAKE_CLIPPING_MASK,
    order: 28,
    group: "clip",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Clipping mask/Release",
    command: PAGED_OBJECT_RELEASE_CLIPPING_MASK,
    order: 28.1,
    group: "clip",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Clipping mask/Edit contents",
    command: PAGED_OBJECT_EDIT_CLIPPING_CONTENTS,
    order: 28.2,
    group: "clip",
    when: notInsideAnEditContext,
  },
  // F-41 — InDesign's lock and hide band. Fractional orders: every whole
  // number from 11 to 33 is taken on this menu (see the nudge note).
  {
    path: "Object/Lock",
    command: PAGED_OBJECT_LOCK,
    order: 29.1,
    group: "lock",
    when: objectVerbApplies,
  },
  {
    path: "Object/Unlock all on spread",
    command: PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD,
    order: 29.2,
    group: "lock",
    when: notInsideAnEditContext,
  },
  {
    path: "Object/Hide",
    command: PAGED_OBJECT_HIDE,
    order: 29.3,
    group: "lock",
    when: objectVerbApplies,
  },
  {
    path: "Object/Show all on spread",
    command: PAGED_OBJECT_SHOW_ALL_ON_SPREAD,
    order: 29.4,
    group: "lock",
    when: notInsideAnEditContext,
  },
];
