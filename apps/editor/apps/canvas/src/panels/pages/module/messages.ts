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

// The Pages module's words.

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.pagesModule", {
  /** What a page is called where the document declares nothing
   *  (page-words.ts fills {page}, {pages}, {Page} and {Pages}). */
  page: "page",
  pages: "pages",
  noDocument: "No document loaded.",
  loading: "Reading the pages…",
  loadFailed: "The pages could not be read.",
  views: "Page views",
  thumbnails: "Thumbnails",
  list: "List",
  spreads: "Spreads",
  artboards: "Artboards",
  variants: "Variants",
  allPages: "All {pages}",
  options: "Options for {pages}",
  position: "{range} of {count}",
  previousSpread: "Previous spread",
  nextSpread: "Next spread",
  addPages: "Add {pages}",
  pickFirst: "Pick the {pages} first",
  search: "Find folio, section or heading",
  searchResults: "Matches",
  noResults: "Nothing matches “{query}”.",
  resultPage: "{Page} {folio}",
  resultPhysical: "{Page} {folio} · physical {page} {position}",
  resultSection: "Section {name} · from {page} {folio}",
  resultHeading: "{text} · {page} {folio}",
  sectionName: "Section {order}",
  sectionHeading: "{order}  {name}",
  sectionRange: "{Pages} {range}",
  thumbnailSize: "Thumbnail size",
  groupFacing: "Group facing pages",
  pageTile: "{Page} {folio}",
  pageTilePhysical: "{Page} {folio} (physical {page} {position})",
  fitSpreadOf: "Fit spread {range}",
  masterBadge: "Master {master}",
  noMaster: "No master",
  insertOptions: "Insert options",
  insertSummary: "{count, plural, one {# {page}} other {# {pages}}} · {master}",
  insertCount: "{Pages} to insert",
  insertMaster: "Master",
  insertAfter: "Insert after {folio}",
  append: "Append",
  appendTitle: "Append at end",
  insertLine: "New {pages} go after {page} {folio}",
  // List
  selectPage: "Select {page} {folio}",
  goToPage: "Go to {page} {folio}",
  viewing: "Viewing",
  selected: "Selected",
  pageTitle: "{folio} · {title}",
  actionsOn: "Actions on {page} {folio}",
  insertAfterTarget: "Insert after · {Page} {folio}",
  insertAfterPage: "Insert a {page} after {page} {folio}",
  duplicatePage: "Duplicate {page} {folio}",
  moveEarlier: "Move {page} {folio} earlier",
  moveLater: "Move {page} {folio} later",
  deletePage: "Delete {page} {folio}…",
  goTo: "Go to {folio}",
  startSection: "Start section on {page} {folio}",
  editSection: "Edit section starting on {page} {folio}",
  refusedInsert: "Not inserted: {reason}",
  refusedDuplicate: "Not duplicated: {reason}",
  duplicateSpread: "Duplicate spread {range}",
  duplicateSpreadScope: "Duplicate spread · {count} pages",
  duplicateSpreadOne:
    "Duplicates the page and its frames. The copy becomes page {range}.",
  duplicateSpreadBoth:
    "Duplicates both pages and their frames. The new spread becomes pages {range}.",
  duplicateSpreadMany:
    "Duplicates all {count} pages and their frames. The new spread becomes pages {range}.",
  refusedMove: "Not moved: {reason}",
  firstAlready: "{Page} {folio} is already first.",
  lastAlready: "{Page} {folio} is already last.",
  // Spreads
  spreadTitle: "{range} · {name}",
  facingPages: "Facing pages",
  singlePage: "Single page",
  manyPages: "{count} {pages}",
  missingLinks: "{count, plural, one {# missing link} other {# missing links}}",
  otherArrangements: "Other arrangements",
  cover: "Cover",
  insertSpread: "Insert {range}",
  objectsCount: "{count, plural, one {# object} other {# objects}}",
  showCounts: "Show object counts",
  fitOnNavigation: "Fit spread on navigation",
  previousView: "Previous view",
  fitSpread: "Fit spread",
  bindingLtr: "Left to right",
  bindingRtl: "Right to left",
  spreadHeader: "Spread {range} · {binding}",
  // Sections (18.15)
  sectionFormTitle: "Section from page {folio}",
  sectionPrefix: "Prefix",
  numberFormat: "Number format",
  restartNumbering: "Restart numbering",
  startAt: "Start at",
  includePrefix: "Include prefix in folios",
  folioPreview: "Folio preview",
  previewPage: "Page",
  previewSection: "Section",
  previewFolio: "Folio",
  physicalFixed: "Physical page numbers stay fixed.",
  cancel: "Cancel",
  startSectionButton: "Start section",
  updateSection: "Update section",
  deleteSection: "Remove section",
  thisSection: "This section",
  sectionRefused: "The section was not started: {reason}",
  previewGated:
    "Roman numerals, letters and continued numbering show here once the section is started: the engine numbers them.",
});

export const MM = defineMessages("app.mastersModule", {
  masters: "Masters",
  newMaster: "New master…",
  noMasters: "No masters in this document.",
  loadFailed: "The masters could not be read.",
  usedOn: "Used on {used} of {total} pages",
  unused: "Not used",
  sizePt: "{w} × {h} pt",
  showUses: "Show the pages that use {master}",
  // Apply (18.13)
  applyTitle: "Apply {master}",
  currentUse: "Uses now",
  currentUseNone: "No page uses {master}.",
  proposed: "Proposed range",
  proposedHint: "Pages such as 1, 6–9 or F–1",
  fromSelection: "Use selected pages",
  rangeUnknown: "No page is named “{range}”.",
  exceptions: "Exceptions",
  exceptionSingle:
    "Page {folio} is a single-page spread; {master} is a two-page master. It keeps {current}.",
  exceptionSize:
    "Page {folio} is {w} × {h} pt; {master} is not. It keeps {current}.",
  exceptionAlready: "Page {folio} already uses {master}.",
  includeAnyway: "Apply to page {folio} anyway",
  overridePolicy: "Local overrides",
  keepOverrides: "Keep local overrides",
  dropOverrides: "Remove local overrides",
  dropOverridesGate:
    "Not available: the engine keeps a page's local copies when its master changes.",
  overridesKept:
    "{count, plural, one {# local override stays} other {# local overrides stay}} on {pages}.",
  applyTo: "{count, plural, one {Apply to # page} other {Apply to # pages}}",
  applyRefused: "The master was not applied: {reason}",
  none: "None",
  // Details (18.12)
  details: "Definition",
  name: "Name",
  basedOn: "Based on",
  size: "Size",
  assigned: "Assigned pages",
  assignedNone: "No pages",
  localOverrides: "Local overrides",
  localOverridesNone: "None",
  localOverridesCount: "{count} on {pages}",
  derived: "Derived masters",
  derivedNone: "None",
  replaceOrDelete: "Replace or delete",
  replaceWith: "Replace with",
  dependents:
    "{pages, plural, =0 {No page} one {# page} other {# pages}} and {derived, plural, =0 {no derived master} one {# derived master} other {# derived masters}} depend on {master}.",
  replacePreview:
    "{pages, plural, =0 {No page moves} one {# page moves} other {# pages move}} to {replacement}; {overrides, plural, =0 {no local override is affected} one {# local override stays as a page item} other {# local overrides stay as page items}}.",
  replaceAndDelete: "Replace and delete {master}",
  deleteMaster: "Delete {master}",
  deleteRefused: "{master} was not deleted: {reason}",
  renameRefused: "The name was not changed: {reason}",
});
