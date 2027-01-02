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

// The canvas app's own command ids.

import { GO_TO_PAGE_COMMAND } from "@paged-media/shell";

export const PAGED_EDITOR_UNDO = "paged.editor.undo";
export const PAGED_EDITOR_REDO = "paged.editor.redo";
export const PAGED_FILE_OPEN_PDF = "paged.file.openPdf";
export const PAGED_FILE_SAVE_AS_IDML = "paged.file.saveAsIdml";
export const PAGED_FILE_SAVE_PAGED = "paged.file.savePaged";
/** File ▸ Save a copy… (Direct Layout 13.11; the command is
 *  `app/save-doors.ts`'s). */
export const PAGED_FILE_SAVE_COPY = "paged.file.saveCopy";
export const PAGED_FILE_SAVE_AS = "paged.file.saveAs";
/** UX audit F-06 — File ▸ Open recent… and File ▸ Close. */
export const PAGED_FILE_OPEN_RECENT = "paged.file.openRecent";
export const PAGED_FILE_CLOSE = "paged.file.close";
export const PAGED_VIEW_ZOOM_IN = "paged.view.zoomIn";
export const PAGED_VIEW_ZOOM_OUT = "paged.view.zoomOut";
export const PAGED_VIEW_ZOOM_100 = "paged.view.zoom100";
export const PAGED_VIEW_ZOOM_FIT = "paged.view.zoomFit";
// ADR 1201 D-12 — the named views beside 100 %, and the calibration
// behind the physical one.
export const PAGED_VIEW_ACTUAL_SIZE = "paged.view.actualSize";
export const PAGED_VIEW_CALIBRATED_SIZE = "paged.view.calibratedSize";
export const PAGED_VIEW_CALIBRATE_SCREEN = "paged.view.calibrateScreen";
// Navigation history (UXI-CAM-016): back and forward through the places
// the explicit navigations left (editor ADR "Navigation history and one
// current page").
export const PAGED_VIEW_NAVIGATE_BACK = "paged.view.navigateBack";
export const PAGED_VIEW_NAVIGATE_FORWARD = "paged.view.navigateForward";
// The fit commands and the page keys (UX audit F-31, F-16; ADR 257).
export const PAGED_VIEW_FIT_PAGE = "paged.view.fitPage";
export const PAGED_VIEW_FIT_SPREAD = "paged.view.fitSpread";
export const PAGED_VIEW_FIT_SELECTION = "paged.view.fitSelection";
export const PAGED_VIEW_FIRST_PAGE = "paged.view.firstPage";
export const PAGED_VIEW_PREVIOUS_PAGE = "paged.view.previousPage";
export const PAGED_VIEW_NEXT_PAGE = "paged.view.nextPage";
export const PAGED_VIEW_LAST_PAGE = "paged.view.lastPage";
/** ADR 1218 — "Go to page 14" / "Go to page B-3": the palette's page
 *  navigation, `{ page }` a page's id, its name (folio) or its position. */
export const PAGED_VIEW_GO_TO_PAGE = GO_TO_PAGE_COMMAND;
/** B4 — View ▸ Show text threads. Flips a module-scope view toggle the
 *  thread-line overlay subscribes to. The menu item carries a tick while
 *  it is on (`checked`, SH-4), as InDesign's View ▸ Extras items do. */
export const PAGED_VIEW_TOGGLE_TEXT_THREADS = "paged.view.toggleTextThreads";
export const PAGED_VIEW_TOGGLE_SNAP_TO_POINTS = "paged.view.toggleSnapToPoints";
/** View ▸ Show heading anchors — the resolver's anchor badges, a
 *  diagnostic drawn only on request. */
export const PAGED_VIEW_TOGGLE_HEADING_ANCHORS =
  "paged.view.toggleHeadingAnchors";
/** View ▸ Show data markers — the frames the document's data is placed in,
 *  bracketed in their binding's sync state (editor ADR 291). */
export const PAGED_VIEW_TOGGLE_DATA_MARKERS = "paged.view.toggleDataMarkers";
/** Editor ADR 1223 — View ▸ Show issue markers. */
export const PAGED_VIEW_TOGGLE_ISSUE_MARKERS = "paged.view.toggleIssueMarkers";
/** Editor ADR 1237 — View ▸ X-Ray: every item outlined by the style or
 *  the source that shapes it, with a legend per page. */
export const PAGED_VIEW_TOGGLE_XRAY = "paged.view.toggleXray";
/** Editor ADR 1238 — View ▸ Typography debugger: the selected story's
 *  lines coloured by how tightly they are set, with their breaks. */
export const PAGED_VIEW_TOGGLE_TYPOGRAPHY =
  "paged.view.toggleTypographyDebugger";
