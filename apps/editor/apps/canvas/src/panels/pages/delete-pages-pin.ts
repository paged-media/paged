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

// The pages a Delete pages confirmation is about, and its words. The
// confirmation itself (delete-pages-dialog.tsx) loads when it is asked for.

import { pageRange } from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

export const DELETE_PAGES = defineMessages("app.deletePages", {
  open: "Delete pages…",
  title:
    "{count, plural, one {Delete page {range}?} other {Delete pages {range}?}}",
  body: "{count, plural, one {The page and everything on it are removed.} other {The # pages and everything on them are removed.}} Undo restores them in one step.",
  delete: "Delete",
  cancel: "Cancel",
  changed: "The pages changed since this was opened. Nothing was deleted.",
  keepOne: "A document keeps at least one page.",
  refused: "Not deleted: {reason}",
  lead: "{count, plural, one {Removing this page} other {Removing these # pages}} would leave {left, plural, one {# page} other {# pages}}.",
  leadThread:
    "{count, plural, one {Removing this page} other {Removing these # pages}} would leave {left, plural, one {# page} other {# pages}} and interrupt a threaded story.",
  affected: "Affected content",
  textFrames: "Text frames · {count}",
  pictures:
    "{count, plural, one {Placed picture} other {Placed pictures}} · {names}",
  bookmarks:
    "{count, plural, one {Bookmark · # destination} other {Bookmarks · # destinations}}",
  hyperlinks:
    "{count, plural, one {Hyperlink · # destination} other {Hyperlinks · # destinations}}",
  continues: "Story continues · Page {page}",
  storyEnds: "Story ends on these pages",
  inspect:
    "Inspect the story before removing these pages. Linked source files will stay on disk.",
  sourcesStay: "Linked source files will stay on disk.",
  resumes: "The story resumes on page {page}: “{excerpt}”",
  nothingLeft: "No frame of the story stays: its text goes with these pages.",
  review: "Review story",
  back: "Back",
  remove: "{count, plural, one {Remove # page} other {Remove # pages}}",
});

/** The pages a confirmation is about, as they were when it opened. */
export interface PagesPin {
  ids: readonly string[];
  /** Their numbers then ("6–7"). */
  range: string;
}

export function pinPages(
  ids: readonly string[],
  order: readonly string[],
): PagesPin {
  return { ids: [...ids], range: pageRange(ids, order) };
}
