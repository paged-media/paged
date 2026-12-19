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

// Layout ▸ Delete pages… (the Direct Layout brief's 08.06): the
// confirmation's open state, which the first load holds, and its host. The
// command (`paged.insert.deletePage`, ./pages.ts) pins the pages it acts on
// — the highlighted pages, else the page in view — with their numbers as it
// opens, so a pan or a scroll afterwards changes neither the question nor
// what Delete removes. The dialog is the Pages panel's own
// (`panels/pages/delete-pages-dialog.tsx`), loaded the first time it opens.
// An editor without the host (a headless one, a script's) is never asked:
// the command deletes at once there.

import { useLayoutEffect, useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  Deferred,
  type EditorScope,
  lazyPart,
  useEditorScope,
  useScoped,
} from "@paged-media/shell";

import type { PagesPin } from "../../panels/pages/delete-pages-dialog";

/** The pinned pages while the confirmation is open, and how many hosts
 *  this editor mounts (none: nothing would show it). */
const CONFIRM = documentScoped("deletePagesConfirm", () => ({
  pin: createValueStore<PagesPin | null>(null),
  hosts: 0,
}));

/** Ask `scope`'s host to confirm deleting `pin`'s pages; false when this
 *  editor mounts no host to ask with. */
export function confirmDeletePages(scope: EditorScope, pin: PagesPin): boolean {
  const confirm = scope.get(CONFIRM);
  if (confirm.hosts === 0) return false;
  confirm.pin.set(pin);
  return true;
}

/** Count a host while it is mounted; its unmount closes what it showed. */
function mountHost(scope: EditorScope): () => void {
  const confirm = scope.get(CONFIRM);
  confirm.hosts += 1;
  return () => {
    confirm.hosts -= 1;
    confirm.pin.set(null);
  };
}

const DeletePagesDialog = lazyPart(() =>
  import("../../panels/pages/delete-pages-dialog").then((m) => ({
    default: m.DeletePagesDialog,
  })),
);

/** The confirmation, while it is open. Render once per editor. */
export function DeletePagesConfirmation() {
  const scope = useEditorScope();
  useLayoutEffect(() => mountHost(scope), [scope]);
  const store = useScoped(CONFIRM).pin;
  const pin = useSyncExternalStore(store.subscribe, store.get, store.get);
  return pin ? (
    <Deferred onFailed={() => store.set(null)}>
      <DeletePagesDialog pin={pin} onClose={() => store.set(null)} />
    </Deferred>
  ) : null;
}
