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

// THE RESET CONTRACT (Direct Layout ST, the brief's ch34). A reset first
// shows what it covers: its scope, each setting and storage key it
// restores, and the user data it leaves alone. It restores only settings
// of its reset group that a binding reaches and that are not the host's;
// it never deletes protected data (recorded actions, export presets,
// recovery drafts, the library, licences: the inventory's `protected`),
// never trims a document's history, never touches the document; and the
// host's policy applies again after it (host-policy.ts).

import type { EditorScope } from "../state/editor-scope";
import { isChanged, settingBinding } from "./bindings";
import {
  DIRECTORY_ENTRIES,
  type DirectoryEntry,
  type SettingScope,
} from "./directory";
import { applyHostSettingsPolicy, isHostLocked } from "./host-policy";

/** A setting a reset restores. */
export interface ResetRow {
  entry: DirectoryEntry;
  /** Its value now, and the value the reset gives it. */
  value: unknown;
  defaults: unknown;
}

export interface ResetPlan {
  /** The reset group, or "all" for every group. */
  group: string;
  /** Whose settings it restores (the scopes of its rows). */
  scopes: SettingScope[];
  rows: ResetRow[];
  /** The storage keys it clears. */
  keys: string[];
  /** User data it never deletes. */
  protectedEntries: DirectoryEntry[];
  /** Settings the host provides: they keep the host's value. */
  hostEntries: DirectoryEntry[];
}

/**
 * What resetting `group` would do in `scope`: the settings of that group
 * changed from their defaults (`only`: just these ids), and what it keeps.
 */
export function planReset(
  scope: EditorScope,
  group: string,
  only?: readonly string[],
): ResetPlan {
  const inGroup = (e: DirectoryEntry) =>
    group === "all" ? e.resetGroup !== null : e.resetGroup === group;
  const rows: ResetRow[] = [];
  const hostEntries: DirectoryEntry[] = [];
  for (const entry of DIRECTORY_ENTRIES) {
    if (entry.protected || !inGroup(entry)) continue;
    if (only && !only.includes(entry.id)) continue;
    const binding = settingBinding(entry.id);
    if (!binding) continue;
    if (isHostLocked(scope, entry.id)) {
      hostEntries.push(entry);
      continue;
    }
    if (!isChanged(binding, scope)) continue;
    rows.push({ entry, value: binding.get(scope), defaults: binding.defaults });
  }
  const protectedEntries = DIRECTORY_ENTRIES.filter((e) => e.protected);
  return {
    group,
    scopes: [...new Set(rows.map((r) => r.entry.scope))],
    rows,
    keys: rows.flatMap((r) => (r.entry.key ? [r.entry.key] : [])),
    protectedEntries,
    hostEntries,
  };
}

/** Carry out a reset the user saw: each row back to its default, then the
 *  host's values again. */
export function applyReset(scope: EditorScope, plan: ResetPlan): void {
  for (const row of plan.rows) settingBinding(row.entry.id)?.reset(scope);
  applyHostSettingsPolicy(scope);
}
