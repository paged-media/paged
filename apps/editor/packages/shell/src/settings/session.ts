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

// ONE SETTINGS SESSION PER EDITOR (Direct Layout ST, the brief's 12.01;
// editor ADR 287, amendment of 2026-12-17). Opening Settings takes a
// snapshot of every bound setting (bindings.ts). A change in the dialog
// applies at once, as a preview on the real editor: the menus, the header
// and the canvas follow. Done keeps the changes; Revert changes, Escape
// and a press outside the dialog put every setting back as the snapshot
// had it, a stored choice as the choice and an unstored one as unstored.
// None of it is an undo step: a setting never touches the document.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
} from "../state/editor-scope";
import {
  bindingEquals,
  boundSettingIds,
  isHeld,
  settingBinding,
} from "./bindings";
import { isSettingsPage, type SettingsPageId } from "./directory";
import { applyHostSettingsPolicy } from "./host-policy";

/** What the dialog shows. */
export interface SettingsView {
  open: boolean;
  page: SettingsPageId;
  /** A page, or the settings changed from their defaults. */
  mode: "page" | "changed";
  query: string;
  /** A search result was chosen: its page shows while the query stays,
   *  and Back to results returns to the list. */
  chosen: string | null;
  /** A control to reveal and focus once its page shows (a deep link):
   *  its `data-setting-control` id. */
  focus: string | null;
  /** Where the dialog was before a search began: a cleared search goes
   *  back there, at the same scroll offset. */
  beforeSearch: {
    page: SettingsPageId;
    mode: "page" | "changed";
    scrollTop: number;
  } | null;
  /** Bumped by each open, so a reopened dialog is a new mount. */
  session: number;
}

const CLOSED: SettingsView = {
  open: false,
  page: "appearance",
  mode: "page",
  query: "",
  chosen: null,
  focus: null,
  beforeSearch: null,
  session: 0,
};

const VIEW = scoped("settingsView", () => createValueStore(CLOSED));

interface Held {
  value: unknown;
  held: boolean;
}

const SNAPSHOT = scoped("settingsSnapshot", () => ({
  taken: null as Map<string, Held> | null,
}));

const copy = (value: unknown): unknown => {
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
};

function takeSnapshot(scope: EditorScope): Map<string, Held> {
  const taken = new Map<string, Held>();
  for (const id of boundSettingIds()) {
    const binding = settingBinding(id)!;
    taken.set(id, {
      value: copy(binding.get(scope)),
      held: isHeld(binding, scope),
    });
  }
  return taken;
}

/** Where to open: a page, a control on it, or the changed view. */
export interface SettingsTarget {
  page?: string;
  focus?: string;
  mode?: "page" | "changed";
}

/** Open Settings (or move an open one) and, on a first open, take the
 *  session's snapshot. */
export function openSettings(
  scope: EditorScope,
  target: SettingsTarget = {},
): void {
  const store = scope.get(VIEW);
  const now = store.get();
  const snapshot = scope.get(SNAPSHOT);
  if (!now.open || !snapshot.taken) snapshot.taken = takeSnapshot(scope);
  store.set({
    ...now,
    open: true,
    page: isSettingsPage(target.page) ? target.page : now.page,
    mode: target.mode ?? "page",
    focus: target.focus ?? null,
    query: "",
    chosen: null,
    beforeSearch: null,
    session: now.open ? now.session : now.session + 1,
  });
}

/** The ids whose value differs from the snapshot's. */
export function changedSinceOpen(scope: EditorScope): string[] {
  const taken = scope.get(SNAPSHOT).taken;
  if (!taken) return [];
  const out: string[] = [];
  for (const [id, was] of taken) {
    const binding = settingBinding(id);
    if (!binding) continue;
    if (
      !bindingEquals(binding, binding.get(scope), was.value) ||
      isHeld(binding, scope) !== was.held
    )
      out.push(id);
  }
  return out;
}

/** Put every setting back as the session's snapshot had it, then the
 *  host's values over them. Returns the ids put back. */
export function revertSettings(scope: EditorScope): string[] {
  const taken = scope.get(SNAPSHOT).taken;
  if (!taken) return [];
  const changed = changedSinceOpen(scope);
  for (const id of changed) {
    const binding = settingBinding(id)!;
    const was = taken.get(id)!;
    if (was.held) binding.set(scope, copy(was.value));
    else binding.reset(scope);
  }
  applyHostSettingsPolicy(scope);
  return changed;
}

/** Close Settings, keeping the changes (Done) or reverting them. */
export function closeSettings(
  scope: EditorScope,
  how: "keep" | "revert",
): void {
  if (how === "revert") revertSettings(scope);
  scope.get(SNAPSHOT).taken = null;
  const store = scope.get(VIEW);
  store.set({
    ...store.get(),
    open: false,
    focus: null,
    query: "",
    chosen: null,
  });
}

export function settingsView(scope: EditorScope): SettingsView {
  return scope.get(VIEW).get();
}

/** Change what the open dialog shows. */
export function updateSettingsView(
  scope: EditorScope,
  patch: Partial<Omit<SettingsView, "open" | "session">>,
): void {
  const store = scope.get(VIEW);
  store.set({ ...store.get(), ...patch });
}

/** This component's editor's settings view. */
export function useSettingsView(): SettingsView {
  const store = useScoped(VIEW);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
