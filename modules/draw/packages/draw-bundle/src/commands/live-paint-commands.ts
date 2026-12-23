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

import { registerCommand } from "../command-registry";
import {
  applyDeleteLivePaintFace,
  applyFillLivePaintFace,
  applyMakeLivePaintGroup,
  applyReleaseLivePaint,
  applySelectLivePaintFaces,
  DELETE_LIVE_PAINT_FACE_COMMAND_ID,
  FILL_LIVE_PAINT_FACE_COMMAND_ID,
  LIVE_PAINT_COMMAND_CATEGORY,
  MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
  REGENERATE_LIVE_PAINT_COMMAND_ID,
  RELEASE_LIVE_PAINT_COMMAND_ID,
  SELECT_LIVE_PAINT_FACES_COMMAND_ID,
} from "./live-paint";
import {
  applyPaintLivePaintEdge,
  PAINT_LIVE_PAINT_EDGE_COMMAND_ID,
} from "./live-paint-edges";
import {
  applyCloseLivePaintGap,
  applySetLivePaintGapSize,
  CLOSE_LIVE_PAINT_GAP_COMMAND_ID,
  SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID,
} from "./live-paint-gaps";
import { applyRegenerateLivePaint } from "./live-paint-update";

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

const payloadOf = (payload: unknown): Record<string, unknown> =>
  payload && typeof payload === "object"
    ? (payload as Record<string, unknown>)
    : {};

/** Register the Live Paint commands. Payloads:
 *  make `{ name? }`, fill `{ groupId?, face? | faces? | x,y, fill? }`,
 *  regenerate / release `{ groupId? }`, select `{ groupId?, face? |
 *  faces? | edges? }`, delete `{ groupId?, face? | faces? }`, paint edge
 *  `{ groupId?, edge? | edges? | x,y, stroke?, weight? }`, set gap size
 *  `{ groupId?, size }`, close gap `{ groupId?, gap? }`. */
export function contributeLivePaintCommands(host: BundleHost): Disposable {
  const disposers = [
    registerCommand(host, {
      id: MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
      title: M.make,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyMakeLivePaintGroup(host, payloadOf(payload)).then(() => undefined),
    }),
    registerCommand(host, {
      id: FILL_LIVE_PAINT_FACE_COMMAND_ID,
      title: M.fill,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyFillLivePaintFace(host, payloadOf(payload)).then(() => undefined),
    }),
    registerCommand(host, {
      id: REGENERATE_LIVE_PAINT_COMMAND_ID,
      title: M.regenerate,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyRegenerateLivePaint(host, payloadOf(payload)).then(
          () => undefined,
        ),
    }),
    registerCommand(host, {
      id: SELECT_LIVE_PAINT_FACES_COMMAND_ID,
      title: M.select,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applySelectLivePaintFaces(host, payloadOf(payload)).then(
          () => undefined,
        ),
    }),
    registerCommand(host, {
      id: DELETE_LIVE_PAINT_FACE_COMMAND_ID,
      title: M.delete,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyDeleteLivePaintFace(host, payloadOf(payload)).then(
          () => undefined,
        ),
    }),
    registerCommand(host, {
      id: RELEASE_LIVE_PAINT_COMMAND_ID,
      title: M.release,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyReleaseLivePaint(host, payloadOf(payload)).then(() => undefined),
    }),
    registerCommand(host, {
      id: PAINT_LIVE_PAINT_EDGE_COMMAND_ID,
      title: M.edge,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyPaintLivePaintEdge(host, payloadOf(payload)).then(() => undefined),
    }),
    registerCommand(host, {
      id: SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID,
      title: M.gapSize,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applySetLivePaintGapSize(host, payloadOf(payload)).then(
          () => undefined,
        ),
    }),
    registerCommand(host, {
      id: CLOSE_LIVE_PAINT_GAP_COMMAND_ID,
      title: M.closeGap,
      category: LIVE_PAINT_COMMAND_CATEGORY,
      handler: (_paged, payload) =>
        applyCloseLivePaintGap(host, payloadOf(payload)).then(() => undefined),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
