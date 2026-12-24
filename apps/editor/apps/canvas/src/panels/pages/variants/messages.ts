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

// The Layout variants panel's words (Direct Layout 18.10).

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.variantsPanel", {
  title: "Layout variants",
  place: "{name} · Library",
  // An unsaved publication.
  noLibrary:
    "This browser keeps no library here, and a variant is kept with its publication's versions in one.",
  unsaved:
    "A variant is another layout of this publication. It is kept with the publication's versions in the Library, so the publication goes there first.",
  saveAndCreate: "Save to Library and create variant…",
  destination: "Destination",
  library: "Browser library",
  libraryHint: "Available in this browser profile",
  publication: "Publication name",
  variant: "Variant name",
  placeholder: "Landscape",
  saveAndCreateGo: "Save and create",
  saving: "Saving…",
  cancel: "Cancel",
  // The layouts.
  view: "Layout variants view",
  layouts: "Layouts",
  compare: "Compare",
  main: "Main layout",
  version: "Version {n}",
  fromVersion: "From version {n}",
  fromOlder: "From a version main no longer has",
  notSaved: "Not saved yet",
  previewOf: "First page of {name}",
  noPreview: "No preview",
  reading: "Reading…",
  openNow: "Open now",
  none: "No variants yet. New variant makes one from the open layout.",
  open: "Open",
  compareMain: "Compare with main",
  promote: "Make main",
  promoteConfirm:
    "Make {name} the main layout? Main's versions stay in its history; what is open now is kept as a checkpoint first.",
  remove: "Remove",
  removeQuestion: "Remove the layout variant {name}?",
  removeDetails:
    "This cannot be undone. The main layout and the other variants stay as they are.",
  newVariant: "New variant",
  create: "Create variant",
  compareA: "First layout",
  compareB: "Second layout",
  compareNote: "Both layouts side by side, what differs boxed and listed.",
  // What main changed since.
  changes: "Changes since version {n}",
  changesOlder: "Changes since it was made",
  styleChange: "{name} style",
  pictureChange: "{name} picture",
  nothingShared:
    "Nothing to take over: no style and no picture changed on main's saved version that {name} does not have or changed itself.",
  onlyAfterReview: "Changes go to {name} only after review.",
  mainUnsaved:
    "The main layout has edits that are not saved yet. Save it to see them here.",
  reviewFailed: "The layouts could not be read: {reason}",
  review: "Review changes",
  // What the variant decided itself.
  keep: "Keep",
  localCrop: "Local crop",
  localPicture: "Local picture",
  localStyle: "{name} style",
  localFrames: "{count, plural, one {# frame} other {# frames}}",
  localText: "{count, plural, one {# text} other {# texts}}",
  localFramesHint: "Moved, resized, painted, added or removed",
  localTextHint: "Other words or formatting",
  localNew: "Made in this layout",
  // The review.
  reviewTitle: "Review for {name}",
  change: "{property}: {before} → {after}",
  stays: "Stays as it is in {name}",
  intoVersion: "{name} gets a new version. Its earlier versions stay.",
  intoOpen:
    "{name} is open: the changes go into the open document as one step, which Undo takes back.",
  back: "Back",
  apply: "Apply to {name}",
  applying: "Applying…",
});

/** The file's name of a link. */
export function pictureName(uri: string): string {
  const path = uri.replace(/[?#].*$/, "");
  const name = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(name) || uri;
  } catch {
    // A stray % in the name: as it is.
    return name || uri;
  }
}
