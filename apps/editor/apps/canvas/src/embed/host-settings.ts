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

// What an embedded editor tells the Settings directory about its host (the
// brief's 12.31; editor ADR 1253): the shell's host policy
// (`setHostSettingsPolicy`, packages/shell/src/settings/host-policy.ts),
// filled from `createEditor`'s config. The host's `settings` are that
// policy as it is (the values it provides and locks, what it manages, its
// collaboration service); a host that saves the document manages saving.
// Its `storage` decides whether the window says that changes last for this
// session only: a browser store that refuses a write (a sandboxed frame,
// a full store) is replaced by memory, so the editor promises nothing it
// cannot keep. Its `permissions` close the routes the window offers, as
// they close every other door (permissions.ts).

import {
  memoryStorage,
  type HostSettingsPolicy,
  type StorageAdapter,
} from "@paged-media/shell";

/** The host's settings (`EditorConfig.settings`): the shell's policy. */
export type HostSettings = HostSettingsPolicy;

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

/** The store an editor keeps its settings in: `storage`, or memory when it
 *  refuses a write. */
export function settingsStorage(storage: StorageAdapter): StorageAdapter {
  return storageKeeps(storage) ? storage : memoryStorage();
}

/** The policy of one editor, from its config. */
export function hostPolicyOf(input: {
  readonly settings?: HostSettings;
  /** The host supplies `actions.save`. */
  readonly hostSaves: boolean;
}): HostSettingsPolicy {
  const settings = input.settings ?? {};
  const managed = new Set(settings.managed ?? []);
  if (input.hostSaves) managed.add("saving");
  return {
    ...(settings.provided ? { provided: settings.provided } : {}),
    ...(managed.size > 0 ? { managed: [...managed] } : {}),
    ...(settings.collaboration !== undefined
      ? { collaboration: settings.collaboration }
      : {}),
  };
}
