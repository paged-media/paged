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

// The words of the image bar (Direct Layout 09.48–09.57), read in the
// editor's locale when the bar renders.

import { defineMessages } from "@paged-media/strings";

export const IMG_BAR = defineMessages("image.bar", {
  // Groups.
  selectionGroup: "Selection",
  moveGroup: "Move",
  cropGroup: "Perspective crop",
  cropPicture: "Crop",
  presetGroup: "Brush preset",
  maskGroup: "Mask",
  cloneGroup: "Clone source",
  retouchGroup: "Retouching",
  adjustGroup: "Adjustment",
  pathGroup: "Image path",
  pixelsGroup: "Pixels and crop",
  // 09.48 — selection.
  combine: "Combine",
  replace: "Replace",
  add: "Add",
  subtract: "Subtract",
  intersect: "Intersect",
  points: "Points",
  path: "Path",
  closePath: "Close path",
  closePathNone: "Place three points first.",
  edge: "Edge",
  refine: "Refine…",
  objectSelection: "Object selection",
  // 09.49 — move.
  moves: "Moves",
  movesSelection: "Selected pixels",
  movesLayer: "Layer {name}",
  deltaX: "ΔX",
  deltaY: "ΔY",
  // 09.50 — perspective crop.
  corners: "Corners",
  cornersOf: "{count, plural, one {# point} other {# points}}",
  cornersNone: "Drag over the image",
  width: "Width",
  height: "Height",
  ratio: "Ratio",
  apply: "Apply",
  cancel: "Cancel",
  cropNone: "Draw the four corners first.",
  // 09.51 — preset.
  preset: "Preset",
  presetCustom: "Custom",
  // 09.52 — mask.
  effect: "Effect",
  reveal: "Reveal",
  conceal: "Conceal",
  partly: "Partly ({gray})",
  maskOnly: "Pixels",
  maskOnlyTitle: "Reveal and Conceal apply while the target is a mask.",
  gray: "Gray",
  // 09.53 — adjustment.
  layer: "Layer",
  channel: "Channel",
  composite: "RGB",
  red: "Red",
  green: "Green",
  blue: "Blue",
  input: "Input",
  output: "Output",
  compare: "Compare",
  compareHold: "Original",
  notCurves: "Select a Curves layer",
  // 09.54 — clone source.
  source: "Source",
  sample: "Sample {n}",
  sampleEmpty: "Sample {n} (empty)",
  noSource: "Alt-click to set a source",
  setSource: "Set source",
  offset: "Offset",
  offsetOf: "{x} × {y} px",
  offsetFirst: "At the first dab",
  aligned: "Aligned",
  on: "On",
  off: "Off",
  // 09.55 — retouching.
  action: "Action",
  lighten: "Lighten",
  darken: "Darken",
  saturation: "Saturation",
  soften: "Soften",
  detail: "Detail",
  range: "Range",
  shadows: "Shadows",
  midtones: "Midtones",
  highlights: "Highlights",
  exposure: "Exposure",
  sponge: "Mode",
  saturate: "Saturate",
  desaturate: "Desaturate",
  strength: "Strength",
  flow: "Flow",
  // 09.56 — image path.
  destination: "Destination",
  imagePath: "Image path",
  shapeLayer: "Shape layer",
  pixelFill: "Layer pixels",
  vectorMask: "Vector mask",
  newWorkPath: "New work path",
  convert: "Convert",
  toSelection: "Selection",
  noPath: "Draw or select a path first.",
  // 10.19 — the path operation a new component joins with.
  operation: "Path operation",
  // 10.15, 10.16, 10.20 — what the next edit lands on.
  landingGroup: "Where it lands",
  lockedLayer: "{name} · locked",
  aboveLayer: "New layer above {name}",
  historySource: "Restore from",
  recovers: "Recovers",
  recoversNothing: "Nothing: the layer is the same",
  erases: "Erases to",
  erasesClear: "Transparency",
  erasesMask: "White, which reveals",
  erasesNothing: "Transparency is locked",
  fillColor: "Fills with",
  fillArea: "Area",
  areaLayer: "The whole layer",
  areaSelection: "The selection",
  areaSimilar: "Similar pixels",
  areaSimilarSelected: "Similar pixels in the selection",
  vector: "Vector",
  outputAt: "{w} × {h} px at {ppi} ppi",
  // 10.14 — the Pixels and crop header.
  selectedBounds: "Selected bounds",
  boundsOf: "{w} × {h} px at {x}, {y}",
  boundsNone: "None (the whole layer)",
  outputOf: "{w} × {h} px",
  opCombine: "Combine shapes",
  opSubtract: "Subtract front shape",
  opIntersect: "Intersect shape areas",
  opExclude: "Exclude overlapping shapes",
});
