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

// The configuration inventory's contract (Direct Layout ST, the brief's
// ch34), asserted entry by entry: where a value is kept (through the
// editor's StorageAdapter, never the page's storage behind its back), whose
// it is (the scope), which reset restores it and what no reset touches.
// The DL-C-<key> tests in the shell and the app share these checks.

import { expect } from "bun:test";

import {
  createEditorScope,
  type EditorScope,
} from "../../src/state/editor-scope";
import { setEditorStorage, type StorageAdapter } from "../../src/state/storage";
import { isChanged, settingBinding } from "../../src/settings/bindings";
import {
  directoryEntry,
  DIRECTORY_ENTRIES,
  type SettingScope,
} from "../../src/settings/directory";
import { applyReset, planReset } from "../../src/settings/reset";

/** A store that remembers every key written to it. */
export interface RecordingStorage extends StorageAdapter {
  readonly data: Map<string, string>;
  /** Every key a `setItem` or `removeItem` named, in order. */
  readonly touched: string[];
}

export function recordingStorage(
  initial: Record<string, string> = {},
  persistent = true,
): RecordingStorage {
  const data = new Map(Object.entries(initial));
  const touched: string[] = [];
  return {
    persistent,
    data,
    touched,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      touched.push(key);
      data.set(key, value);
    },
    removeItem: (key) => {
      touched.push(key);
      data.delete(key);
    },
    keys: () => [...data.keys()],
  };
}

/** An editor that keeps its settings in `storage`. */
export function editorOn(storage: StorageAdapter): EditorScope {
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  return scope;
}

/** What chapter 34 says of an entry, as the directory lists it. */
export interface EntryContract {
  storage: string;
  scope: SettingScope;
  section: string | null;
  resetGroup: string | null;
  protected: boolean;
  key?: string;
}

/** The directory lists `id` with exactly this contract. */
export function expectEntry(id: string, contract: EntryContract): void {
  const entry = directoryEntry(id);
  expect(entry).toBeDefined();
  const { storage, scope, section, resetGroup } = entry!;
  expect({
    id,
    storage,
    scope,
    section,
    resetGroup,
    protected: entry!.protected,
    ...(contract.key !== undefined ? { key: entry!.key } : {}),
  }).toEqual({ id, ...contract });
}

/** Every reset group the directory names. */
export const RESET_GROUPS: readonly string[] = [
  ...new Set(
    DIRECTORY_ENTRIES.flatMap((e) => (e.resetGroup ? [e.resetGroup] : [])),
  ),
];

/**
 * `id`, changed in `scope`, is restored by its own reset group (and by
 * Restore all), by no other group, and the plan names its storage key
 * when it has one. Leaves `id` at its default.
 */
export function expectResetRestores(
  scope: EditorScope,
  id: string,
  group: string,
): void {
  const binding = settingBinding(id)!;
  expect(isChanged(binding, scope)).toBe(true);
  for (const other of RESET_GROUPS.filter((g) => g !== group))
    expect({
      other,
      listed: planReset(scope, other).rows.some((r) => r.entry.id === id),
    }).toEqual({ other, listed: false });
  expect(planReset(scope, "all").rows.some((r) => r.entry.id === id)).toBe(
    true,
  );
  const plan = planReset(scope, group, [id]);
  expect(plan.rows.map((r) => r.entry.id)).toEqual([id]);
  const key = directoryEntry(id)!.key;
  if (key && directoryEntry(id)!.storage !== "url")
    expect(plan.keys).toContain(key);
  applyReset(scope, plan);
  expect(isChanged(binding, scope)).toBe(false);
}

/** No reset lists `id`, whatever its value (user data, the host's,
 *  state that is the user's working context). */
export function expectNoResetListed(scope: EditorScope, id: string): void {
  for (const group of [...RESET_GROUPS, "all"])
    expect({
      group,
      listed: planReset(scope, group).rows.some((r) => r.entry.id === id),
    }).toEqual({ group, listed: false });
}
