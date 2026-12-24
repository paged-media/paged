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

import type { ArriveAs, FlowView } from "./import-flow";
import type { PageBox } from "./place";

export const M = defineMessages("publish.pdfVectors", {
  command: "PDF or AI as Vectors…",
  title: "Import PDF or AI as vectors",
  intro:
    "Choose a page of the file and how it lands on the page, in one undo step.",
  arriveAs: "Import as",
  as_artwork: "Editable artwork",
  as_file: "The file, unchanged",
  as_pixels: "Pixels",
  asNote_artwork:
    "Paths, groups, gradients, images and text you can edit. Colors are converted to RGB.",
  asNote_file:
    "A frame shows the page. The file keeps its paths, type, CMYK and spot colors, and is saved with the document.",
  asNote_pixels:
    "A picture of the page, on white. Paths and text can no longer be edited or searched.",
  resolution: "Resolution",
  ppiBlank: "Enter a resolution to place the page.",
  ppiRange: "The resolution is 36–1200 ppi.",
  tooLarge:
    "The picture would be too large. Choose a lower resolution or scale.",
  placePage: "Place page",
  choosePage: "Choose a page of a PDF or AI file",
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

export const AS_LABEL: Record<ArriveAs, string> = {
  artwork: M.as_artwork,
  file: M.as_file,
  pixels: M.as_pixels,
};
export const AS_NOTE: Record<ArriveAs, string> = {
  artwork: M.asNote_artwork,
  file: M.asNote_file,
  pixels: M.asNote_pixels,
};

/** Why Place waits, in words. */
export const BLOCKED: Record<NonNullable<FlowView["blocked"]>, string> = {
  blank: M.scaleBlank,
  range: M.scaleOutOfRange,
  noTarget: M.noTarget,
  blankPpi: M.ppiBlank,
  ppiRange: M.ppiRange,
  tooLarge: M.tooLarge,
};
