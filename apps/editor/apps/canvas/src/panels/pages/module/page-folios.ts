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

// The folios the Pages module last read, by page id, kept in the editor's
// scope so a verb's words can name its page as the document labels it
// ("Insert page after F–2") where only the page's id is at hand: the
// Layout menu's row, a refusal. A page the module has not read yet is
// named by its position.

import {
  scopeOf,
  documentScoped,
  type EditorScope,
  type PagedEditor,
} from "@paged-media/shell";

const FOLIOS = documentScoped(
  "pagesModuleFolios",
  () => new Map<string, string>(),
);

/** Keep the folios of the page map just read (the module's layout effect). */
export function rememberFolios(
  scope: EditorScope,
  pages: readonly { readonly id: string; readonly folio: string }[],
): void {
  const folios = scope.get(FOLIOS);
  folios.clear();
  for (const p of pages) folios.set(p.id, p.folio);
}

/** How `pageId` is named in words: its folio, else its position. */
export function pageFolioOf(paged: PagedEditor, pageId: string): string {
  const folio = scopeOf(paged).get(FOLIOS).get(pageId);
  if (folio) return folio;
  const at = (paged.document.handle?.pageIds ?? []).map(String).indexOf(pageId);
  return at >= 0 ? String(at + 1) : pageId;
}
