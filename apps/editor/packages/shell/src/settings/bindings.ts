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

// How the Settings directory reaches a setting's value in one editor
// (Direct Layout ST, the brief's 12.01 and 12.03): by the id the settings
// inventory gives it (apps/editor/scripts/settings-inventory.json), the
// module that owns the setting binds a getter, a setter, a reset and a
// change signal. A `liveSetting` binds itself (state/stored-setting.ts); a
// module with a store of its own (the view toggles, the guides and grid
// preferences) binds that store. The directory never reads storage: what
// it shows, previews, reverts and resets is the owner's value, so the
// owner's own surfaces (a menu tick, the header's toggle) follow at once.
//
// Bindings are definitions, made once at module scope; the values they
// reach live in each editor's scope.

import type { EditorScope } from "../state/editor-scope";

export interface SettingBinding<T = unknown> {
  /** The value `scope`'s editor has now. */
  get(scope: EditorScope): T;
  /** Set it (a preview the directory may revert). */
  set(scope: EditorScope, value: T): void;
  /** Whether a choice is held, as opposed to following the default. A
   *  binding without it counts a value equal to the default as unset. */
  isSet?(scope: EditorScope): boolean;
  /** Back to the default, forgetting the choice. */
  reset(scope: EditorScope): void;
  subscribe(scope: EditorScope, listener: () => void): () => void;
  /** The value a reset restores. */
  readonly defaults: T;
  /** Value equality (default: structural, through JSON). */
  equals?(a: T, b: T): boolean;
}

const BINDINGS = new Map<string, SettingBinding>();

/** Bind setting `id` (once, at module scope; a second binding of the same
 *  id replaces the first, as a module's hot reload does). */
export function bindSetting<T>(id: string, binding: SettingBinding<T>): void {
  BINDINGS.set(id, binding as SettingBinding);
}

/** The binding of setting `id`, when its owner is loaded. */
export function settingBinding(id: string): SettingBinding | undefined {
  return BINDINGS.get(id);
}

/** Every bound setting id. */
export function boundSettingIds(): string[] {
  return [...BINDINGS.keys()];
}

const sameJson = (a: unknown, b: unknown) =>
  Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);

/** Whether two values of `binding` are the same. */
export function bindingEquals(
  binding: SettingBinding,
  a: unknown,
  b: unknown,
): boolean {
  return (binding.equals ?? sameJson)(a, b);
}

/** Whether `scope`'s value of `binding` departs from its default. */
export function isChanged(
  binding: SettingBinding,
  scope: EditorScope,
): boolean {
  return !bindingEquals(binding, binding.get(scope), binding.defaults);
}

/** Whether `scope` holds a choice for `binding` (stored or not). */
export function isHeld(binding: SettingBinding, scope: EditorScope): boolean {
  return binding.isSet ? binding.isSet(scope) : isChanged(binding, scope);
}
