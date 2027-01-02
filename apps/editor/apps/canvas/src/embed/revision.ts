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

// The open document's revision, for the job tags of editor ADR 1253: the
// engine's own (protocol 91, engine ADR 1389), which every change reply
// carries with its document and which only moves forward, an undo
// included. Before the engine has named a document (no document, or a
// client that predates protocol 91, as some test doubles do) it is the
// client's edit mark, which also only grows. This function is the one
// place that reads it.

import type { CanvasClient } from "@paged-media/client";
import { moduleDocumentOf, type DocumentSession } from "@paged-media/shell";

/** The revision of the document `client` holds now. */
export function documentRevision(
  client: Pick<CanvasClient, "editMark"> &
    Partial<Pick<CanvasClient, "documentRevision">>,
): number {
  return client.documentRevision?.revision ?? client.editMark;
}

/** The revision of the document in `session`, whoever keeps it: a module's
 *  own document (editor ADR 1266) counts its changes itself. */
export const revisionIn = ({
  client,
  scope,
}: Pick<DocumentSession, "client" | "scope">): number =>
  moduleDocumentOf(scope)?.revision ?? documentRevision(client);
