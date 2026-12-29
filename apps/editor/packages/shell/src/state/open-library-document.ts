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

// Open a document of the local library (ADR 180): the Library panel's
// Open and the empty canvas's recent documents (UX audit F-10) take this
// one path. It asks the replace question first (ADR 230) and loads the
// library's `.paged` bytes as that library document, so a save is its
// next version.

import type { DocumentEntry } from "@paged-media/repository";

import { loadDocumentFile } from "./document-loader";
import {
  sessionOfLibraryDocument,
  showAlreadyOpen,
} from "./documents/already-open";
import { confirmOpen, openDocumentIn } from "./documents/open-target";
import { getLibrary, setCurrentLibraryRef } from "./library-document";
import type { PagedEditor } from "./paged-editor";
import { confirmReplace } from "./replace-guard";

/** Resolves true once `entry` (at `target`, a ref or a version) is the
 *  open document; false when the user kept the open one or there is no
 *  library. */
export async function openLibraryDocument(
  editor: PagedEditor,
  entry: DocumentEntry,
  options: {
    /** The replace question's action ("Opening Annual"). */
    action: string;
    target?: string;
    /** The caller has kept the open document already (a checkpoint, editor
     *  ADR 1234): nothing is lost, so the replace question is not asked. */
    confirmed?: boolean;
    /** Open it once more though it is open in another tab. */
    again?: boolean;
    /** Open it behind the document on screen (the start's further
     *  documents). */
    background?: boolean;
    /** Load over the document on screen, even where others may open beside
     *  it: another version of the same document (a checkpoint, a layout
     *  variant). */
    replace?: boolean;
    /** The layout variant opened (its ref, editor ADR 1235): later saves
     *  commit there. Absent: the main layout. */
    variant?: string;
    /** Asked once the library has answered with the bytes, before the load
     *  begins: false leaves the editor as it is (an open nobody asked for,
     *  the start's reopening, gives way to one that began meanwhile). */
    stillWanted?: () => boolean;
    setStatus?: (s: string) => void;
    pushWarning?: (w: string) => void;
  },
): Promise<boolean> {
  const library = getLibrary(editor.scope);
  if (!library) return false;
  const variant = options.variant ?? null;
  const at = options.target ?? "main";
  // Another version of it (a checkpoint) is no document that is open.
  const open =
    options.replace || options.again || at !== (variant ?? "main")
      ? null
      : sessionOfLibraryDocument(editor.scope, entry.id, variant);
  if (open)
    return showAlreadyOpen(editor.scope, open, entry.name, () => {
      void openLibraryDocument(editor, entry, { ...options, again: true });
    });
  // One that opens beside the others asks nothing; one that takes the place
  // of the document on screen asks about it, also where several may be open.
  const confirm = options.replace ? confirmReplace : confirmOpen;
  if (
    !options.confirmed &&
    !(await confirm(editor.scope, editor.client, { action: options.action }))
  )
    return false;
  // Read before the bytes: a save another tab makes in between is one made
  // since, and is asked about.
  const heads = await library.refs(entry.id);
  const bytes = await library.exportPaged(entry.id, at);
  if (options.stillWanted && !options.stillWanted()) return false;
  const opened = await openDocumentIn(
    editor,
    (target) =>
      loadDocumentFile(
        target.client,
        new File([bytes.slice()], `${entry.name}.paged`),
        target.callbacks(
          {
            setStatus:
              options.setStatus ?? ((s) => console.info("[library]", s)),
            pushWarning:
              options.pushWarning ?? ((w) => console.warn("[library]", w)),
          },
          { libraryDocument: entry },
        ),
      ),
    { replace: options.replace, background: options.background },
  );
  if (opened.landed)
    setCurrentLibraryRef(
      opened.scope,
      variant,
      heads[variant ?? "main"] ?? null,
    );
  return true;
}
