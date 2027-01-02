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

// Where an editor keeps its Direct Layout arrangement: `paged.layout.v2`
// in the editor's settings store (state/storage.ts, the per-editor
// StorageAdapter), scoped by the profile's storage scope like the
// cockpit's blobs (state/chrome-storage-scope.ts). The first read of an
// editor without one migrates the v1 blobs of the workspace before Direct
// Layout on a copy; they are never written or deleted, so an older version
// still finds its own arrangement. Writes are debounced;
// a write the storage refuses (quota, a private window, a host adapter
// that throws) reports once and keeps the arrangement for the session.

import { createDebouncer } from "@paged-media/panel-kit";

import {
  loadCockpitStore,
  loadDockStore,
  PANEL_RENAMES,
} from "../../cockpit/cockpit-persistence";
import { scopedChromeKey } from "../../state/chrome-storage-scope";
import { applicationOf } from "../../state/documents/document-kind";
import { scoped, type EditorScope } from "../../state/editor-scope";
import { editorStorage } from "../../state/storage";
import {
  dockCollapseId,
  renamePanels,
  resolveLayout,
  serializeLayout,
  type LayoutV2,
  type ModePanels,
} from "./layout-model";

const LAYOUT_KEY_BASE = "paged.layout.v2";
const LAYOUT_KEY = (scope: EditorScope) =>
  scopedChromeKey(scope, LAYOUT_KEY_BASE);

export interface LoadedLayout {
  readonly layout: LayoutV2;
  readonly source: "stored" | "migrated" | "default";
  /** The storage could not be read: the default stands in. */
  readonly failed: boolean;
}

/** Read the arrangement (v2, else the older blobs migrated, else the
 *  brief's default). `panelsOf` names each mode's own panels, for the
 *  workspaces the migration writes out. */
export function loadLayout(
  scope: EditorScope,
  panelsOf?: (mode: string) => ModePanels,
): LoadedLayout {
  const read = readStored(scope);
  const resolved = resolveLayout(
    read.raw,
    () => ({
      cockpit: loadCockpitStore(scope),
      docks: loadDockStore(scope),
    }),
    panelsOf,
  );
  // An application may start with the document alone.
  const alone = read.raw === null && applicationOf(scope)?.docks === "closed";
  const layout: LayoutV2 = alone
    ? {
        ...resolved.layout,
        collapsed: [dockCollapseId("left"), dockCollapseId("right")],
      }
    : resolved.layout;
  // A retired panel's saved tab opens its replacement (deprecated ids).
  return {
    ...resolved,
    layout: renamePanels(layout, scope.get(PANEL_RENAMES)),
    failed: read.failed,
  };
}

/** The stored text as JSON (null when absent or no JSON); `failed` when
 *  the storage refused the read. */
function readStored(scope: EditorScope): { raw: unknown; failed: boolean } {
  let text: string | null;
  try {
    text = editorStorage(scope).getItem(LAYOUT_KEY(scope));
  } catch {
    return { raw: null, failed: true };
  }
  return { raw: text === null ? null : parseJson(text), failed: false };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** One write 300 ms after the last change, per editor. */
const PENDING = scoped("directLayoutPersistence", () => ({
  write: createDebouncer(300),
}));

/** Store the arrangement (debounced). `onFailure` runs when the storage
 *  refuses the write. */
export function saveLayout(
  scope: EditorScope,
  layout: LayoutV2,
  onFailure: () => void,
): void {
  scope.get(PENDING).write.schedule(() => {
    if (!writeLayout(scope, layout)) onFailure();
  });
}

function writeLayout(scope: EditorScope, layout: LayoutV2): boolean {
  try {
    editorStorage(scope).setItem(LAYOUT_KEY(scope), serializeLayout(layout));
    return true;
  } catch {
    return false;
  }
}
