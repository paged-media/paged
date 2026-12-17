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

// The View menu's routes: where each command's row sits (editor ADR 1248,
// Direct Layout MN-1). Zoom, rotation, previews, editing aids, grids and snapping.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const VIEW_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.view.outline",
    path: "View",
    label: "Outline view",
    order: 10,
    group: "modes",
  },
  {
    command: "paged.view.overprintPreview",
    path: "View",
    label: "Overprint Preview",
    order: 12,
    group: "modes",
  },
  {
    command: "paged.view.pixelPreview",
    path: "View",
    label: "Pixel Preview",
    order: 14,
    group: "modes",
  },
  {
    command: "paged.view.toggleScreenPreview",
    path: "View",
    label: "Proof view",
    order: 16,
    group: "modes",
  },
  {
    command: "paged.view.zoomIn",
    path: "View",
    label: "Zoom in",
    order: 20,
    group: "zoom",
  },
  {
    command: "paged.view.zoomOut",
    path: "View",
    label: "Zoom out",
    order: 30,
    group: "zoom",
  },
  {
    command: "paged.view.zoom100",
    path: "View",
    label: "Zoom to 100%",
    order: 40,
    group: "zoom",
  },
  {
    command: "paged.view.actualSize",
    path: "View",
    label: "Actual size",
    order: 41,
    group: "zoom",
  },
  {
    command: "paged.view.calibratedSize",
    path: "View",
    label: "Calibrated size",
    order: 41.5,
    group: "zoom",
  },
  {
    command: "paged.view.fitPage",
    path: "View",
    label: "Fit page in window",
    order: 42,
    group: "zoom",
  },
  {
    command: "paged.view.fitSpread",
    path: "View",
    label: "Fit spread in window",
    order: 44,
    group: "zoom",
  },
  {
    command: "paged.view.fitSelection",
    path: "View",
    label: "Fit selection in window",
    order: 46,
    group: "zoom",
  },
  {
    command: "paged.view.zoomFit",
    path: "View",
    label: "Fit document",
    order: 50,
    group: "zoom",
  },
  {
    command: "paged.view.calibrateScreen",
    path: "View",
    label: "Calibrate screen size…",
    order: 51,
    group: "zoom",
  },
  {
    command: "paged.view.objectTree",
    path: "View",
    label: "Go to object tree",
    order: 52,
    group: "objects",
  },
  {
    command: "paged.view.rotateClockwise",
    path: "View/Rotate view",
    label: "15° clockwise",
    order: 52,
    group: "rotate",
  },
  {
    command: "paged.view.rotateCounterclockwise",
    path: "View/Rotate view",
    label: "15° counterclockwise",
    order: 53,
    group: "rotate",
  },
  {
    command: "paged.view.resetRotation",
    path: "View/Rotate view",
    label: "Reset rotation",
    order: 54,
    group: "rotate",
  },
  {
    command: "paged.view.toggleFrameEdges",
    path: "View/Editing aids",
    label: "Frame edges",
    order: 58,
    group: "extras",
  },
  {
    command: "paged.view.toggleMarginsColumns",
    path: "View/Editing aids",
    label: "Margins and columns",
    order: 58.1,
    group: "extras",
  },
  {
    command: "paged.view.toggleGuides",
    path: "View/Editing aids",
    label: "Ruler guides",
    order: 58.2,
    group: "extras",
  },
  {
    command: "paged.view.toggleBaselineGrid",
    path: "View/Editing aids",
    label: "Baseline grid",
    order: 58.3,
    group: "extras",
  },
  {
    command: "paged.view.toggleTextThreads",
    path: "View/Editing aids",
    label: "Text threads",
    order: 58.4,
    group: "extras",
  },
  {
    command: "paged.view.toggleOversetMarkers",
    path: "View/Editing aids",
    label: "Overset markers",
    order: 58.5,
    group: "extras",
  },
  {
    command: "paged.view.toggleHiddenCharacters",
    path: "View/Editing aids",
    label: "Hidden characters",
    order: 58.6,
    group: "extras",
  },
  {
    command: "paged.view.toggleNonprinting",
    path: "View/Editing aids",
    label: "Nonprinting items",
    order: 58.7,
    group: "extras",
  },
  {
    command: "paged.view.toggleDataMarkers",
    path: "View/Editing aids",
    label: "Data bindings",
    order: 58.8,
    group: "extras",
  },
  {
    command: "paged.view.toggleConstraints",
    path: "View/Editing aids",
    label: "Design constraints",
    order: 58.9,
    group: "extras",
  },
  {
    command: "paged.view.toggleHeadingAnchors",
    path: "View",
    label: "Show heading anchors",
    order: 65,
    group: "extras",
  },
  {
    command: "paged.view.toggleIssueMarkers",
    path: "View",
    label: "Show issue markers",
    order: 67,
    group: "extras",
  },
  {
    command: "paged.view.toggleXray",
    path: "View",
    label: "X-Ray",
    order: 68,
    group: "extras",
  },
  {
    command: "paged.view.toggleTypographyDebugger",
    path: "View",
    label: "Typography debugger",
    order: 69,
    group: "extras",
  },
  {
    command: "paged.view.toggleSnapToPoints",
    path: "View",
    label: "Snap to points",
    order: 70,
    group: "extras",
  },
  {
    command: "paged.view.smartGuides",
    path: "View",
    label: "Smart guides",
    order: 80,
    group: "grids",
  },
  {
    command: "paged.view.showGrid",
    path: "View",
    label: "Show grid",
    order: 81,
    group: "grids",
  },
  {
    command: "paged.view.snapToGrid",
    path: "View",
    label: "Snap to grid",
    order: 82,
    group: "grids",
  },
  {
    command: "paged.view.pixelGrid",
    path: "View",
    label: "Show pixel grid",
    order: 83,
    group: "grids",
  },
  {
    command: "paged.view.snapToPixel",
    path: "View",
    label: "Snap to pixel",
    order: 84,
    group: "grids",
  },
  {
    command: "paged.view.guidesAndGridPreferences",
    path: "View",
    label: "Guides & grid preferences…",
    order: 89,
    group: "grids",
  },
  {
    command: "paged.view.focusWorkspace",
    path: "View",
    label: "Focus workspace",
    order: 95,
    group: "workspace",
  },
];
