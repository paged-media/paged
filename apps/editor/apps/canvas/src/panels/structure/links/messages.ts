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

import { defineMessages } from "@paged-media/strings";

/** The Links browser's words. */
export const LINKS = defineMessages("app.linksPanel", {
  loading: "Loading links…",
  empty:
    "No image links in this document. Pictures placed in it are listed here with their files.",
  placePicture: "Place image…",
  loadFailed: "The links could not be read.",
  views: "Links views",
  placements: "Placements",
  files: "Files",
  issues: "Issues",
  search: "Search file or page",
  noMatch: "No link matches “{query}”.",
  noIssues: "No link needs attention.",
  missing: "missing",
  notDrawn: "not drawn",
  lowRes: "lo-res",
  embedded: "embedded",
  embeddedPicture: "Embedded picture",
  stateLinked: "Linked",
  stateEmbedded: "Embedded",
  stateMissing: "File missing",
  stateUndecoded: "Cannot be drawn",
  page: "p. {folio}",
  pasteboard: "Pasteboard",
  placementCount: "{count, plural, one {# placement} other {# placements}}",
  effectivePpi: "Effective PPI",
  ppi: "{ppi} ppi",
  ppiUnknown: "Not measured",
  targetJob: "Print target {ppi} ppi · {job}",
  targetCheck: "Export check {ppi} ppi",
  colorspace: "Color space",
  issueMissing: "The file is missing.",
  issueUndecoded: "The file is there, but it cannot be drawn.",
  issueLowRes: "{ppi} ppi, below {target} ppi.",
  relinkAll:
    "{count, plural, =2 {Relink both placements} other {Relink all # placements}}",
  previewNote:
    "Preview the new crop on page {folio} before replacing the link.",
  previewNoteNoPage: "Preview the new crop before replacing the link.",
  locate: "Locate",
  relink: "Relink…",
  relinkProvided: "Relink…",
  updateProvided: "Update from file…",
  embedProvided: "Embed",
  reviewTitle: "Relink to {file}",
  reviewScope:
    "{count, plural, one {Only this placement changes.} other {These # placements change.}}",
  previewing: "Drawing the page with the new picture…",
  previewRefused: "This file cannot be placed: {reason}",
  noPreview: "No preview of this page could be drawn.",
  previewAlt: "Page {folio} with {file}",
  apply: "Replace link",
  cancel: "Cancel",
  relinkAction: "relink {file}",
  notFound: "The frame is no longer in the document.",
  notOneStep: "The placements could not be relinked as one step.",
});
