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

// The words of the check results (state/check-results.ts): what a check
// ran against, which revision it describes, when it ran, and how a result
// that no longer holds is said.

import { defineMessages } from "@paged-media/strings";

export const CHECK = defineMessages("shell.checks", {
  pagesAll: "All pages",
  pagesAllCount: "All {count} pages",
  pagesOne: "Page {page}",
  pagesRange: "Pages {from}–{to}",
  pagesChecked: "Pages checked · {pages}",
  lastRun: "Last run · {time} · Rev {revision}",
  revision: "Revision {revision}",
  job: "Job · {job}",
  noProfile: "No output intent",
  changedSince: "Changed since check",
  changedByEdit:
    "The layout changed in revision {revision}. Recheck before exporting.",
  changedByJob:
    "The job changed after this check ({job}). Recheck before exporting.",
  previousFindings: "Previous findings",
  failed: "The check failed: {reason}",
  failedShort: "Check failed",
  retry: "Retry",
  recheck: "Recheck",
  check: "Check",
  nextIssue: "Next issue",
  checking: "Checking…",
  notChecked: "Not checked",
  checkedLine: "Checked revision {revision} · {job} · {pages}",
  partial:
    "{pages} only: {count, plural, =0 {no findings} one {# finding} other {# findings}}. The other pages were not checked.",
  checkWholeJob: "Check every page of the job",
  findings:
    "{count, plural, =0 {No findings} one {# finding} other {# findings}}",
  clean: "No findings. The job's checks pass at this revision.",
  sourcePdf: "Source · PDF export",
  reportedBy: "Reported by · {sources}",
  layoutAndPdf: "Layout + PDF",
  pdf: "PDF",
  technicalDetails:
    "Technical details · {count, plural, one {# message} other {# messages}}",
  onPage: "{object}, p {page}",
  page: "p {page}",
  frameText: "Text frame",
  frameRect: "Rectangle",
  frameOval: "Ellipse",
  framePolygon: "Polygon",
  frameLine: "Line",
  frameGroup: "Group",
  frameObject: "Object",
  justNow: "just now",
  minutesAgo: "{count, plural, one {# minute ago} other {# minutes ago}}",
  hoursAgo: "{count, plural, one {# hour ago} other {# hours ago}}",
});
