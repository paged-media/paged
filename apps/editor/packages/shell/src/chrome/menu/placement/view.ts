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

// The View menu's routes: where each command's row sits (editor ADR 1248;
// Direct Layout MN-1, moved to the brief's 08.07 by MN-3). Sixteen
// top-level choices: Proof view and its preview options, the four fits,
// zoom and physical size, the submenus of aids (rotation, editing aids,
// grids and snapping, diagnostics), the object tree and Focus workspace.
// The image editor's rows went to Image, the stories to Type, the
// perspective grid to Draw.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const VIEW_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.view.toggleScreenPreview",
    path: "View",
    label: "Proof view",
    order: 1,
    group: "proof",
  },
  {
    command: "paged.view.outline",
    path: "View/Preview options",
    label: "Outline view",
    order: 2,
    group: "proof",
    formerPaths: ["View/Outline view"],
  },
  {
    command: "paged.view.overprintPreview",
    path: "View/Preview options",
    label: "Overprint preview",
    order: 2.1,
    group: "proof",
    formerPaths: ["View/Overprint Preview"],
  },
  {
    command: "paged.view.pixelPreview",
    path: "View/Preview options",
    label: "Pixel preview",
    order: 2.2,
    group: "proof",
    formerPaths: ["View/Pixel Preview"],
  },
  {
    command: "paged.view.fitPage",
    path: "View",
    label: "Fit page",
    order: 10,
    group: "fit",
    formerPaths: ["View/Fit page in window"],
  },
  {
    command: "paged.view.fitSpread",
    path: "View",
    label: "Fit spread",
    order: 11,
    group: "fit",
    formerPaths: ["View/Fit spread in window"],
  },
  {
    command: "paged.view.fitSelection",
    path: "View",
    label: "Fit selection",
    order: 12,
    group: "fit",
    formerPaths: ["View/Fit selection in window"],
  },
  {
    command: "paged.view.zoomFit",
    path: "View",
    label: "Fit document",
    order: 13,
    group: "fit",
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
    order: 21,
    group: "zoom",
  },
  {
    command: "paged.view.zoom100",
    path: "View",
    label: "100%",
    order: 22,
    group: "zoom",
    // The three view scales share their names with the zoom menu and
    // Settings ▸ View scale (ADR 1201 D-12, amendment of 2026-12-18).
    formerPaths: ["View/Zoom to 100%"],
  },
  {
    command: "paged.view.actualSize",
    path: "View/Physical size",
    label: "Standard size",
    order: 23,
    group: "zoom",
    formerPaths: [
      "View/Actual size",
      "View/Physical size/Size at 96 CSS px per inch",
    ],
  },
  {
    command: "paged.view.calibratedSize",
    path: "View/Physical size",
    label: "Print size",
    order: 23.1,
    group: "zoom",
    formerPaths: ["View/Calibrated size", "View/Physical size/Calibrated size"],
  },
  {
    command: "paged.view.calibrateScreen",
    path: "View/Physical size",
    label: "Calibrate screen…",
    order: 23.2,
    group: "calibrate",
    outerGroup: "zoom",
    formerPaths: ["View/Calibrate screen size…"],
  },
  {
    command: "paged.view.rotateClockwise",
    path: "View/Rotate view",
    label: "15° clockwise",
    order: 30,
    group: "aids",
  },
  {
    command: "paged.view.rotateCounterclockwise",
    path: "View/Rotate view",
    label: "15° counterclockwise",
    order: 30.1,
    group: "aids",
  },
  {
    command: "paged.view.resetRotation",
    path: "View/Rotate view",
    label: "Reset rotation",
    order: 30.2,
    group: "aids",
  },
  {
    command: "paged.view.toggleFrameEdges",
    path: "View/Editing aids",
    label: "Frame edges",
    order: 31.0,
    group: "aids",
  },
  {
    command: "paged.view.toggleMarginsColumns",
    path: "View/Editing aids",
    label: "Margins and columns",
    order: 31.01,
    group: "aids",
  },
  {
    command: "paged.view.toggleGuides",
    path: "View/Editing aids",
    label: "Ruler guides",
    order: 31.02,
    group: "aids",
  },
  {
    command: "paged.view.toggleBaselineGrid",
    path: "View/Editing aids",
    label: "Baseline grid",
    order: 31.03,
    group: "aids",
  },
  {
    command: "paged.view.toggleTextThreads",
    path: "View/Editing aids",
    label: "Text threads",
    order: 31.04,
    group: "aids",
  },
  {
    command: "paged.view.toggleOversetMarkers",
    path: "View/Editing aids",
    label: "Overset markers",
    order: 31.05,
    group: "aids",
  },
  {
    command: "paged.view.toggleHiddenCharacters",
    path: "View/Editing aids",
    label: "Hidden characters",
    order: 31.06,
    group: "aids",
  },
  {
    command: "paged.view.toggleNonprinting",
    path: "View/Editing aids",
    label: "Nonprinting items",
    order: 31.07,
    group: "aids",
  },
  {
    command: "paged.view.toggleDataMarkers",
    path: "View/Editing aids",
    label: "Data bindings",
    order: 31.08,
    group: "aids",
  },
  {
    command: "paged.view.toggleConstraints",
    path: "View/Editing aids",
    label: "Design constraints",
    order: 31.09,
    group: "aids",
  },
  {
    command: "paged.view.toggleHeadingAnchors",
    path: "View/Editing aids",
    label: "Show heading anchors",
    order: 31.1,
    group: "aids",
    formerPaths: ["View/Show heading anchors"],
  },
  {
    command: "paged.view.toggleIssueMarkers",
    path: "View/Editing aids",
    label: "Show issue markers",
    order: 31.11,
    group: "aids",
    formerPaths: ["View/Show issue markers"],
  },
  {
    command: "paged.view.smartGuides",
    path: "View/Grids and snapping",
    label: "Smart guides",
    order: 32,
    group: "snap",
    outerGroup: "aids",
    formerPaths: ["View/Smart guides"],
  },
  {
    command: "paged.view.toggleSnapToPoints",
    path: "View/Grids and snapping",
    label: "Snap to points",
    order: 32.01,
    group: "snap",
    outerGroup: "aids",
    formerPaths: ["View/Snap to points"],
  },
  {
    command: "paged.view.showGrid",
    path: "View/Grids and snapping",
    label: "Show grid",
    order: 32.02,
    group: "grid",
    outerGroup: "aids",
    formerPaths: ["View/Show grid"],
  },
  {
    command: "paged.view.snapToGrid",
    path: "View/Grids and snapping",
    label: "Snap to grid",
    order: 32.03,
    group: "grid",
    outerGroup: "aids",
    formerPaths: ["View/Snap to grid"],
  },
  {
    command: "paged.view.pixelGrid",
    path: "View/Grids and snapping",
    label: "Show pixel grid",
    order: 32.04,
    group: "grid",
    outerGroup: "aids",
    formerPaths: ["View/Show pixel grid"],
  },
  {
    command: "paged.view.snapToPixel",
    path: "View/Grids and snapping",
    label: "Snap to pixel",
    order: 32.05,
    group: "grid",
    outerGroup: "aids",
    formerPaths: ["View/Snap to pixel"],
  },
  {
    command: "paged.view.guidesAndGridPreferences",
    path: "View/Grids and snapping",
    label: "Guides and grid preferences…",
    order: 32.09,
    group: "prefs",
    outerGroup: "aids",
    formerPaths: ["View/Guides & grid preferences…"],
  },
  {
    command: "paged.view.toggleXray",
    path: "View/Diagnostics",
    label: "X-Ray",
    order: 33,
    group: "aids",
    formerPaths: ["View/X-Ray"],
  },
  {
    command: "paged.view.toggleTypographyDebugger",
    path: "View/Diagnostics",
    label: "Typography debugger",
    order: 33.1,
    group: "aids",
    formerPaths: ["View/Typography debugger"],
  },
  {
    command: "paged.view.objectTree",
    path: "View",
    label: "Go to object tree",
    order: 40,
    group: "objects",
  },
  {
    command: "paged.view.focusWorkspace",
    path: "View",
    label: "Focus workspace",
    order: 50,
    group: "workspace",
  },
  {
    command: "paged.view.focusWorkspaceOptions",
    path: "View",
    label: "Focus workspace options…",
    order: 51,
    group: "workspace",
    body: "direct",
  },
];
