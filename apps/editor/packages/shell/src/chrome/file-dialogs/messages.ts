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

// The words of the save's dialogs (Direct Layout 13.11, 13.12, 13.14).

import { defineMessages } from "@paged-media/strings";

export const WORKING_COPY = defineMessages("shell.workingCopy", {
  titleNew: "Save document",
  titleFirst: "Save a working copy",
  titleCopy: "Save a copy",
  bodyImported:
    "Choose where future saves should go. Your imported file is unchanged.",
  bodyFirst: "Choose where this document is saved.",
  bodyCopy:
    "Save a copy of this document. The file it saves to now stays as it is.",
  destination: "Destination",
  pagedFile: "New Paged document",
  pagedFileHint: "Keep editable work in a .paged file",
  library: "Browser library",
  libraryHint: "Available in this browser profile",
  fileName: "File name",
  source: "Source",
  updateOriginal: "Update the original…",
  reviewFirst: "Review first",
  futureSaves: "Use this copy for future saves",
  downloadOnly:
    "This browser can only download a copy. It goes to your downloads folder, and the editor cannot write to it again.",
  noLocation: "No location was chosen. Nothing was saved.",
  cancel: "Cancel",
  chooseLocation: "Choose location",
  saveToLibrary: "Save to library",
  downloadCopy: "Download copy",
});

export const FILE_CONFLICT = defineMessages("shell.fileConflict", {
  title: "Couldn't update file",
  titleChanged: "File changed on disk",
  permissionDenied: "The browser no longer has permission to update this file.",
  fileMissing: "The file was moved or deleted, so it could not be updated.",
  writeFailed: "The file could not be written.",
  changedOnDisk:
    "Something else changed this file since the editor last read or wrote it. It was not written over.",
  where: "Where your work is",
  library: "Browser library",
  libraryRevision: "Revision {revision} · Saved at {time}",
  libraryUndated: "Saved at {time}",
  notInLibrary: "Not kept in this browser",
  original: "Original file",
  originalRevision: "Revision {revision} · Last written at {time}",
  originalUnwritten: "Not written in this session",
  download: "Download requested",
  downloadFacts: "{name} · {time} · not a file the editor wrote",
  unwritten: "Unwritten file changes",
  unwrittenCount: "{count, plural, one {# edit} other {# edits}}",
  saveElsewhere: "Save elsewhere",
  copyName: "Copy name",
  note: "Retry asks for file access. Save a copy keeps the original intact.",
  noteChanged:
    "Replace file writes over the other changes. Save a copy keeps both.",
  details: "Details",
  close: "Close",
  saveCopy: "Save a copy",
  retry: "Retry access",
  overwrite: "Replace file",
  review: "Review…",
});

export const UNPREPARED = defineMessages("shell.unprepared", {
  title: "Some work is not in the document yet",
  bodySave:
    "It could not be added, so nothing has been saved. The work is still open here.",
  bodySwitch:
    "It could not be added. If you switch to the other document now, it is lost.",
  noReason: "It is taking longer than expected.",
  keep: "Keep editing",
  retry: "Try again",
  saveCopy: "Save a copy without it",
  switchAnyway: "Switch without it",
});

export const LIBRARY_MOVED = defineMessages("shell.libraryMoved", {
  title: "Document changed elsewhere",
  lead: "{name} has a newer version in this browser's library ({time}). It was saved after you opened the document here, in another tab for example. It was not written over, and nothing has been saved yet.",
  leadUndated:
    "{name} has a newer version in this browser's library. It was saved after you opened the document here, in another tab for example. It was not written over, and nothing has been saved yet.",
  note: "Keep both saves your work as a document of its own, {copy}. Save anyway makes your work the newest version; the other one stays in the history.",
  cancel: "Cancel",
  saveAnyway: "Save anyway",
  keepBoth: "Keep both",
});
