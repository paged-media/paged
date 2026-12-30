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

// The Live Paint commands, as the palette, the panel and scripts reach them.

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

import {
  applyCloseLivePaintGap,
  applyDeleteLivePaintFace,
  applyFillLivePaintFace,
  applyMakeLivePaintGroup,
  applyPaintLivePaintEdge,
  applyRegenerateLivePaint,
  applyReleaseLivePaint,
  applySelectLivePaintFaces,
  applySetLivePaintGapSize,
  CLOSE_LIVE_PAINT_GAP_COMMAND_ID,
  DELETE_LIVE_PAINT_FACE_COMMAND_ID,
  FILL_LIVE_PAINT_FACE_COMMAND_ID,
  LIVE_PAINT_COMMAND_CATEGORY,
  MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
  PAINT_LIVE_PAINT_EDGE_COMMAND_ID,
  REGENERATE_LIVE_PAINT_COMMAND_ID,
  RELEASE_LIVE_PAINT_COMMAND_ID,
  SELECT_LIVE_PAINT_FACES_COMMAND_ID,
  SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID,
} from "./live-paint";
import { payloadOf, recipeCommands } from "./recipes";

/** Every contributed command id, in registration order. */
export const LIVE_PAINT_COMMAND_IDS = [
  MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
  FILL_LIVE_PAINT_FACE_COMMAND_ID,
  REGENERATE_LIVE_PAINT_COMMAND_ID,
  SELECT_LIVE_PAINT_FACES_COMMAND_ID,
  DELETE_LIVE_PAINT_FACE_COMMAND_ID,
  RELEASE_LIVE_PAINT_COMMAND_ID,
  PAINT_LIVE_PAINT_EDGE_COMMAND_ID,
  SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID,
  CLOSE_LIVE_PAINT_GAP_COMMAND_ID,
];

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.livePaint", {
  make: "Live Paint: Make group from selection (a REGENERABLE recipe — not a live object)",
  fill: "Live Paint: Fill face (inserts artwork over the region)",
  regenerate:
    "Live Paint: Regenerate faces (re-derive after a member edit; ids may not survive)",
  select: "Live Paint: Select painted faces",
  delete: "Live Paint: Delete painted face",
  edge: "Live Paint: Paint edge (a stroke over the part of a path between two crossings)",
  gapSize: "Live Paint: Set gap size (gaps no wider count as closed)",
  closeGap: "Live Paint: Close gap (repairs the open path)",
  release: "Live Paint: Release group (keep the artwork, drop the recipe)",
});

/** Register the Live Paint commands. Payloads:
 *  make `{ name? }`, fill `{ groupId?, face? | faces? | x,y, fill? }`,
 *  regenerate `{ groupId?, answers? }`, release `{ groupId? }`, select
 *  `{ groupId?, face? | faces? | edges? }`, delete `{ groupId?, face? |
 *  faces? }`, paint edge `{ groupId?, edge? | edges? | x,y, stroke?,
 *  weight? }`, set gap size `{ groupId?, size }`, close gap `{ groupId?,
 *  gap? | gaps? }`. */
export const contributeLivePaintCommands = (host: BundleHost): Disposable =>
  recipeCommands(host, LIVE_PAINT_COMMAND_CATEGORY, [
    [
      MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
      M.make,
      (payload) => applyMakeLivePaintGroup(host, payloadOf(payload)),
    ],
    [
      FILL_LIVE_PAINT_FACE_COMMAND_ID,
      M.fill,
      (payload) => applyFillLivePaintFace(host, payloadOf(payload)),
    ],
    [
      REGENERATE_LIVE_PAINT_COMMAND_ID,
      M.regenerate,
      (payload) => applyRegenerateLivePaint(host, payloadOf(payload)),
    ],
    [
      SELECT_LIVE_PAINT_FACES_COMMAND_ID,
      M.select,
      (payload) => applySelectLivePaintFaces(host, payloadOf(payload)),
    ],
    [
      DELETE_LIVE_PAINT_FACE_COMMAND_ID,
      M.delete,
      (payload) => applyDeleteLivePaintFace(host, payloadOf(payload)),
    ],
    [
      RELEASE_LIVE_PAINT_COMMAND_ID,
      M.release,
      (payload) => applyReleaseLivePaint(host, payloadOf(payload)),
    ],
    [
      PAINT_LIVE_PAINT_EDGE_COMMAND_ID,
      M.edge,
      (payload) => applyPaintLivePaintEdge(host, payloadOf(payload)),
    ],
    [
      SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID,
      M.gapSize,
      (payload) => applySetLivePaintGapSize(host, payloadOf(payload)),
    ],
    [
      CLOSE_LIVE_PAINT_GAP_COMMAND_ID,
      M.closeGap,
      (payload) => applyCloseLivePaintGap(host, payloadOf(payload)),
    ],
  ]);
