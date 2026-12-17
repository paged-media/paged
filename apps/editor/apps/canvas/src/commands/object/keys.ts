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

// The object layer's key bindings.

import type { KeybindingContribution } from "@paged-media/shell";
import {
  PAGED_OBJECT_BRING_FORWARD,
  PAGED_OBJECT_BRING_TO_FRONT,
  PAGED_OBJECT_DELETE,
  PAGED_OBJECT_GROUP,
  PAGED_OBJECT_LOCK,
  PAGED_OBJECT_NUDGE_DOWN,
  PAGED_OBJECT_NUDGE_DOWN_LARGE,
  PAGED_OBJECT_NUDGE_LEFT,
  PAGED_OBJECT_NUDGE_LEFT_LARGE,
  PAGED_OBJECT_NUDGE_RIGHT,
  PAGED_OBJECT_NUDGE_RIGHT_LARGE,
  PAGED_OBJECT_NUDGE_UP,
  PAGED_OBJECT_NUDGE_UP_LARGE,
  PAGED_OBJECT_SEND_BACKWARD,
  PAGED_OBJECT_SEND_TO_BACK,
  PAGED_OBJECT_UNGROUP,
} from "./ids";
import { deleteKeyApplies, nudgeKeyApplies, objectVerbApplies } from "./when";

/** Both `cmd` (macOS) and `ctrl` (Linux/Windows) variants register, the
 *  convention `APP_KEYBINDINGS` already follows.
 *
 *  THE BRACKET PAIR NEEDS FOUR ENTRIES, not two. `eventMatches`
 *  compares `event.key`, and `event.key` for Shift+`]` on a US layout
 *  is `}` — so a lone `cmd+shift+]` would parse a combo no keystroke
 *  can produce. Registering the shifted glyph AS WELL covers both the
 *  layouts that transform it and those that don't. Each entry is a
 *  distinct key→command signature, so INV-REG-3 stays satisfied.
 *
 *  THE CLIPPING-MASK PAIR HAS NO KEYS, deliberately. Illustrator's are
 *  Cmd+7 and Cmd+Alt+7. The second cannot be matched here: Option
 *  rewrites `event.key` on macOS to a LAYOUT-dependent glyph ("¶" on a
 *  US layout, "|" on a German one), so unlike the bracket pair there is
 *  no second spelling to register. And Cmd/Ctrl+7 is the browser's
 *  switch-to-tab-7 chord. Half a pair on a contested chord is worse
 *  than none; both verbs are on the Object menu and in the palette. */
export const OBJECT_KEYBINDINGS: KeybindingContribution[] = [
  { key: "cmd+shift+]", command: PAGED_OBJECT_BRING_TO_FRONT },
  { key: "ctrl+shift+]", command: PAGED_OBJECT_BRING_TO_FRONT },
  { key: "cmd+shift+}", command: PAGED_OBJECT_BRING_TO_FRONT },
  { key: "ctrl+shift+}", command: PAGED_OBJECT_BRING_TO_FRONT },
  { key: "cmd+]", command: PAGED_OBJECT_BRING_FORWARD },
  { key: "ctrl+]", command: PAGED_OBJECT_BRING_FORWARD },
  { key: "cmd+[", command: PAGED_OBJECT_SEND_BACKWARD },
  { key: "ctrl+[", command: PAGED_OBJECT_SEND_BACKWARD },
  { key: "cmd+shift+[", command: PAGED_OBJECT_SEND_TO_BACK },
  { key: "ctrl+shift+[", command: PAGED_OBJECT_SEND_TO_BACK },
  { key: "cmd+shift+{", command: PAGED_OBJECT_SEND_TO_BACK },
  { key: "ctrl+shift+{", command: PAGED_OBJECT_SEND_TO_BACK },
  // F-41 — Lock is InDesign's Cmd+L. Unlock all (Cmd+Alt+L), Hide
  // (Cmd+3) and Show all (Cmd+Alt+3) stay menu-only: Option rewrites
  // `event.key` to a layout glyph, and Cmd+3 is the browser's tab switch
  // (the clipping-mask note above; editor ADR 251).
  { key: "cmd+l", command: PAGED_OBJECT_LOCK, when: objectVerbApplies },
  { key: "ctrl+l", command: PAGED_OBJECT_LOCK, when: objectVerbApplies },
  { key: "cmd+g", command: PAGED_OBJECT_GROUP },
  { key: "ctrl+g", command: PAGED_OBJECT_GROUP },
  { key: "cmd+shift+g", command: PAGED_OBJECT_UNGROUP },
  { key: "ctrl+shift+g", command: PAGED_OBJECT_UNGROUP },
  // Bare keys, so each carries a `when`: who owns the key is a fact
  // about where the user is (`deleteKeyApplies` / `nudgeKeyApplies`).
  // Which WIDGET has focus is the registry's question, not a
  // predicate's — a `when` sees state, not the event — and it answers
  // it for these keys in `targetOwnsKey`.
  { key: "backspace", command: PAGED_OBJECT_DELETE, when: deleteKeyApplies },
  { key: "delete", command: PAGED_OBJECT_DELETE, when: deleteKeyApplies },
  { key: "arrowleft", command: PAGED_OBJECT_NUDGE_LEFT, when: nudgeKeyApplies },
  {
    key: "arrowright",
    command: PAGED_OBJECT_NUDGE_RIGHT,
    when: nudgeKeyApplies,
  },
  { key: "arrowup", command: PAGED_OBJECT_NUDGE_UP, when: nudgeKeyApplies },
  { key: "arrowdown", command: PAGED_OBJECT_NUDGE_DOWN, when: nudgeKeyApplies },
  {
    key: "shift+arrowleft",
    command: PAGED_OBJECT_NUDGE_LEFT_LARGE,
    when: nudgeKeyApplies,
  },
  {
    key: "shift+arrowright",
    command: PAGED_OBJECT_NUDGE_RIGHT_LARGE,
    when: nudgeKeyApplies,
  },
  {
    key: "shift+arrowup",
    command: PAGED_OBJECT_NUDGE_UP_LARGE,
    when: nudgeKeyApplies,
  },
  {
    key: "shift+arrowdown",
    command: PAGED_OBJECT_NUDGE_DOWN_LARGE,
    when: nudgeKeyApplies,
  },
];
