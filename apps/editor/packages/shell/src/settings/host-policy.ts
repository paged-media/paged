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

// THE HOST'S SETTINGS POLICY (Direct Layout ST, the brief's 12.31 and the
// reset contract of ch34). An embedding host can provide a setting's
// value (the interface language, the workspace), lock it so the Settings
// directory shows it as the host's and offers no control, and say what it
// manages itself (saving the document, sharing it). The embedding API
// (`createEditor`, apps/canvas/src/embed) feeds it through
// `setHostSettingsPolicy`; nothing else in the editor writes it.
//
// A host value is applied through the setting's binding (bindings.ts), so
// every surface of the setting follows it; and it is applied again after
// any local reset, so a reset of personal preferences never changes what
// the host decided.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
} from "../state/editor-scope";
import { settingBinding } from "./bindings";

/** A setting the host provides. */
export interface HostProvidedSetting {
  /** The value it applies (absent: the editor's own value stays, but the
   *  row still says the host decides it). */
  value?: unknown;
  /** The directory shows the value and offers no control. Default true. */
  locked?: boolean;
}

/** What the host manages itself, named in the directory. */
export type HostManaged = "saving" | "sharing";

export interface HostSettingsPolicy {
  /** Settings by inventory id (`paged.locale`, `paged.units`, …). */
  provided?: Readonly<Record<string, HostProvidedSetting>>;
  managed?: readonly HostManaged[];
  /** The host offers live collaboration (people, invitations). Without
   *  one the editor shows no Share control (the brief's 12.32). */
  collaboration?: boolean;
}

const POLICY = scoped("hostSettingsPolicy", () =>
  createValueStore<HostSettingsPolicy>({}),
);

/** `scope`'s host policy (empty for an editor on its own page). */
export function hostSettingsPolicy(scope: EditorScope): HostSettingsPolicy {
  return scope.get(POLICY).get();
}

/** Set `scope`'s host policy and apply the values it provides. */
export function setHostSettingsPolicy(
  scope: EditorScope,
  policy: HostSettingsPolicy,
): void {
  scope.get(POLICY).set(policy);
  applyHostSettingsPolicy(scope);
}

/** Apply the host's provided values (again): after a reset, a revert,
 *  or a binding that loaded late. */
export function applyHostSettingsPolicy(scope: EditorScope): void {
  const provided = hostSettingsPolicy(scope).provided ?? {};
  for (const [id, setting] of Object.entries(provided)) {
    if (!("value" in setting)) continue;
    settingBinding(id)?.set(scope, setting.value);
  }
}

/** What the host says about setting `id`, if anything. */
export function hostProvided(
  scope: EditorScope,
  id: string,
): HostProvidedSetting | undefined {
  return hostSettingsPolicy(scope).provided?.[id];
}

/** Whether setting `id` is the host's to decide in `scope`. */
export function isHostLocked(scope: EditorScope, id: string): boolean {
  const p = hostProvided(scope, id);
  return p !== undefined && p.locked !== false;
}

/** This component's editor's host policy. */
export function useHostSettingsPolicy(): HostSettingsPolicy {
  const store = useScoped(POLICY);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
