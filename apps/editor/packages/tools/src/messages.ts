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

// The words of the built-in tools that follow the editor's locale (plan
// E10). The older tools' titles are still plain English in
// `built-in-tools.ts`; the tools added since read theirs from here,
// through getters, so the words are looked up when shown.

import { defineMessages } from "@paged-media/strings";

export const MESH_TOOL = defineMessages("tools.mesh", {
  title: "Mesh",
  description:
    "Click inside a shape to add a mesh point; drag a point or its handles; color the selected points in the Color panel.",
  points: "{count, plural, one {# mesh point} other {# mesh points}}",
});

export const POLYGON_TOOL = defineMessages("tools.polygon", {
  sides: "Number of Sides",
  star: "Star",
  starInset: "Star Inset",
  presetTriangle: "Triangle",
  presetHexagon: "Hexagon",
  presetStar: "Five-point star",
  presetBurst: "Burst",
});

/** What Edit > Undo and the History panel call a drawn shape. */
export const DRAW_STEPS = defineMessages("tools.drawSteps", {
  rectangle: "Draw rectangle",
  ellipse: "Draw ellipse",
  line: "Draw line",
  polygon: "Draw polygon",
  path: "Draw path",
});

// Direct Layout ch10 — the core tool families the rail's cards name, their
// sub-sections and the note each card ends with.
export const TOOL_FAMILIES = defineMessages("tools.families", {
  selection: "Core · Selection",
  typeAndPaths: "Core · Type and paths",
  framesAndShapes: "Core · Frames and shapes",
  transformAndCut: "Core · Transform and cut",
  colorAndView: "Core · Color and view",
  pagesAndArtboards: "Pages and artboards",
  drawOnThePage: "Draw on the page",
  paintedShapes: "Painted shapes",
  cutAPath: "Cut a path",
  inspectAndNavigate: "Inspect and navigate",
  selectionHint:
    "Alt-click a page to insert after it. Alt-drag an artboard to duplicate it.",
  typeHint: "Type places a caret on click and draws a text frame on drag.",
  framesHint:
    "Frames accept placed content. Shapes use the current fill and stroke.",
  transformHint:
    "The pivot stays visible as you rotate, scale or shear a frame.",
  colorHint: "Hold Space to pan temporarily. Alt-click with Zoom to zoom out.",
});

// Direct Layout 09.34 — the Measure tool's readouts and the edges it names.
export const MEASURE_TOOL = defineMessages("tools.measure", {
  from: "From",
  to: "To",
  across: "Across",
  down: "Down",
  distance: "Distance",
  angle: "Angle",
  page: "Page",
  object: "Object",
  textFrame: "Text frame",
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  polygon: "Polygon",
  line: "Line",
  group: "Group",
  edgeTop: "{object} top",
  edgeBottom: "{object} bottom",
  edgeLeft: "{object} left",
  edgeRight: "{object} right",
});

export const EYEDROPPER_TOOL = defineMessages("tools.eyedropper", {
  mode: "Sample",
  pixel: "Pixel color",
  object: "Object appearance",
  sampleSize: "Sample size",
  pointSample: "Point sample",
  average: "{n} by {n} average",
  applyTo: "Apply to",
  fill: "Fill",
  stroke: "Stroke",
  opacity: "Opacity",
  effects: "Effects",
  copy: "Copy",
  keep: "Keep",
  preview: "Preview",
  nothing: "Nothing to apply",
});

export const GRADIENT_TOOL = defineMessages("tools.gradient", {
  mode: "Mode",
  linear: "Linear",
  freeformPoints: "Freeform points",
  freeformLines: "Freeform lines",
  spread: "Spread",
  points: "{count, plural, one {# gradient point} other {# gradient points}}",
});

// The Pen's hints beside the pointer, one per state (paged.draw ADR 370).
export const PEN_TOOL = defineMessages("tools.pen", {
  hintDraw: "Click: corner · drag: smooth · Enter: finish · Esc: cancel",
  hintContinue: "Continue this path",
  hintClose: "Close the path",
  hintJoin: "Join the two paths",
  hintDragHandle: "Pulling the handle · Alt: break · Shift: 45°",
  hintFinish: "Finish the open path",
  hintAdd: "Add an anchor",
  hintDelete: "Delete this anchor",
  // What the modifiers do with the Pen (its `modifierHints`, IC10).
  constrain: "Constrain to 45°",
  noSnap: "Ignore snapping",
  // The bar's readouts while a path is drawn (Direct Layout 09.39).
  pagePath: "Page path",
  pointsOf: "{count, plural, one {# point} other {# points}}",
  enter: "Enter",
  firstPoint: "First point",
  escape: "Escape",
  finishOpen: "Finish open",
  discard: "Discard",
  closePath: "Close path",
  cancel: "Cancel",
});
