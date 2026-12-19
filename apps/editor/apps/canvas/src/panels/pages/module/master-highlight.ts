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

// The master the Masters view has chosen, kept in the editor's scope so
// the page map highlights the pages that use it (Direct Layout 18.13):
// selecting a master in the Masters tab marks its uses in the Pages tab's
// thumbnails and list.

import { useSyncExternalStore } from "react";

import {
  documentScoped,
  useEditorScope,
  type EditorScope,
} from "@paged-media/shell";

const HIGHLIGHT = documentScoped("pagesModuleMasterHighlight", () => ({
  id: null as string | null,
  listeners: new Set<() => void>(),
}));

export function setHighlightedMaster(
  scope: EditorScope,
  id: string | null,
): void {
  const state = scope.get(HIGHLIGHT);
  if (state.id === id) return;
  state.id = id;
  for (const l of [...state.listeners]) l();
}

/** The master whose uses the page map marks, null for none. */
export function useHighlightedMaster(): string | null {
  const scope = useEditorScope();
  return useSyncExternalStore(
    (l) => {
      const { listeners } = scope.get(HIGHLIGHT);
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => scope.get(HIGHLIGHT).id,
    () => null,
  );
}
