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

// Direct Layout CB-2c (editor ADR 1255): the words the core tools show on
// the page while they are in hand: the paint and transparency ramps, the
// mesh's node grid, the Eyedropper's sample scope, the Pen's next step,
// the points Smooth would take, the readout at the pivot and the Scissors'
// cut. They follow the editor's locale.

import { defineMessages } from "@paged-media/strings";

export const FEATHER_TOOL = defineMessages("tools.gradientFeather", {
  startOpacity: "Start opacity",
  endOpacity: "End opacity",
  opacityAt: "{pct}% opacity",
});

export const GRADIENT_RAMP = defineMessages("tools.gradientRamp", {
  noGradient: "Fill the object with a gradient swatch first",
});

export const MESH_NODES = defineMessages("tools.meshNodes", {
  nodeColor: "Node color",
  mixed: "Mixed",
});

export const EYEDROPPER_SCOPE = defineMessages("tools.eyedropperScope", {
  samples: "Samples: {scope}",
  click: "Click to sample {scope}",
  review: "Alt-click reviews without applying",
});

export const PEN_GUIDE = defineMessages("tools.penGuide", {
  start: "Click to start a page path",
  next: "Click or drag the next point",
  finish: "Enter or a click on the last point finishes",
  cancel: "Esc cancels the path",
  close: "Click the first point to close the path",
  handle: "Release to set the curve",
});

export const SMOOTH_PREVIEW = defineMessages("tools.smoothPreview", {
  affected:
    "{count, plural, one {# point} other {# points}} within {tolerance}",
  nothing: "No points to remove within {tolerance}",
  click: "Click to smooth this path",
});

export const PIVOT_READOUT = defineMessages("tools.pivotReadout", {
  angle: "{before}° → {after}°",
  size: "{before} → {after}",
  skew: "Skew {before}° → {after}°",
  rotateHint: "Drag to rotate · Shift: 15° steps · Esc cancels",
  scaleHint: "Drag to scale · Shift keeps proportions · Esc cancels",
  shearHint: "Drag to shear · Shift: 15° steps · Esc cancels",
  pivotHint: "Click to move the pivot",
  locked: "Locked",
});

export const SCISSORS_PREVIEW = defineMessages("tools.scissorsPreview", {
  cut: "Cut here",
  click: "Click a path to cut it",
});
