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

// The check results (Direct Layout plan §3; the brief's 07.11, 09.71–09.74,
// 21.06–21.09): layout, PDF and file claims, each with its job, revision,
// run time and findings; "Changed since check" computed from the revision;
// a late reply dropped. The output job they check, and their words.

export {
  CHECK_KINDS,
  abandonCheckRun,
  activeCheckJob,
  attachCheckResults,
  beginCheckRun,
  checkFindingsOf,
  checkJob,
  failCheckRun,
  findingCounts,
  jobKey,
  narrowerThan,
  nextIssueIndex,
  readCheckView,
  recordCheckRun,
  sameJob,
  setActiveCheckJob,
  subscribeCheckResults,
  useCheckView,
  wireCheckJob,
  type CheckClient,
  type CheckFinding,
  type CheckJobSpec,
  type CheckKind,
  type CheckReply,
  type CheckResult,
  type CheckRun,
  type CheckView,
  type CheckViewStatus,
  type PageRange,
} from "./state/check-results";
export { runPdfCheck } from "./state/pdf-check";
export { pdfDocumentFacts } from "./chrome/export-pdf/facts";
export { formStandardLabel, PRINT_FORM } from "./chrome/export-pdf/options";
export { presetStandardLabel } from "./chrome/export-pdf/presets";
export {
  useColorProfileNames,
  useOutputColour,
} from "./chrome/export-pdf/use-output-colour";
export { customBleedPt } from "./lib/export-readiness";
export { isPdfX, type PdfStandard } from "./lib/print-output";
export {
  effectiveOutputJob,
  linkState,
  outputCheckJob,
  outputCheckOptions,
  outputJobName,
  readOutputJob,
  chooseOutputJob,
  outputJobChoices,
  setOutputJob,
  subscribeOutputJob,
  useOutputJob,
  type OutputJob,
} from "./state/output-job";
export { CHECK } from "./chrome/checks/messages";
export {
  agoWords,
  changedWords,
  clockWords,
  formatWords,
  itemKey,
  jobWords,
  kindWords,
  locatorWords,
  pagesWords,
} from "./chrome/checks/check-words";
export { useCheckClock } from "./chrome/checks/use-check-clock";
