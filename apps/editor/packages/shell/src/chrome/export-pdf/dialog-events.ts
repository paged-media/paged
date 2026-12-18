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

// The Export PDF dialog's editor events: the open/close bus the commands
// and toolbars drive. What an export found goes to the check-result store
// (`state/check-results.ts`), with its job and revision.

import {
  createEmitter,
  scoped,
  type EditorScope,
} from "../../state/editor-scope";

export type DialogAction = "open" | "close";
export const DIALOG = scoped("exportPdfDialog", () =>
  createEmitter<DialogAction>(),
);

/** Open/close `scope`'s export dialog (command handlers, toolbars). */
export function notifyExportPdfDialog(
  scope: EditorScope,
  action: DialogAction,
): void {
  scope.get(DIALOG).emit(action);
}

/** Hear `scope`'s export dialog open and close: a surface that says what
 *  the next export includes (the Bookmarks panel) reads the options again
 *  when it closes. */
export function onExportPdfDialog(
  scope: EditorScope,
  listener: (action: DialogAction) => void,
): () => void {
  return scope.get(DIALOG).subscribe(listener);
}

/** The feedback key of the export's result (one toast, updated). */
export const PDF_EXPORT_FEEDBACK_KEY = "paged.export.pdf";
