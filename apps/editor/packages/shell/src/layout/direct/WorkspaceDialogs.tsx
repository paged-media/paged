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

// Named workspaces (the brief's 07.04): Save workspace as…, Rename
// workspace… and Reset workspace…, from the header's workspace selector
// and Window ▸ Workspace. A workspace keeps the panel groups, their order,
// the docks' widths and, as chosen, the tool rail's and the control bar's
// pins; never a selection, a draft or a proof setting. What a narrow
// window hides for now is not the user's: the arrangement is saved as the
// user arranged it (layout-model.ts, `saveNamedWorkspace`).
//
// A name already taken offers Replace, with what replacing changes in the
// old arrangement, or another name; Reset shows what it changes before it
// does it. Saving, renaming, deleting and resetting are workspace undo
// steps; choosing a workspace is not.

import { useSyncExternalStore } from "react";

import { Deferred } from "../../chrome/ContainedError";
import { lazyPart, useWarm } from "../../chrome/lazy-part";
import { useScoped } from "../../state/editor-scope";
import { useDirectLayout } from "./direct-layout-state";
import { isNamed } from "./layout-model";
import { WORKSPACE_DIALOG } from "./workspace-dialog-store";

const loadForms = () => import("./WorkspaceDialogForms");
const WorkspaceDialogForm = lazyPart(loadForms);

export function WorkspaceDialogs() {
  const store = useScoped(WORKSPACE_DIALOG);
  const request = useSyncExternalStore(store.subscribe, store.get, store.get);
  const layout = useDirectLayout();
  useWarm(loadForms);
  if (request === null) return null;
  const close = () => store.set(null);
  const named = isNamed(layout.layout.workspaces[layout.name]);
  // Only a named workspace has a name to change.
  if (request.kind === "rename" && !named) return null;
  return (
    <Deferred onFailed={close}>
      <WorkspaceDialogForm
        key={request.n}
        kind={request.kind}
        onClose={close}
      />
    </Deferred>
  );
}
