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

// View ▸ Guides & grid preferences… (editor ADR 287) — Illustrator's
// Preferences ▸ Guides & Grid and ▸ Smart Guides in one dialog: the
// document grid's spacing, subdivisions, colour and stacking, the snap
// tolerance and the smart guides' options. Editor preferences
// (`view-preferences.ts`, localStorage): every change applies at once and
// is no undo step — the dialog changes no document.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  Deferred,
  lazyPart,
  useWarm,
} from "@paged-media/shell";

/** Whether the dialog is open, per editor. */
export const OPEN = scoped("viewPreferencesDialog", () =>
  createValueStore(false),
);

export function openViewPreferences(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

const loadViewPreferencesForm = () => import("./view-preferences-form");
const ViewPreferencesForm = lazyPart(loadViewPreferencesForm);

export function ViewPreferencesDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  useWarm(loadViewPreferencesForm);
  return open ? (
    <Deferred onFailed={() => store.set(false)}>
      <ViewPreferencesForm />
    </Deferred>
  ) : null;
}
