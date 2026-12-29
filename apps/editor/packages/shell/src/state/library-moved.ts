/*
 * This file is part of paged (https://paged.media).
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

// Changed in another tab (editor ADR 1250, amendment 4): the library holds a
// newer version of the document than the one that was opened here, because
// the document is open in another browser tab and was saved there. A save
// would put this tab's work over it without a word, so the app's save asks
// first; the shell's `LibraryMovedDialog` renders. It is the library's
// counterpart of "File changed on disk" (Direct Layout 13.12).

import { defineQuestion, type PendingQuestion } from "./question";

export interface LibraryMovedRequest {
  /** The document, as its tab names it. */
  readonly name: string;
  /** What the separate document of Keep both is called. */
  readonly copyName: string;
  /** When the newer version was saved, when the library says. */
  readonly savedAt: number | null;
}

export type LibraryMovedAnswer =
  /** Keep both: this work becomes a library document of its own. */
  | "separate"
  /** Save anyway: this work is the newest version, the other one stays in
   *  the history. */
  | "over"
  /** Save nothing. */
  | "cancel";

export type PendingLibraryMoved = PendingQuestion<
  LibraryMovedRequest,
  LibraryMovedAnswer
>;

export const LIBRARY_MOVED_QUESTION = defineQuestion<
  LibraryMovedRequest,
  LibraryMovedAnswer
>("libraryMoved", "cancel");
