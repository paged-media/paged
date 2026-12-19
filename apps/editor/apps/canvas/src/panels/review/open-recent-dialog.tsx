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

// File ▸ Open recent… (UX audit F-06; editor ADR 1224; Direct Layout
// 13.02): the documents of the local library and the files opened lately,
// newest first, each opened by the path its kind takes (the library's, or
// File ▸ Open's with the file's handle kept for Save). The replace question
// asks first when the open document has unsaved edits (ADR 230). The
// command and the open state are here; the dialog's body
// (`open-recent-list.tsx`) loads the first time it opens.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  Deferred,
  type EditorScope,
  lazyPart,
  scoped,
  useScoped,
} from "@paged-media/shell";

const OPEN = scoped("openRecentDialog", () => createValueStore(false));

/** Whether `scope`'s Open recent dialog is showing. */
export function isOpenRecentDialogOpen(scope: EditorScope): boolean {
  return scope.get(OPEN).get();
}

/** Show `scope`'s Open recent dialog (the command's handler). */
export function openRecentDialog(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

const OpenRecentList = lazyPart(() =>
  import("./open-recent-list").then((m) => ({ default: m.OpenRecentList })),
);

export function OpenRecentDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  return open ? (
    <Deferred onFailed={() => store.set(false)}>
      <OpenRecentList onClose={() => store.set(false)} />
    </Deferred>
  ) : null;
}
