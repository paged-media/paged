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

// The Focus workspace's regions in the Direct Layout body (the brief's
// 07.12; editor ADR 1208, amendment of 2026-12-17): which regions stay on
// screen while the editor is in Focus. Focus clears interface regions only;
// Preview (W), print simulation and the fit are separate settings that
// Focus never touches, so all four stay independent.
//
//   contextToolbar   the control bar's place (the context toolbar)
//   toolRail         the tools on the left
//   docks            both panel docks
//   shelf            the page and zoom controls (the bottom shelf)
//
// The header and the document row are always cleared; the control that
// leaves Focus, with its shortcut, stays visible. The defaults are the
// brief's (context toolbar and page controls on, tools and docks off).
// Stored per editor through its StorageAdapter as
// `paged.workspace.focusRegions` (scripts/settings-inventory.json), read
// field by field (ADR 247); a storage that refuses keeps the choice for the
// session.

import { useSyncExternalStore } from "react";

import { readStoredShape, parseStored } from "../../lib/stored-settings";
import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "../../state/editor-scope";
import { editorStorage } from "../../state/storage";

/** The storage key (settings-inventory.json). */
export const FOCUS_REGIONS_KEY = "paged.workspace.focusRegions";

export interface FocusRegions {
  readonly contextToolbar: boolean;
  readonly toolRail: boolean;
  readonly docks: boolean;
  readonly shelf: boolean;
}

/** The brief's choice (07.12): the bar and the page controls stay. */
export const DEFAULT_FOCUS_REGIONS: FocusRegions = {
  contextToolbar: true,
  toolRail: false,
  docks: false,
  shelf: true,
};

/** The regions a dialog offers, in its order. */
export const FOCUS_REGION_KEYS: readonly (keyof FocusRegions)[] = [
  "contextToolbar",
  "toolRail",
  "docks",
  "shelf",
];

/** What was stored, read field by field; anything else is the default. */
export function readFocusRegions(raw: string | null | undefined): FocusRegions {
  return readStoredShape(parseStored(raw), DEFAULT_FOCUS_REGIONS);
}

function stored(scope: EditorScope): FocusRegions {
  try {
    return readFocusRegions(editorStorage(scope).getItem(FOCUS_REGIONS_KEY));
  } catch {
    return DEFAULT_FOCUS_REGIONS;
  }
}

const REGIONS = scoped("focusRegions", (scope): ValueStore<FocusRegions> =>
  createValueStore(stored(scope)),
);

/** `scope`'s regions kept while focused. */
export function focusRegionsOf(scope: EditorScope): FocusRegions {
  return scope.get(REGIONS).get();
}

/** Keep `regions` (stored; a refusing storage keeps them for the session). */
export function setFocusRegions(
  scope: EditorScope,
  regions: FocusRegions,
): void {
  const next = readStoredShape(regions, DEFAULT_FOCUS_REGIONS);
  scope.get(REGIONS).set(next);
  try {
    editorStorage(scope).setItem(FOCUS_REGIONS_KEY, JSON.stringify(next));
  } catch {
    // Kept for this session.
  }
}

/** The regions, read during render. */
export function useFocusRegions(): FocusRegions {
  const store = useScoped(REGIONS);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
