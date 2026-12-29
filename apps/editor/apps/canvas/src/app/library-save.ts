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

// A save into the local library that never puts one tab's work over
// another's without a word (editor ADR 1250, amendment 4). The library
// refuses the bytes when the document has a newer version than the one
// that was opened here; this asks what to do with them: keep both, save
// over it as a further version, or nothing.

import type { LibrarySave } from "@paged-media/repository";
import {
  commitSave,
  currentLibraryDocument,
  LIBRARY_MOVED_QUESTION,
  type EditorScope,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.librarySave", {
  moved:
    "this browser's library has a newer version of the document, saved after it was opened here",
});

/** `Annual` as the name of the copy beside it: `Annual-copy`. */
export const copyBaseName = (name: string): string =>
  `${name.replace(/\.paged$/i, "")}-copy`;

/**
 * Commit `bytes` to the open document's place in the library. Null without
 * a library; `canceled` when the person was asked and saves nothing. Throws
 * when the document moved and there is no dialog to ask with. `bytes` stay
 * the caller's.
 */
export async function commitToLibrary(
  scope: EditorScope,
  bytes: Uint8Array,
  name: string,
): Promise<LibrarySave | "canceled" | null> {
  let saved = await commitSave(scope, bytes.slice(), name);
  while (saved?.moved) {
    const known = currentLibraryDocument(scope)?.name ?? name;
    const copyName = copyBaseName(known);
    const answer = await LIBRARY_MOVED_QUESTION.ask(scope, {
      name: known,
      copyName,
      savedAt: saved.moved.savedAt,
    });
    if (answer === null) throw new Error(t(M.moved));
    if (answer === "cancel") return "canceled";
    saved = await commitSave(
      scope,
      bytes.slice(),
      answer === "separate" ? copyName : name,
      answer === "separate" ? { separate: true } : { onto: saved.head },
    );
  }
  return saved;
}
