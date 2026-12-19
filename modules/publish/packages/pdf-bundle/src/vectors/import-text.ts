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

// The words of File ▸ Import artwork ▸ PDF or AI as vectors: the import
// panel's and the control bar's (Direct Layout 09.70), one catalogue.

import { defineMessages } from "@paged-media/strings";

import type { PageBox } from "./place";

export const M = defineMessages("publish.pdfVectors", {
  command: "PDF or AI as Vectors…",
  title: "Import PDF or AI as vectors",
  intro:
    "The page lands on the chosen page as editable paths, groups, gradients, images and text, in one undo step.",
  choose: "Choose a file…",
  reading: "Reading {name}…",
  sourcePage: "Source page",
  page: "Page",
  pageOf: "{page} of {count}",
  sourceSize: "Size",
  width: "Width",
  height: "Height",
  placement: "Placement",
  destination: "Destination page",
  destinationOption: "Page {name}",
  scale: "Scale",
  finalSize: "Final size",
  textHandling: "Text handling",
  textFrames: "Editable text frames",
  textOutlines: "Outlines",
  outlineNote:
    "Outlining turns letters into paths. You lose text editing and search.",
  ai: "Illustrator file: only its embedded PDF is read; Illustrator's own data is not.",
  scaleBlank: "Enter a scale to place the page.",
  scaleOutOfRange: "The scale is 1–10000 %.",
  noTarget: "This document has no page to place onto.",
  preview: "Preview",
  previewAlt: "Source page {page} at {scale} % on page {target}",
  previewFailed: "No preview of this page: {why}",
  previewNone: "No preview of this page.",
  previewReading: "Drawing the preview…",
  cancel: "Cancel",
  place: "Place vectors",
  placing: "Placing…",
  placed:
    "{count, plural, one {Placed: # thing could not be carried exactly} other {Placed: # things could not be carried exactly}}",
  placedClean: "Placed.",
  losses: "Conversion losses · {count}",
  notes:
    "{count, plural, one {Format notes · # note} other {Format notes · # notes}}",
  noPicker: "This host has no file picker.",
  pageBox: "Page box",
  box_crop: "Crop",
  box_trim: "Trim",
  box_bleed: "Bleed",
  box_art: "Art",
  box_media: "Media",
  checking: "Checking the page…",
  converted: "Converted paths",
  exceptions:
    "{count, plural, one {# thing cannot be carried exactly} other {# things cannot be carried exactly}}",
  exact: "Everything on the page converts as it is.",
  details: "Conversion details · {count}",
  // The control bar's (Direct Layout 09.70).
  conversion: "Conversion",
  outlineShort: "Text not searchable",
  placeTitle:
    "Place source page {page} on page {target} at {scale} %, in one undo step",
  cancelTitle: "Cancel the placement: the file and its choices go",
});

export const BOX_LABEL: Record<PageBox, string> = {
  crop: M.box_crop,
  trim: M.box_trim,
  bleed: M.box_bleed,
  art: M.box_art,
  media: M.box_media,
};
