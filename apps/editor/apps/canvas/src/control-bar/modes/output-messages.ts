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

// The words of the output workspaces' bars (Direct Layout 09.71 to 09.74).

import { defineMessages } from "@paged-media/strings";

export const OUTPUT_BAR = defineMessages("app.outputBar", {
  job: "Job",
  check: "Check",
  findings: "Findings",
  action: "Action",
  profile: "Profile",
  bleed: "Bleed",
  bleedTitle:
    "The bleed the job writes; it does not say the artwork reaches it (Output readiness inspects that)",
  noBleed: "none",
  workingProfile: "Working CMYK profile",
  noWorkingProfile: "No working CMYK profile",
  exportBlocked: "Export blocked",
  preflight: "Preflight",
  errors: "{count, plural, one {# error} other {# errors}}",
  warnings: "{count, plural, one {# warning} other {# warnings}}",
  noIssues: "No issues",
  changedSinceCheck: "Changed since check",
  lastResult: "Last result",
  lastResultBasis: "Last result: {line}",
  checkTitle: "Check the output job through the real PDF pipeline",
  openFirstFinding: "Open the first finding's object",
  lastPreflight: "Last preflight result",
  runCheck: "Check the job to see its findings",
  checking: "Checking…",
  checkNow: "Check",
  format: "Format",
  pdf: "PDF",
  pdfTitle: "Export the PDF job",
  pageImages: "Page images",
  pageImagesTitle: "Export pages as images",
  output: "Output",
  exportPdf: "Export PDF…",
  exportPdfTitle: "Export the PDF job: review it, then write the file",
  reviewIssue: "Review issue",
  reviewIssueTitle: "Open Preflight at the job's first finding",
  reviewFinding: "Open Preflight at the first finding: {finding} ({where})",
  checkFirst: "Check the job before reviewing its findings",
  imagePlan: "{count, plural, one {# file} other {# files}} · {w} × {h} px",
  imagePlanMixed:
    "{count, plural, one {# file} other {# files}} · {sizes} sizes, {w} × {h} px first",
  namesUnique: "Names unique",
  namesCollide: "{name} would be written twice",
  rangeNone: "The range names no page",
  exportImages: "Export {count, plural, one {# image} other {# images}}",
  exportImagesTitle:
    "Write the planned files; nothing is written while two would share a name",
});
