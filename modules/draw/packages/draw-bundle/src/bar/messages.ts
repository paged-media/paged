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

// The words of the draw bar (Direct Layout 09.38–09.46), message keys
// read in the editor's locale when the bar renders.

import { defineMessages } from "@paged-media/strings";

export const BAR = defineMessages("draw.bar", {
  // Groups.
  anchorGroup: "Anchor",
  brushGroup: "Brush",
  widthGroup: "Width",
  regionGroup: "Regions",
  typePathGroup: "Type on a path",
  repeatGroup: "Repeat",
  symbolGroup: "Symbol",
  // 09.38 — anchor editing.
  anchor: "Anchor",
  anchorOf: "{n} of {count}",
  anchorNone: "Select a path",
  previousAnchor: "Previous anchor",
  nextAnchor: "Next anchor",
  x: "X",
  y: "Y",
  point: "Point",
  corner: "Corner",
  smooth: "Smooth",
  handles: "Handles",
  handlesNone: "None",
  handlesJoined: "Joined",
  handlesSplit: "Split",
  anchorEdit: "Edit",
  addAnchor: "Add",
  addAnchorTitle: "Add an anchor halfway along the segment after this one",
  deleteAnchor: "Delete",
  convertAnchor: "Convert",
  noSegmentAfter: "The last anchor of an open path starts no segment.",
  tooFewAnchors: "A contour keeps at least two anchors.",
  // 09.40 — vector brush.
  preset: "Preset",
  presetEdited: "{name} (edited)",
  savePreset: "Save preset",
  presetSavedAlready: "This nib is a saved preset already.",
  brushResult: "Result",
  brushLiveNote: "Stays adjustable",
  brushOutlineNote: "Becomes a filled outline",
  brushOutlineTitle:
    "The stroke is outlined when you let go: its width can no longer be adjusted.",
  ink: "Ink",
  inkDefault: "New object fill",
  presetInk: "Ink nib",
  presetMarker: "Marker",
  presetFine: "Fine liner",
  presetNamed: "Brush {n}",
  // 09.41 — variable width.
  widthResult: "Result",
  widthLiveNote: "Width points stay adjustable",
  widthOutlineNote: "Outlining ends live width editing",
  widthOutlineTitle:
    "The stroke becomes a filled shape: its width points can no longer be edited.",
  // 09.42 — region editing.
  action: "Action",
  fillFace: "Fill face",
  selectFace: "Select face",
  mergeRegions: "Merge regions",
  region: "Region",
  regionOf: "{n} of {count}",
  regionNone: "Select a Live Paint group",
  previousRegion: "Previous region",
  nextRegion: "Next region",
  paint: "Paint",
  apply: "Apply",
  applyFill: "Fill",
  selectRegion: "Select",
  noPaint: "No fill",
  regionUnpainted: "This region has no fill to select yet.",
  regionNoFocus: "Step to a region first.",
  // 09.43 — type on a path.
  story: "Story",
  storyNone: "No free story",
  storyNoneTitle:
    "Only a story that flows in no frame can run along a path: delete a text frame to free its story.",
  destination: "Destination",
  destinationNone: "Select a path",
  text: "Text",
  words: "{count, plural, one {# word} other {# words}}",
  position: "Position",
  above: "Above",
  center: "Center",
  below: "Below",
  attach: "Attach story",
  previewAttach: "Preview",
  cancelPreview: "Cancel",
  ineligible: "Pick a rectangle, line or polygon to run the story along.",
  carriesText: "This path carries a story already.",
  flip: "Reading direction",
  forward: "Along the path",
  reversed: "Reversed",
  // 09.44 — repeat editing.
  mode: "Mode",
  radial: "Radial",
  grid: "Grid",
  mirror: "Mirror",
  copies: "Copies",
  radius: "Radius",
  sweep: "Sweep",
  columns: "Columns",
  rows: "Rows",
  axis: "Axis",
  editSource: "Source",
  editSourceTitle: "Select the source: the one definition its copies follow",
  more: "More",
  moreRepeat: "Repeat options…",
  noRepeat: "Select a repeat",
  repeatOf: "{name} · {count, plural, one {# copy} other {# copies}}",
  // 09.46 — symbol brush.
  symbol: "Symbol",
  symbolNone: "No symbol",
  instances: "Instances",
  definition: "Definition",
  editDefinition: "Edit definition…",
  editDefinitionTitle:
    "Change the symbol itself, for every instance; the tools change only the instances they touch",
});
