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

// The open document's revision, for the job tags of editor ADR 1252. Until
// the engine answers every mutation, undo and export with its own
// `{docId, revision}` (engine protocol 91, the Direct Layout plan's EN-1),
// the revision is the client's edit mark: how many replies that may have
// changed the document have arrived (`CanvasClient.editMark`). It only
// grows, so a result read at an older revision is told apart from a newer
// one. This function is the one place that reads it: when protocol 91 is
// in, it reads the engine's revision instead and nothing else changes.

import type { CanvasClient } from "@paged-media/client";

/** The revision of the document `client` holds now. */
export function documentRevision(
  client: Pick<CanvasClient, "editMark">,
): number {
  return client.editMark;
}
