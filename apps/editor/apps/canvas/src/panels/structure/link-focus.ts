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

// Direct Layout MN-3 — which link the Links panel has picked. A store in the
// editor's scope: the panel's own click sets it, and "Show in Links" on a
// picture sets it to the picture's frame before it opens the panel.

import {
  createValueStore,
  documentScoped,
  type EditorScope,
} from "@paged-media/shell";

const PICKED = documentScoped("linkFocus", () =>
  createValueStore<string | null>(null),
);

/** The picked link (its host frame's self id), or null. */
export function pickedLink(scope: EditorScope): string | null {
  return scope.get(PICKED).get();
}

/** Pick the link of the frame `hostSelfId` (or none). */
export function pickLink(scope: EditorScope, hostSelfId: string | null): void {
  scope.get(PICKED).set(hostSelfId);
}

export function subscribePickedLink(
  scope: EditorScope,
  listener: () => void,
): () => void {
  return scope.get(PICKED).subscribe(listener);
}
