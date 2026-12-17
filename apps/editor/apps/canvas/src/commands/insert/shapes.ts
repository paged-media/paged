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

// Insert text frame, rectangle, ellipse and line (fact 2, `./index.ts`).

import type { PagedEditor } from "@paged-media/shell";
import type { Mutation, PageId } from "@paged-media/client";
import { mutateAndSelect, mutateGraphicAndSelect } from "@paged-media/tools";
import {
  LINE_LENGTH_PT,
  SHAPE_SIZE_PT,
  TEXT_FRAME_SIZE_PT,
  boundsInView,
  currentPageTarget,
} from "./geometry";
import {
  type InsertOutcome,
  type InsertReport,
  REFUSED,
  blockedFor,
  outcomeOf,
  refusedTap,
} from "./guards";

async function insertCenteredShape(
  paged: PagedEditor,
  report: InsertReport,
  verb: string,
  size: readonly [number, number],
  build: (pageId: PageId, bounds: [number, number, number, number]) => Mutation,
  label: string,
  commit: typeof mutateAndSelect = mutateAndSelect,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, verb)) return REFUSED;
  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const bounds = boundsInView(
    target,
    paged.camera.camera,
    paged.camera.viewportSize,
    size[0],
    size[1],
  );
  const reply = await commit(
    paged,
    build(target.pageId, bounds),
    label,
    refusedTap(report, verb),
  );
  return outcomeOf(reply);
}

export function insertTextFrame(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  return insertCenteredShape(
    paged,
    report,
    "Insert text frame",
    TEXT_FRAME_SIZE_PT,
    (pageId, bounds) => ({ op: "insertTextFrame", args: { pageId, bounds } }),
    "insertTextFrame",
  );
}

export function insertRectangle(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  return insertCenteredShape(
    paged,
    report,
    "Insert rectangle",
    SHAPE_SIZE_PT,
    (pageId, bounds) => ({ op: "insertFrame", args: { pageId, bounds } }),
    "insertFrame",
    mutateGraphicAndSelect,
  );
}

export function insertEllipse(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  return insertCenteredShape(
    paged,
    report,
    "Insert ellipse",
    SHAPE_SIZE_PT,
    (pageId, bounds) => ({ op: "insertOval", args: { pageId, bounds } }),
    "insertOval",
    mutateGraphicAndSelect,
  );
}

/** A horizontal `LINE_LENGTH_PT` line centred on the current page
 *  (clamped to the page width). */
export async function insertLine(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Insert line")) return REFUSED;
  const target = currentPageTarget(paged);
  if (!target) return REFUSED;
  const len = Math.min(LINE_LENGTH_PT, target.rect.w);
  const [top, left, bottom, right] = boundsInView(
    target,
    paged.camera.camera,
    paged.camera.viewportSize,
    len,
    0,
  );
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const reply = await mutateGraphicAndSelect(
    paged,
    {
      op: "insertLine",
      args: {
        pageId: target.pageId,
        start: [cx - len / 2, cy],
        end: [cx + len / 2, cy],
      },
    },
    "insertLine",
    refusedTap(report, "Insert line"),
  );
  return outcomeOf(reply);
}
