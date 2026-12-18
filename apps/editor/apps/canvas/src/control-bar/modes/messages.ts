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

// The words of the workspaces' bars (Direct Layout 09.58, 09.59, 09.62).

import { defineMessages } from "@paged-media/strings";

export const MODE_BAR = defineMessages("app.modeBar", {
  // Content (09.58, 09.59)
  story: "Story",
  chooseStory: "Choose story…",
  chooseStoryTitle: "Open the list of stories and choose one to edit",
  editStory: "Edit {name}",
  editStoryTitle: "Place the insertion point at the start of {name}",
  thisStory: "this story",
  storyFit: "Story fit",
  withoutCaret: "Offered before a caret is placed",
  withCaret: "Offered with a caret or a text range",
  fits: "Fits",
  overset: "Overset",
  oversetOn: "Overset · page {page}",
  oversetTitle:
    "The story runs past its last frame, on page {page}, as last composed",
  browse: "Browse",
  storyCount: "{count, plural, one {# story} other {# stories}}",
  find: "Find",
  searchText: "Search text",
  searchTextTitle: "Find text in the document's stories",
  manage: "Manage",
  styles: "Styles",
  stylesTitle: "Open Paragraph styles",
  navigation: "Navigation",
  previousStory: "Previous story",
  nextStory: "Next story",
  view: "View",
  focus: "Focus",
  focusTitle: "Clear the screen around the page (the Focus workspace)",
  // Review (09.62)
  threads: "Threads",
  scope: "Scope",
  thisSpread: "This spread",
  wholeDocument: "Document",
  filter: "Filter",
  filterOpen: "Open",
  filterAll: "All",
  filterResolved: "Resolved",
  thread: "Thread",
  threadOf: "{n} of {count}",
  threadCount: "{count, plural, one {# thread} other {# threads}}",
  noThreads: "No threads",
  navigate: "Navigate",
  previousThread: "Previous thread",
  nextThread: "Next thread",
  threadActions: "Thread actions",
  locate: "Locate",
  showPin: "Show pin",
  showPinTitle: "Go to the page the thread's pin is on; the selection stays",
  noPin: "This thread is on text and has no pin; Reply opens it in Comments",
  chooseThread: "Choose a thread with the arrows first",
  discuss: "Discuss",
  reply: "Reply",
  replyTitle: "Open the thread in Comments to reply",
  status: "Status",
  resolve: "Resolve",
  reopen: "Reopen",
  return: "Return",
  layout: "Layout",
  returnLayoutTitle: "Back to the Design workspace",
});
