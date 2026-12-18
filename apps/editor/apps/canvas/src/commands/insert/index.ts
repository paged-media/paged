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

// `paged.insert.*` — the object-authoring command layer (U7).
//
// WHY THIS LIVES IN THE EDITOR AND NOT IN A PLUGIN. Creating a text
// frame, a rectangle, a table or a page is what everything else BUILDS
// ON, so — like the `paged.object.*` structural verbs — it belongs to
// the host. Until this layer landed, every insert op the engine has
// carried since protocol v24 (`insertTextFrame`, `insertFrame`,
// `insertOval`, `insertLine`, `insertTable`, `insertPage`) was
// reachable only through a DRAG on the tool rail; a user asking the
// command palette to "insert a text frame" got nothing, and File had a
// permanently-disabled "Place…" seam. These seven verbs close that gap
// with click-free, keyboard-first inserts.
//
// Facts that shape the code:
//
//  1. PLACEMENT IS THE VIEWPORT'S BUSINESS. A command has no drag, so
//     WHERE to insert comes from what the user is looking at: the
//     viewport centre, mapped through the camera into document space
//     (`viewportToDoc`) and onto the page under it — the exact
//     page-layout convention `ViewportCanvas` resolves pointer events
//     with (`layoutPages` + containing-page walk). Off every page (a
//     pasteboard view) the NEAREST page wins; an uninitialised camera
//     falls back to page 0. The insert then centres on that page — or,
//     when the page's centre is out of view (zoomed in on a corner), on the
//     viewport's centre inside that page, so a keyboard insert always lands
//     where the user is looking (`boundsInView`, UXI-A11Y-006).
//
//  2. THE POST-INSERT FLOW IS THE TOOLS'. `mutateAndSelect`
//     (@paged-media/tools) is the same mutate → select-created →
//     geometry-refresh chain every drawing tool commits through, so a
//     palette insert lands indistinguishably from a drawn one — the
//     rectangle, ellipse and line through `mutateGraphicAndSelect`, so
//     they wear the drawing tools' graphic default (no fill, 1 pt black
//     stroke) rather than appearing invisible in a new document.
//
//  3. COMPOUND INSERTS. "Insert table" with no caret mints a text frame
//     AND its table in ONE batch: `bindCreated` names the frame and the
//     table's `storyId` is `$h:frame`, which the engine's batch handles
//     (C-15) resolve to the story the frame minted — one undo step, and
//     a refused table half rolls the batch back whole (SH-202). "Place
//     image" mints a frame AND fills it the same way (Direct Layout
//     09.25): `insertFrame`, `bindCreated`, then `replaceImageBytes` on
//     `$h:frame` — one undo step. (On wire v61 the batch executor did not
//     dispatch `ReplaceImageBytes` children, so Place ran as two
//     mutations; it does now.) A file an importer reads (a PSD) still
//     takes two: the importer reads the minted frame from the selection,
//     and a refusal there ROLLS BACK the frame via `undo()`.
//
//  4. PLACE IS THE INLINE-BYTES LANE. `placeImage(uri)` has no
//     resolver door in the editor (nothing serves a picked file back
//     by URI), so Place routes the picked bytes through
//     `replaceImageBytes` — the lane the engine already treats as a
//     placed image (`hasImage` flips on the frame, and the bytes
//     decode + RENDER engine-side; measured, red-swatch probe).
//
//  5. `client.mutate` NEVER REJECTS — a refusal resolves as
//     `mutationFailed`. Every runner inspects the reply (via
//     `mutateAndSelect`'s `onRefused` tap) and reports through the
//     Problems panel, the `paged.object.*` discipline.

export {
  INSERT_DIAGNOSTIC_SOURCE,
  PAGED_INSERT_APPEND_PAGE,
  PAGED_INSERT_DELETE_PAGE,
  PAGED_INSERT_ELLIPSE,
  PAGED_INSERT_FACING_PAGES,
  PAGED_INSERT_GENERATE_IMAGE,
  PAGED_INSERT_LINE,
  PAGED_INSERT_NEW_PAGE,
  PAGED_INSERT_PLACE_IMAGE,
  PAGED_INSERT_RECTANGLE,
  PAGED_INSERT_TABLE,
  PAGED_INSERT_TEXT_FRAME,
} from "./ids";
export {
  LINE_LENGTH_PT,
  PLACE_IMAGE_MAX_PAGE_FRACTION,
  type PageTarget,
  type PageTargetInputs,
  SHAPE_SIZE_PT,
  TABLE_COLS,
  TABLE_FRAME_SIZE_PT,
  TABLE_ROWS,
  TABLE_ROW_HEIGHT_PT,
  TEXT_FRAME_SIZE_PT,
  boundsInView,
  centeredBoundsOn,
  currentPageTarget,
  evenColumnWidths,
  pageTargetFor,
} from "./geometry";
export {
  type InsertOutcome,
  type InsertReport,
  REFUSED,
  blockedFor,
  insertApplies,
  outcomeOf,
  refused,
  refusedTap,
} from "./guards";
export {
  insertEllipse,
  insertLine,
  insertRectangle,
  insertTextFrame,
} from "./shapes";
export {
  DEFAULT_TABLE_SIZE,
  insertTable,
  MAX_TABLE_COLS,
  MAX_TABLE_ROWS,
  tableSizeOf,
  type TableSize,
} from "./table";
export {
  isPlaceDropPayload,
  placeDragBox,
  placeImage,
  psdHeaderSize,
} from "./place-image";
export {
  addPage,
  addPageAfter,
  appendPage,
  deletePages,
  deletePagesLabel,
  deletePagesTarget,
  requestDeletePages,
  facingOf,
  insertOptionsOf,
  setFacingPages,
} from "./pages";
export { type InsertCommandHandlers, buildInsertCommands } from "./commands";
export { INSERT_MENU_ITEMS } from "./menu";
export { INSERT_KEYBINDINGS } from "./keys";
