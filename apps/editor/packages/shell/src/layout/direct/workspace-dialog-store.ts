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

// Which named-workspace dialog the Direct body shows (the brief's 07.04):
// Save workspace as…, Rename workspace… or Reset workspace…, opened from
// the header's workspace selector or Window ▸ Workspace. In the editor's
// scope, so a command can open one.

import {
  createValueStore,
  scoped,
  type EditorScope,
  type ValueStore,
} from "../../state/editor-scope";

export type WorkspaceDialogKind = "save" | "rename" | "reset";

export interface WorkspaceDialogRequest {
  readonly kind: WorkspaceDialogKind;
  readonly n: number;
}

export const WORKSPACE_DIALOG = scoped<
  ValueStore<WorkspaceDialogRequest | null>
>("workspaceDialog", () =>
  createValueStore<WorkspaceDialogRequest | null>(null),
);

export function openWorkspaceDialog(
  scope: EditorScope,
  kind: WorkspaceDialogKind,
): void {
  const store = scope.get(WORKSPACE_DIALOG);
  store.set({ kind, n: (store.get()?.n ?? 0) + 1 });
}
