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

// What removing pages would break (Direct Layout 13.16): the threads a
// deletion interrupts, the pictures and frames that go with the pages, and
// the navigation that points into them. The engine answers it
// (`pageDeleteConsequences`, protocol 92); an engine that does not offer
// the read leaves the confirmation as it was, without the consequences.

/** A threaded story the deletion cuts. */
export interface ThreadConsequence {
  storyId: string;
  /** Its frames on the pages removed, and those that stay. */
  framesRemoved: number;
  framesLeft: number;
  /** The first page, 1-based, the story continues on; null when no frame
   *  of it stays. */
  continuesOnPage: number | null;
  /** The surviving text where it resumes. */
  excerpt: string;
}

/** What `pageDeleteConsequences(pageIds)` answers. */
export interface PageDeleteConsequences {
  /** The pages the document keeps. */
  pagesLeft: number;
  /** Text frames on the pages removed. */
  textFrames: number;
  threads: ThreadConsequence[];
  pictures: { elementId: string; name: string }[];
  /** Bookmark destinations on the pages removed. */
  bookmarks: number;
  /** Hyperlink destinations on the pages removed. */
  hyperlinkDestinations: number;
}

export type PageDeleteConsequenceRead = (
  pageIds: readonly string[],
) => Promise<PageDeleteConsequences>;

/** The engine's read, when this client offers it. */
export function pageDeleteConsequenceRead(
  client: object,
): PageDeleteConsequenceRead | null {
  const read = (client as { pageDeleteConsequences?: unknown })
    .pageDeleteConsequences;
  return typeof read === "function"
    ? (pageIds) => (read as PageDeleteConsequenceRead).call(client, pageIds)
    : null;
}

/** Whether the deletion leaves anything to look at before it is made. */
export function hasConsequences(c: PageDeleteConsequences): boolean {
  return (
    c.threads.length > 0 ||
    c.textFrames > 0 ||
    c.pictures.length > 0 ||
    c.bookmarks > 0 ||
    c.hyperlinkDestinations > 0
  );
}
