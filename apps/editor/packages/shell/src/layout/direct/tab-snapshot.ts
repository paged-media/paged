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

// What the docks show, kept while an edit context is open (Direct Layout
// C3, the brief's ch02 "Edit the contents of a frame"; editor ADR 1259).
// Entering a context opens its panels: where the user already has one (a
// pinned tab, a tab of a group), it is shown there and never opened twice;
// otherwise it joins as a TEMPORARY tab. Leaving puts the docks back: a tab
// opened since entry that is still temporary closes (the user did not pin
// it, so it was the context's), and each group shows the tab it showed.
// A tab the user pinned meanwhile stays where it is. A closed tab
// remembers its group (`closeTab`), so it opens there on the next visit.

import {
  activateTab,
  closeTab,
  locate,
  type WorkspaceLayout,
} from "./layout-model";

/** The docks at a moment: the open tabs and what each group shows. */
export interface TabSnapshot {
  /** Every open tab's panel id. */
  readonly open: readonly string[];
  /** Each group's shown tab, by group id. */
  readonly active: Readonly<Record<string, string | null>>;
}

/** What `ws`'s docks show now. */
export function tabSnapshotOf(ws: WorkspaceLayout): TabSnapshot {
  const open: string[] = [];
  const active: Record<string, string | null> = {};
  for (const dock of Object.values(ws.docks)) {
    for (const group of dock.groups) {
      active[group.id] = group.active;
      for (const tab of group.tabs) open.push(tab.id);
    }
  }
  return { open, active };
}

/** `ws` put back as `snapshot` showed it: tabs opened since that are still
 *  temporary and unpinned close; each group shows its tab again, where that
 *  tab is still in it. Unchanged when nothing differs. */
export function restoreTabSnapshot(
  ws: WorkspaceLayout,
  snapshot: TabSnapshot,
): WorkspaceLayout {
  const before = new Set(snapshot.open);
  let next = ws;
  for (const dock of Object.values(ws.docks)) {
    for (const group of dock.groups) {
      for (const tab of group.tabs) {
        if (before.has(tab.id) || tab.pinned || !tab.temporary) continue;
        next = closeTab(next, tab.id);
      }
    }
  }
  for (const [groupId, shown] of Object.entries(snapshot.active)) {
    if (shown === null) continue;
    const at = locate(next, shown);
    if (at && at.group.id === groupId) next = activateTab(next, shown);
  }
  return next;
}
