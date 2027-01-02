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

// The saves of a document, one after the other (editor ADR 1266). Writing a
// large file takes a while, and the next document must not take the place of
// the one being written: New, Open and Close wait here, and two saves never
// write one file at a time, where the older could end last.

import { documentRecordOf } from "../document-context";
import { documentScoped, type EditorScope } from "../editor-scope";
import { kindDocumentOf } from "./document-kind";

const SAVES = documentScoped("runningSave", () => ({
  /** Settles, never rejecting, once the saves asked for so far are over. */
  last: Promise.resolve() as Promise<unknown>,
}));

/** Run `save` once the ones asked for before it are over. */
export function savingDocument<T>(
  scope: EditorScope,
  save: () => Promise<T>,
): Promise<T> {
  const state = scope.get(SAVES);
  const run = state.last.then(save);
  state.last = run.catch(() => {});
  return run;
}

/** Every save asked for so far is over, whatever came of it. */
export const savesEnded = (scope: EditorScope): Promise<unknown> =>
  scope.get(SAVES).last;

const keyOf = (scope: EditorScope) =>
  kindDocumentOf(scope)?.key ?? documentRecordOf(scope).handle()?.docId ?? null;

/** Whether the document in `scope`'s place now is still there when asked.
 *  One that was replaced meanwhile (a host's load asks nobody) takes neither
 *  the bytes nor the state of the one before. */
export function documentInPlace(scope: EditorScope): () => boolean {
  const key = keyOf(scope);
  return () => keyOf(scope) === key;
}
