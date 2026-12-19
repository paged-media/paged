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

// All panels (the brief's 07.01): ONE picker, opened from Window ▸ All
// panels…, a group's "+" and the shelf's All panels. It finds a panel by
// its name, its aliases, its category or its owner, after the host
// profile has filtered what is offered (panel-picker-model.ts), and shows
// for each its owner (Core, or the module or plugin that contributes it)
// and where it is ("Right dock · Swatches group", or "Not open").
// Choosing an open panel shows and focuses its existing tab, never a
// second one; choosing a closed panel opens it, into the group the "+"
// was pressed on when there is one.
//
// The body that mounts it says where panels are and how one is opened
// (`locationOf`, `choose`): the picker holds no layout of its own. The
// request lives in the editor's scope (`openPanelPicker`), so a command
// can open it from anywhere.

import { defineMessages } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "../state/editor-scope";
import { Deferred } from "./ContainedError";
import { lazyPart, useWarm } from "./lazy-part";

export const PICKER = defineMessages("shell.panelPicker", {
  title: "All panels",
  titleForGroup: "Add a panel to the {group} group",
  query: "Find a panel",
  placeholder: "Name, alias, category or module",
  results: "Panels",
  core: "Core",
  notOpen: "Not open",
  count: "{count, plural, one {# panel} other {# panels}}",
  none: "No panel matches “{query}”.",
  hintOpen: "Enter shows its tab.",
  hintClosed: "Enter opens it.",
  hintAdd: "Enter adds it to the {group} group.",
});

/** A request to show the picker: for a group's "+" (`group`) or not. */
export interface PanelPickerRequest {
  readonly group: string | null;
  readonly n: number;
}

export const PANEL_PICKER = scoped<ValueStore<PanelPickerRequest | null>>(
  "panelPicker",
  () => createValueStore<PanelPickerRequest | null>(null),
);

/** Open the picker in `scope`, for `group` or for the whole workspace. */
export function openPanelPicker(
  scope: EditorScope,
  group: string | null = null,
): void {
  const store = scope.get(PANEL_PICKER);
  store.set({ group, n: (store.get()?.n ?? 0) + 1 });
}

export interface PanelPickerProps {
  /** Where `id` is open, in words ("Right dock · Swatches group"), or
   *  null when it is not. */
  locationOf(id: string): string | null;
  /** Choose `id`: an open panel's existing tab is shown and focused; a
   *  closed panel opens (into `group`, when the picker is for one). */
  choose(id: string, group: string | null): void;
  /** The name of the group the picker was opened for. */
  groupName(group: string): string;
}

const loadDialog = () => import("./PanelPickerDialog");
const PickerDialog = lazyPart(loadDialog);

export function PanelPicker(props: PanelPickerProps) {
  const store = useScoped(PANEL_PICKER);
  const request = useSyncExternalStore(store.subscribe, store.get, store.get);
  useWarm(loadDialog);
  if (request === null) return null;
  const close = () => store.set(null);
  return (
    <Deferred onFailed={close}>
      <PickerDialog
        key={request.n}
        group={request.group}
        onClose={close}
        {...props}
      />
    </Deferred>
  );
}
