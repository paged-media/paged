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

// Direct Layout MN-3 — the lens the Document map shows. A store in the
// editor's scope: the panel's tabs set it, and "Document map: Headings" /
// "Objects" set it before they open the panel.

import { createValueStore, scoped, type EditorScope } from "@paged-media/shell";

import type { LensId } from "./page-lenses";

const LENS = scoped("documentMapLens", () => createValueStore<LensId>("pages"));

/** The lens chosen, whether or not the document offers it now. */
export function documentMapLens(scope: EditorScope): LensId {
  return scope.get(LENS).get();
}

export function setDocumentMapLens(scope: EditorScope, lens: LensId): void {
  scope.get(LENS).set(lens);
}

export function subscribeDocumentMapLens(
  scope: EditorScope,
  listener: () => void,
): () => void {
  return scope.get(LENS).subscribe(listener);
}
