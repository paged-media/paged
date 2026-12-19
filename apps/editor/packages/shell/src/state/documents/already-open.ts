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

// A document that is open already (editor ADR 1250, decision 9): opening it
// again, from the library, File ▸ Open…, Open recent or a drop, shows its
// tab instead of loading it a second time. Two tabs that save to one file
// or one library document would each undo the other's saves. A second copy
// opens when it is asked for: the notice offers it.

import { t } from "@paged-media/strings";

import { currentLibraryDocument, currentLibraryRef } from "../library-document";
import {
  documentSourceOf,
  sourceOfFile,
  type IdentifiableFileHandle,
} from "../document-source";
import type { EditorScope } from "../editor-scope";
import { REPLACE } from "../messages";
import { getOpenFileHandle } from "../open-file-handle";
import { operationFeedbackOf } from "../operation-feedback";
import { documentSessionsOf, type DocumentSession } from "./sessions";

/** The open document that is the library's `id` (its layout `variant`, or
 *  the main one); null when it is not open, or the editor holds one. */
export function sessionOfLibraryDocument(
  scope: EditorScope,
  id: string,
  variant: string | null,
): DocumentSession | null {
  const sessions = documentSessionsOf(scope);
  if (!sessions.multiple()) return null;
  return (
    sessions
      .snapshot()
      .open.find(
        (s) =>
          currentLibraryDocument(s.scope)?.id === id &&
          (currentLibraryRef(s.scope) ?? null) === variant,
      ) ?? null
  );
}

/** The open document `file` was read for already: the same file on disk as
 *  one was opened from or saves to. Null without a handle to compare. */
export async function sessionOfFile(
  scope: EditorScope,
  file: File,
): Promise<DocumentSession | null> {
  const source = sourceOfFile(file);
  return source.kind === "fileHandle"
    ? sessionOfFileHandle(scope, source.handle)
    : null;
}

/** The open document that was opened from, or saves to, the file of
 *  `handle`. */
export async function sessionOfFileHandle(
  scope: EditorScope,
  file: IdentifiableFileHandle,
): Promise<DocumentSession | null> {
  const sessions = documentSessionsOf(scope);
  if (!sessions.multiple()) return null;
  for (const session of sessions.snapshot().open) {
    const opened = documentSourceOf(session.scope);
    const handles = [
      getOpenFileHandle(session.scope) as IdentifiableFileHandle | null,
      opened.kind === "fileHandle" ? opened.handle : null,
    ];
    for (const handle of handles)
      if (handle && (await sameFile(handle, file))) return session;
  }
  return null;
}

async function sameFile(
  a: IdentifiableFileHandle,
  b: IdentifiableFileHandle,
): Promise<boolean> {
  if (a === b) return true;
  // A handle that cannot be compared is another file: it opens.
  return (
    (await Promise.resolve(a.isSameEntry?.(b)).catch(() => false)) === true
  );
}

/** Show `session`, say that it was open, and offer the second copy. */
export async function showAlreadyOpen(
  scope: EditorScope,
  session: DocumentSession,
  name: string,
  openCopy: () => void,
): Promise<boolean> {
  const shown = await documentSessionsOf(scope).activate(session.key);
  if (shown)
    operationFeedbackOf(scope).report({
      action: t(REPLACE.opening, { name }),
      outcome: "success",
      title: t(REPLACE.alreadyOpen, { name }),
      document: "unchanged",
      channel: "toast",
      actions: [{ label: t(REPLACE.openCopy), run: openCopy }],
      source: "paged.documents",
      key: "paged.documents|already-open",
    });
  return shown;
}
