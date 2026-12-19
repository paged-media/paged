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

// The words of the data layout's control bar (Direct Layout 09.65, 09.66);
// the German is in ../../locales/de.json, registered by ../messages.ts.

import { defineMessages } from "@paged-media/strings";

export const BAR = defineMessages("data.bar", {
  source: "Source",
  connect: "Connect data…",
  connectTitle:
    "Choose where the records come from; nothing is read or stored until you choose",
  chooser: "Connect data",
  fileOption: "File…",
  fileStorage:
    "CSV, Excel, JSON or Parquet from this computer: a copy is kept in this document.",
  remoteOption: "Web address…",
  remoteStorage:
    "Read from an address you allow; nothing is fetched until you allow its origin.",
  cancel: "Cancel",
  import: "Import",
  file: "File…",
  fileTitle: "Import a data file: a copy is kept in this document",
  existing: "Existing",
  datasets: "Datasets",
  datasetsTitle: "The data sources this document already has",
  destination: "Destination",
  thisDocument: "This document",
  destinationTitle:
    "Sources, field mappings and records are stored with this document",
  workflow: "Workflow",
  stepOf: "{n} of {total}",
  stepTitle: "Step {n} of {total}: {step}",
  help: "Help",
  fieldMapping: "Field mapping",
  fieldMappingTitle: "How a source's columns become fields on the page",
  connectSetup: "Connect data",
  query: "Query",
  queryTitle:
    "{count, plural, one {# record} other {# records}} of {total} in {source}",
  record: "Record",
  recordOf: "{n} of {total}",
  noRecords: "No records",
  browse: "Browse",
  previous: "Previous record",
  next: "Next record",
  view: "View",
  preview: "Preview",
  previewTitle:
    "The page with this record's values, drawn on a copy; the document is not changed",
  previewAlt: "Record {n} on this page",
  previewUnavailable: "This page cannot be drawn with the record.",
  issue: "Issue",
  overset: "{count} overset",
  oversetTitle: "Select the frame this record's text does not fit",
  noIssue: "No issues",
  unchecked: "Not checked",
  inspect: "Inspect",
  nextIssue: "Next issue",
  nextIssueTitle: "Go to the next record whose text does not fit",
  noMoreIssues: "No record leaves text overset.",
  return: "Return",
  template: "Template",
  templateTitle: "Leave the record preview; the document shows the template",
  steps: "Steps",
  stepNamed: "Step {n} of {total} · {step}",
  previousStep: "Previous step",
  nextStep: "Next step",
  recordKeyTitle: "Record {key} of revision {revision}",
  recordsChanged: "Records changed",
  recordsChangedTitle:
    "The records in use changed since they were chosen (revision {was} is now {now}): choose them again",
});
