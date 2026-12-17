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

// Settings an embedding host provides (the brief's 12.31; editor ADR
// 1252). The Settings directory shows each value the host fixed as
// "Provided by the host", never lets a local reset change it, and says
// once, near the scope, when nothing the user changes outlives this
// editor. This is the host's side: the config carries the values and the
// editor derives the policy the directory reads.
//
// The narrow type, `HostSettingsPolicy`, is defined here because the
// shell's host-policy interface (the Settings directory's, Direct Layout
// ST) is not in the tree yet; when it lands, the shell's type takes this
// one's place and the editor sets it through the shell's door instead.

import {
  createValueStore,
  scoped,
  type EditorScope,
  type StorageAdapter,
} from "@paged-media/shell";

/** A setting's value as a host gives it. */
export type SettingValue = string | number | boolean;

/** What the host provides (`EditorConfig.settings`). */
export interface HostSettings {
  /** Values the host fixes, by setting id (`units.geometry`,
   *  `grid.interval`, `interface.language`): shown as the host's, kept
   *  through a local reset. */
  readonly values?: Readonly<Record<string, SettingValue>>;
}

/** What the Settings directory reads of the host. */
export interface HostSettingsPolicy {
  /** The user's changes outlive this editor: false for memory, none, or
   *  a browser storage that refuses writes ("Changes apply for this
   *  session"). */
  readonly persistent: boolean;
  /** The host's values, by setting id. */
  readonly provided: Readonly<Record<string, SettingValue>>;
  /** Who saves the document: the host when it supplies `actions.save`
   *  ("Managed by the embedding application"). */
  readonly saving: "editor" | "host";
}

/** Whether a store keeps what is written to it: a blocked or full
 *  `localStorage` throws on the first write. */
export function storageKeeps(storage: StorageAdapter): boolean {
  const key = "paged.settings.probe";
  try {
    storage.setItem(key, "1");
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** The policy of one editor, from its config. */
export function hostSettingsPolicy(input: {
  /** The editor's settings store and what kind it is. */
  readonly storage: StorageAdapter;
  readonly storageKind: "memory" | "none" | "local" | "host";
  readonly settings?: HostSettings;
  readonly hostSaves: boolean;
}): HostSettingsPolicy {
  const values = input.settings?.values ?? {};
  const provided: Record<string, SettingValue> = {};
  for (const [id, value] of Object.entries(values))
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    )
      provided[id] = value;
  return {
    persistent:
      (input.storageKind === "local" || input.storageKind === "host") &&
      storageKeeps(input.storage),
    provided,
    saving: input.hostSaves ? "host" : "editor",
  };
}

const POLICY = scoped("embed.hostSettingsPolicy", () =>
  createValueStore<HostSettingsPolicy | null>(null),
);

/** Set by `createEditor` as it mounts; null for a mount without a host
 *  (the page entry). */
export function setHostSettingsPolicy(
  scope: EditorScope,
  policy: HostSettingsPolicy | null,
): void {
  scope.get(POLICY).set(policy);
}

export function hostSettingsPolicyOf(
  scope: EditorScope,
): HostSettingsPolicy | null {
  return scope.get(POLICY).get();
}

/** The policy's store, for `useSyncExternalStore`. */
export function hostSettingsPolicyStore(scope: EditorScope) {
  return scope.get(POLICY);
}
