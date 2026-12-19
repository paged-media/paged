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

// The editor handle of an open document (editor ADR 1250): the one on
// screen's, as React draws it, or one made over a document behind it, for
// work that was begun there and goes on (a plugin's slow job).

import { engineDoorsOf } from "../engine-doors";
import { overlaySignalsOfDocument } from "../overlay-signals-context";
import type { PagedEditor } from "../paged-editor";
import { selectionOfDocument } from "../selection-context";
import { documentSessionsOf, type DocumentSession } from "./sessions";

/** `live` as it is for `session`'s document: its engine client with every
 *  door over it, its scope, its selection and what is drawn over it. The rest (the tools, the
 *  registries, the camera) is the editor's, as drawn. */
export function editorOfSession(
  live: PagedEditor,
  session: DocumentSession,
): PagedEditor {
  if (live.client === session.client) return live;
  return {
    ...live,
    ...engineDoorsOf(session.client),
    client: session.client,
    scope: session.scope,
    selection: selectionOfDocument(session.scope, live.selection),
    overlaySignals: overlaySignalsOfDocument(
      session.scope,
      live.overlaySignals,
    ),
    editContext: null,
    documentContext: null,
  };
}

/** The handle of the document on screen. React draws a switch a moment
 *  after it is made: until then `live` is still the one before. */
export function editorShown(live: PagedEditor): PagedEditor {
  const sessions = documentSessionsOf(live.scope);
  return sessions.attached()
    ? editorOfSession(live, sessions.snapshot().active)
    : live;
}
