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

// What a press on a page lands on. Where the text is the document (editor ADR
// 1267) a press in the margin is the line's beside it, as every word
// processor has it: the point is asked again at the nearest place inside the
// page's margins. Everywhere else a press beside the text has none.

import type { CanvasClient, HitResult, PageId } from "@paged-media/client";

import { marginGuides, type PageMargins } from "../overlays/margin-guides";
import { textIsDocument } from "./documents/document-kind";
import type { EditorScope } from "./editor-scope";
import { textPlaceOf } from "./selection-ends";

/** Just inside an edge: on it, the frame there is not hit. */
const INSIDE_PT = 0.5;

const within = (value: number, from: number, size: number) =>
  Math.min(Math.max(value, from + INSIDE_PT), from + size - INSIDE_PT);

export async function pressHit(
  client: Pick<CanvasClient, "send" | "collection">,
  scope: EditorScope,
  pageId: PageId,
  docPoint: [number, number],
  filter: "text" | "any",
): Promise<HitResult | null> {
  const ask = async (point: [number, number]) => {
    const reply = await client.send({
      kind: "hitTest",
      payload: { pageId, docPoint: point, filter },
    });
    return reply.kind === "hitResult" ? reply.payload : null;
  };
  const hit = await ask(docPoint);
  if (!hit || filter !== "text" || textPlaceOf(hit) || !textIsDocument(scope))
    return hit;
  const pages = await client.collection<PageMargins>("pages");
  const page = pages.find((p) => p.selfId === pageId);
  const box = page?.sizePt ? marginGuides(page).box : null;
  if (!box) return hit;
  const beside = await ask([
    within(docPoint[0], box.x, box.w),
    within(docPoint[1], box.y, box.h),
  ]);
  return beside && textPlaceOf(beside) ? beside : hit;
}
