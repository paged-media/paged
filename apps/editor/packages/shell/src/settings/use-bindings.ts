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

// Reading bound settings during render (ADR 229: through
// `useSyncExternalStore`, never on the binding itself).

import { useSyncExternalStore } from "react";

import { useEditorScope, type EditorScope } from "../state/editor-scope";
import { boundSettingIds, isChanged, settingBinding } from "./bindings";
import { DIRECTORY_ENTRIES } from "./directory";

const NONE = () => () => {};
const UNBOUND = () => undefined;

/** Setting `id`'s value in this component's editor (undefined: unbound). */
export function useBindingValue(id: string): unknown {
  const scope = useEditorScope();
  const binding = settingBinding(id);
  return useSyncExternalStore(
    binding ? (l) => binding.subscribe(scope, l) : NONE,
    binding ? () => binding.get(scope) : UNBOUND,
    binding ? () => binding.get(scope) : UNBOUND,
  );
}

/** Setting `id`'s value and a setter (a preview the session may revert). */
export function useSetting<T>(id: string): [T, (value: T) => void] {
  const scope = useEditorScope();
  const value = useBindingValue(id) as T;
  return [value, (next: T) => settingBinding(id)?.set(scope, next)];
}

/** Listen to every bound setting of `scope`. */
function subscribeAll(scope: EditorScope, listener: () => void): () => void {
  const offs = boundSettingIds().map((id) =>
    settingBinding(id)!.subscribe(scope, listener),
  );
  return () => {
    for (const off of offs) off();
  };
}

/** What the editor remembers from use. It is shown and can be cleared on
 *  its page, but nobody chose it, so it is no change to a setting. */
const REMEMBERED: ReadonlySet<string> = new Set([
  "paged.workflowMode",
  "paged.toolRail.lastUsed",
  "paged.palette.recents.v1",
  "paged.inspector.disclosure.v1",
  "paged.demoGuide.v1",
  "paged.exportPdf.options.v1",
  "paged.export.image.v1",
  "paged.newDocument.v1",
  "paged.session.lastDocument.v1",
  "paged.modifierHints.uses",
]);

/** The directory's settings changed from their defaults in `scope`, as
 *  their ids. */
export function changedFromDefaults(scope: EditorScope): string[] {
  return DIRECTORY_ENTRIES.filter((e) => {
    if (!e.section || REMEMBERED.has(e.id)) return false;
    const binding = settingBinding(e.id);
    return binding !== undefined && isChanged(binding, scope);
  }).map((e) => e.id);
}

/** `changedFromDefaults` of this component's editor, kept live. */
export function useChangedFromDefaults(): string[] {
  const scope = useEditorScope();
  const joined = useSyncExternalStore(
    (l) => subscribeAll(scope, l),
    () => changedFromDefaults(scope).join("\n"),
    () => "",
  );
  return joined ? joined.split("\n") : [];
}
