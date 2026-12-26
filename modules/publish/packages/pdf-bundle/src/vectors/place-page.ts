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

// The two other ways a PDF or AI page arrives (publish ADR 658, amendment
// 2026-12-24): the file itself in a frame that shows the page, its bytes,
// inks and type unchanged; or the page's pixels at a chosen resolution.
// One batch either way, so one undo step.

import { bytesToBase64, hostHere } from "@paged-media/helpers";
import type {
  BundleHost,
  ElementId,
  MutationInput,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { rasterizePdfPage } from "../pdfium";
import { placedSize, rasterProblem } from "./import-plan";
import type { PageInfo } from "./ir";

const M = defineMessages("publish.pdfPlacePage", {
  refused: "the document refused the placement: {why}",
  noPixels: "page {page} could not be drawn",
  tooLarge: "the picture would be too large; choose a lower resolution",
});

export interface PlacePageArgs {
  bytes: Uint8Array;
  name: string;
  /** 1-based page of the file, and its size. */
  page: number;
  source: PageInfo;
  /** Where it lands: the page and its size in points. */
  target: { id: string; size: readonly [number, number] };
  /** Percent. */
  scale: number;
  /** Pixels at this resolution; absent: the file itself. */
  ppi?: number;
}

const FRAME = "$h:page";

/** Place the page in a frame of its size, centred on the target page. */
export async function placePage(
  host: BundleHost,
  args: PlacePageArgs,
): Promise<ElementId | null> {
  const here = hostHere(host);
  const { widthPt, heightPt } = placedSize(args.source, args.scale);
  const [pw, ph] = args.target.size;
  const x = (pw - widthPt) / 2;
  const y = (ph - heightPt) / 2;
  let uri: string;
  if (args.ppi === undefined) {
    uri = `data:application/pdf;base64,${bytesToBase64(args.bytes)}`;
  } else {
    if (rasterProblem(args.source, args.scale, args.ppi))
      throw new Error(t(M.tooLarge));
    const width = Math.max(1, Math.round((widthPt * args.ppi) / 72));
    const r = await rasterizePdfPage(args.bytes, args.page - 1, width);
    if (!r) throw new Error(t(M.noPixels, { page: args.page }));
    uri = `data:image/png;base64,${bytesToBase64(r.pngBytes)}`;
  }
  const elementId = { kind: "rectangle", id: FRAME } as ElementId;
  const set = (path: string, value: unknown): MutationInput =>
    ({
      op: "setElementProperty",
      args: { elementId, path, value },
    }) as MutationInput;
  const none = { type: "colorRef", value: null };
  const outcome = await here.document.mutate({
    op: "batch",
    args: {
      ops: [
        {
          op: "insertFrame",
          args: {
            pageId: args.target.id,
            bounds: [y, x, y + heightPt, x + widthPt],
          },
        },
        { op: "bindCreated", args: { handle: "page" } },
        set("frameFillColor", none),
        set("frameStrokeColor", none),
        {
          op: "placeImage",
          args: { elementId: FRAME, uri, fit: "ContentToFrame" },
        },
        ...(args.ppi === undefined && args.page > 1
          ? [set("framePdfPage", { type: "length", value: args.page })]
          : []),
      ],
    },
  } as MutationInput);
  if (!outcome.applied)
    throw new Error(t(M.refused, { why: JSON.stringify(outcome.error) }));
  return outcome.minted?.[0]?.element ?? outcome.createdId ?? null;
}
