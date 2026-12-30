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

// The words of the built-in tools, which follow the editor's locale (plan
// E10). `built-in-tools.ts` and `tool-options.ts` read them through
// getters, so they are looked up when shown.

import { defineMessages } from "@paged-media/strings";

/** What each tool is called: in the rail, All tools and the palette. */
export const TOOL_NAMES = defineMessages("tools.names", {
  select: "Selection",
  directSelect: "Direct Selection",
  page: "Page",
  artboard: "Artboard",
  gap: "Gap",
  contentCollector: "Content Collector",
  contentPlacer: "Content Placer",
  type: "Type",
  line: "Line",
  pen: "Pen",
  pencil: "Pencil",
  smooth: "Smooth",
  rectangleFrame: "Rectangle Frame",
  ellipseFrame: "Ellipse Frame",
  polygonFrame: "Polygon Frame",
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  polygon: "Polygon",
  scissors: "Scissors",
  freeTransform: "Free Transform",
  rotate: "Rotate",
  scale: "Scale",
  shear: "Shear",
  gradientSwatch: "Gradient Swatch",
  gradientFeather: "Gradient Feather",
  note: "Note",
  eyedropper: "Eyedropper",
  measure: "Measure",
  hand: "Hand",
  zoom: "Zoom",
});

/** What each tool does, in one sentence: its tooltip and its card. */
export const TOOL_HELP = defineMessages("tools.help", {
  select: "Select, move and resize whole objects.",
  directSelect: "Select the points of a path and reshape it.",
  page: "Click a page to select it, drag to resize it; Alt-click inserts a page after it.",
  artboard:
    "Click an artboard to select it, drag to move it (snapping to the others), drag a handle to resize it; Alt-drag duplicates it.",
  gap: "Resize the space between neighboring objects.",
  contentCollector: "Collect objects to place copies of them elsewhere.",
  contentPlacer: "Place the objects you collected.",
  type: "Click to place a text caret; drag to draw a text frame.",
  line: "Drag to draw a straight line.",
  pen: "Click for corner points, drag for curves; Enter finishes the path.",
  pencil: "Drag to draw a freehand path.",
  smooth: "Click a path to smooth it.",
  rectangleFrame: "Drag to draw a rectangular frame for an image or text.",
  ellipseFrame: "Drag to draw an elliptical frame for an image or text.",
  polygonFrame: "Drag to draw a polygonal frame for an image or text.",
  rectangle: "Drag to draw a rectangle.",
  ellipse: "Drag to draw an ellipse; Shift makes a circle.",
  polygon: "Drag to draw a polygon or star; double-click for its settings.",
  scissors: "Click a point on a path to cut the path there.",
  freeTransform:
    "Move, scale, rotate, shear and distort the selection from one box.",
  rotate: "Drag to rotate the selection around its reference point.",
  scale: "Drag to scale the selection from its reference point.",
  shear: "Drag to slant the selection.",
  gradientSwatch:
    "Drag across an object to set its gradient's direction and length.",
  gradientFeather: "Drag across an object to fade it to transparent.",
  note: "Add an editorial note to text.",
  eyedropper:
    "Click the page to pick up a color, or (Sample: Object appearance) click an object to copy its fill, stroke, effects and opacity onto the selection.",
  measure:
    "Drag to measure a distance and an angle in pt; Shift snaps to 45 degrees.",
  hand: "Drag to pan the view. Hold Space for it at any time.",
  zoom: "Click to zoom in; Alt-click zooms out.",
});

export const PENCIL_TOOL = defineMessages("tools.pencil", {
  fidelity: "Fidelity",
  smoothing: "Smoothing",
  smoothCurves: "Smooth curves",
  cornerPoints: "Corner points",
  closeWithin: "Close within",
});

export const SMOOTH_TOOL = defineMessages("tools.smooth", {
  tolerance: "Tolerance",
});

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
