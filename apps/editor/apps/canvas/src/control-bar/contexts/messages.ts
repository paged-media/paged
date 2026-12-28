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

// The words of the control bar's object and selection contexts (CB-2a,
// editor ADR 1254): what `./*.tsx` contribute for a shape, a turned item,
// several items, a group, an item inside a group, a locked one, a picture
// and its placement, a table's cells, a loaded picture, the new objects'
// defaults and Free Transform.

import { defineMessages } from "@paged-media/strings";

export const OB = defineMessages("app.objectBar", {
  // 09.06 — a shape.
  fill: "Fill",
  fillTitle: "Fill color",
  none: "None",
  mixed: "Mixed",
  gradient: "Gradient",
  chooseSwatch: "Choose a swatch",
  // 09.07 — a turned item.
  size: "Size",
  localSize: "Local size",
  localSizeTitle: "Width and height in the object's own axes",
  pageBounds: "Page bounds",
  pageBoundsTitle: "Width and height of the box it covers on the page",
  resize: "Resize",
  transformMore: "Transform…",
  transformTitle:
    "Open Transform with this object, about the same reference point",
  // 09.08 — several items.
  alignTo: "Align to",
  toSelection: "Selection",
  toKeyObject: "Key object",
  toMargins: "Margins",
  toPage: "Page",
  toSpread: "Spread",
  key: "Key",
  keyPaused: "Choose a key object: the one you chose is no longer selected",
  horizontal: "Horizontal",
  vertical: "Vertical",
  alignLeft: "Align left edges",
  alignCenterH: "Align horizontal centers",
  alignRight: "Align right edges",
  alignTop: "Align top edges",
  alignCenterV: "Align vertical centers",
  alignBottom: "Align bottom edges",
  spacing: "Spacing",
  spacingAuto: "Auto",
  spacingTitle: "The gap Distribute keeps; empty measures it from the objects",
  distribute: "Distribute",
  distributeH: "Distribute horizontal spacing",
  distributeV: "Distribute vertical spacing",
  structure: "Structure",
  // 09.09 — one group.
  groupName: "Group",
  members: "Members",
  membersCount: "{count, plural, one {# object} other {# objects}}",
  bounds: "Bounds",
  boundsTitle: "The box the group covers on the page",
  editing: "Editing",
  enterGroup: "Enter group",
  enterGroupTitle:
    "Edit the objects inside the group (double-click); the document does not change",
  ungroupTitle: "Ungroup: the objects stop being a group (⇧⌘G)",
  // 09.10 — inside an entered group.
  nesting: "Nesting",
  parent: "Parent",
  upTo: "Up to {name}",
  target: "Target",
  earlier: "Earlier groups",
  coordinates: "Coordinates",
  onPage: "Page",
  onPageTitle: "X and Y are measured on the page, not inside {group}",
  exit: "Exit",
  exitToLayout: "Layout",
  exitTitle:
    "Leave the groups: the outermost one is selected, nothing is ungrouped",
  // 09.12 — a locked object.
  status: "Status",
  layer: "Layer",
  owner: "Owner",
  reveal: "Reveal",
  action: "Action",
  layerLocked: "Layer locked",
  objectLocked: "Object locked",
  groupLocked: "Group locked",
  parentPageItem: "On a master page",
  roleLocked: "Not editable for your role",
  ownerDocument: "Document",
  revealLayers: "Layers",
  revealPages: "Pages",
  unlockLayer: "Unlock layer",
  unlockLayerTitle:
    "Unlock the {layer} layer; objects locked on their own stay locked",
  unlockObject: "Unlock",
  unlockGroup: "Unlock group",
  comment: "Comment",
  commentTitle:
    "Your role may not change it: leave a comment for someone who may",
  // 09.11 — Free Transform in hand.
  mode: "Mode",
  modeFreeTransform: "Free Transform",
  modeConstrain: "Constrain",
  modeFreeDistort: "Free Distort",
  modePerspective: "Perspective",
  pivot: "Pivot",
  pivotTitle: "The point the amounts turn, scale and slant about",
  proportions: "Proportions",
  proportionsLocked: "Locked",
  proportionsFree: "Free",
  proportionsTitle: "Scale width and height together",
  scale: "Scale",
  scaleTitle: "Scale about the pivot (percent); Enter shows it on the page",
  scaleX: "Scale width",
  scaleY: "Scale height",
  rotate: "Rotate",
  rotateTitle:
    "Turn about the pivot (degrees, counter-clockwise); Enter shows it on the page",
  shearBy: "Shear by",
  shearTitle:
    "Slant about the pivot (degrees); Enter shows it, Apply makes it, the field then reads 0 again",
  preview: "Preview",
  apply: "Apply",
  applyTitle: "Apply the amount on show (one undo step)",
  discard: "Cancel",
  discardTitle: "Put the artwork back as it was",
  scaled: "Scaled {amount}",
  rotated: "Rotated {amount}",
  sheared: "Sheared {amount}",
  // 09.23 — a placed picture's frame.
  enter: "Enter",
  placement: "Placement",
  placementTitle:
    "Move and scale the picture inside the frame (double-click); the frame stays",
  fit: "Fit",
  fitImage: "Fit image",
  fitImageTitle: "Show the whole picture; the frame keeps its size",
  crop: "Crop",
  fillFrame: "Fill frame",
  fillFrameTitle: "Fill the frame with the picture, cropping what overflows",
  resolution: "Resolution",
  resolutionValue: "{ppi} ppi",
  resolutionTitle:
    "Effective resolution of this placement: the picture's pixels over its size on the page. Shows it in Links",
  image: "Image",
  editPixels: "Edit pixels",
  editPixelsTitle: "Edit this picture's pixels",
  // 09.24 — inside the frame, the placement.
  back: "Back",
  backToFrame: "Frame",
  backTitle: "Back to the frame: its path and its place on the page",
  placementScale: "Scale",
  placementScaleTitle: "The picture's scale inside the frame (percent)",
  offsetX: "Offset X",
  offsetXTitle: "How far the picture sits right of the frame's edge",
  offsetY: "Offset Y",
  offsetYTitle: "How far the picture sits below the frame's edge",
  focalPoint: "Focal point",
  focalPointTitle: "The point fitting keeps in view",
  replace: "Replace",
  thisPlacement: "This placement",
  thisPlacementTitle:
    "Replace the picture of this frame only; {count, plural, =0 {no other frame places it} one {# other frame keeps its link} other {# other frames keep their link}}",
  anchorTopLeft: "Top left",
  anchorTopCenter: "Top center",
  anchorTopRight: "Top right",
  anchorLeftCenter: "Left center",
  anchorCenter: "Center",
  anchorRightCenter: "Right center",
  anchorBottomLeft: "Bottom left",
  anchorBottomCenter: "Bottom center",
  anchorBottomRight: "Bottom right",
  // 09.26 — nothing selected: the new objects' defaults.
  scope: "Scope",
  newObjects: "New objects",
  newObjectsTitle:
    "These wells set what the next shapes and frames are drawn with; nothing on the page changes",
  defaultFill: "Fill",
  defaultStroke: "Stroke",
  weight: "Weight",
  weightTitle: "The new objects' stroke weight (0 is a stroke of no width)",
  paint: "Paint",
  swapDefaults: "Swap",
  swapDefaultsTitle: "Swap the new objects' fill and stroke",
  noFill: "No fill",
  noFillTitle: "New objects get no fill",
  swatches: "Swatches",
  previous: "Previous",
  restore: "Restore",
  restoreTitle:
    "Put back the defaults from before the last change here; what was drawn since keeps its colors",
  // 09.25 — a picture loaded for placing.
  placeFile: "File",
  placeMore: "+{count} more",
  placeDestination: "Destination",
  placeEmptyFrame: "Empty frame",
  placePictureFrame: "Picture frame",
  placePasteboard: "Pasteboard",
  placePage: "Page {page}",
  placeNewFrame: "New frame",
  placeNewFrameTitle:
    "Place a new frame here instead of filling or replacing the frame under the pointer",
  placeHintFrame: "Click to place in this frame",
  placeHintReplace: "Click to replace this picture (asks first)",
  placeHintNewFrame: "Click to place a new frame here",
  placeCancelTitle: "Put the loaded pictures down; nothing changes",
  // 09.22 — table cells selected as cells.
  cells: "Cells",
  cellsTitle: "The selected cells; Shift-click or Shift+arrows extend them",
  cellsValue: "{name} · {count, plural, one {# cell} other {# cells}}",
  cellStyle: "Style",
  cellStyleTitle: "The cell style the selected cells have",
  cellFill: "Fill",
  cellBorders: "Borders",
  cellBordersTitle: "Which edges of the selected cells the weight applies to",
  bordersAll: "All edges",
  bordersOutside: "Outside",
  bordersInside: "Inside",
  bordersTop: "Top",
  bordersBottom: "Bottom",
  bordersLeft: "Left",
  bordersRight: "Right",
  cellWeight: "Weight",
  cellWeightTitle: "Stroke weight of the chosen edges (pt)",
  cellVertical: "Vertical",
  cellTop: "Top",
  cellCenter: "Center",
  cellBottom: "Bottom",
  cellMerge: "Merge",
  cellMergeLabel: "Merge {count} cells",
  cellMergeTitle: "Merge the selected cells into one",
  cellMergeOrder: "The contents join in this order: {order}",
  cellMergeBoth: "Merge, keep every value",
  cellMergeFirst: "Merge, show the first cell's",
  cellMergeAction: "Merge {name}",
  cancel: "Cancel",
  // 09.27 — a text frame: which paint a colour change acts on.
  fillTarget: "Fill target",
  applyTo: "Apply to",
  applyToTitle: "The paint a color change and Swap act on; J switches it",
  textFill: "Text fill",
  frameFill: "Frame fill",
  frameStroke: "Frame stroke",
  switchTarget: "J · {target}",
  switchTitle: "Apply to {target} instead (J)",
  swap: "Swap",
  swapTitle: "Swap the frame's fill and stroke",
  swapNeedsFrame: "Text has no stroke here: apply to the frame fill first (J)",
});

// The host controls' words the contexts keep (their German is the bar's
// since CB-1b).
export const HC = defineMessages("app.hostControls", {
  align: "Align",
  needsTwo: "Select two or more objects",
  group: "Group",
  ungroup: "Ungroup",
  locked: "Locked",
  unlock: "Unlock all on spread",
  freeTransform: "Free Transform",
  placing: "Placing",
  placingHint: "Click or drag to place",
  cancel: "Cancel",
});
