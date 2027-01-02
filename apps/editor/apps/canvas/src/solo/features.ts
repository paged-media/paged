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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// What an application leaves out of the editor when its document is not page
// objects but what one context edits (a picture, an HTML source; editor ADR
// 1268): every command, tool and overlay for objects on a page.

/** An editor of one content, without the page it stands on. */
export const NO_PAGE_OBJECTS: Readonly<Record<string, boolean>> = {
  "command:paged.edit.*": false,
  "command:paged.edit.contextMenu": true,
  "command:paged.object.*": false,
  "command:paged.pathfinder.*": false,
  "command:paged.corners.*": false,
  "command:paged.text.*": false,
  "command:paged.table.*": false,
  "command:paged.insert.*": false,
  "command:paged.appearance.*": false,
  "command:paged.stroke.*": false,
  "command:paged.effect.*": false,
  "command:paged.transform.*": false,
  "command:paged.align.*": false,
  "command:paged.core.*": false,
  "command:paged.page.*": false,
  "command:paged.picture.*": false,
  "command:paged.layout.*": false,
  "command:paged.template.*": false,
  "command:paged.documentMap.*": false,
  "command:paged.comments.*": false,
  "command:paged.verb.*": false,
  "command:paged.file.package": false,
  "command:paged.file.publicationSetup": false,
  "command:paged.file.importSvg": false,
  "command:paged.file.exportSvg*": false,
  "command:paged.file.saveAsIdml": false,
  "command:paged.file.openPdf": false,
  "command:paged.file.newFromBrief": false,
  "command:paged.file.newDialog": false,
  "command:paged.file.assetExport": false,
  "command:paged.assetExport.*": false,
  "command:paged.links.*": false,
  "command:paged.effects.*": false,
  "command:paged.layers.togglePrintable": false,
  "command:paged.layers.assignSelection": false,
  // The page and the frame the document stands in are never named, selected
  // or moved: what tools there are is the application's own, with Hand and
  // Zoom.
  "tool:paged.tool.*": false,
  "tool:paged.tool.hand": true,
  "tool:paged.tool.zoom": true,
  "command:paged.tool.activate.paged.tool.*": false,
  "command:paged.tool.activate.paged.tool.hand": true,
  "command:paged.tool.activate.paged.tool.zoom": true,
  "command:paged.view.*": false,
  ...Object.fromEntries(
    [
      "zoomIn",
      "zoomOut",
      "zoom100",
      "calibratedSize",
      "calibrateScreen",
      "fitPage",
      "showGrid",
      "pixelGrid",
      "rotateClockwise",
      "rotateCounterclockwise",
      "resetRotation",
      "focusWorkspace*",
      "toggleChrome",
      "adaptiveWorkspace",
      "theme.*",
      "density.*",
      "contrast.*",
    ].map((id) => [`command:paged.view.${id}`, true]),
  ),
  "overlay:*": false,
  "overlay:paged.grid": true,
  "overlay:paged.guide-overlay": true,
  "overlay:paged.ruler-guides": true,
  "overlay:paged.plugin-overlay-layers": true,
  "overlay:paged.tool-preview": true,
};
