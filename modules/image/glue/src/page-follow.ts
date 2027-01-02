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

// Where the picture is the document (image ADR 498), its page is the picture's
// size: a crop, a turn, Image size or the undo of one changes both. The page
// is the host's, so it follows after the picture has changed, and the fits
// handed out to the tools follow it.

import type {
  BundleHost,
  Disposable,
  ElementGeometryItem,
  Mutation,
} from "@paged-media/plugin-api";
import { hostHere } from "@paged-media/helpers";

import { remeasureHeld } from "./frame-fit";
import type { ImageSession } from "./session";

/** The longest side a page can have, in points: 216 inches. A larger picture
 *  lies on a smaller page, as the engine opens one. */
const PAGE_MAX_PT = 15_552;

const pageSizeOf = (width: number, height: number): [number, number] => {
  const scale = Math.min(1, PAGE_MAX_PT / Math.max(width, height));
  return [width * scale, height * scale];
};

/** The page and the picture's frame at `width` × `height` pixels. */
function resized(
  id: string,
  { bounds, pageId }: ElementGeometryItem,
  width: number,
  height: number,
): Mutation {
  const [w, h] = pageSizeOf(width, height);
  const [top, left] = bounds;
  return {
    op: "batch",
    args: {
      ops: [
        {
          op: "resizePage",
          args: { pageId: pageId!, bounds: [0, 0, h, w] },
        },
        {
          op: "resizeFrame",
          args: { frameId: id, bounds: [top, left, top + h, left + w] },
        },
      ],
    },
  } as Mutation;
}

export function pageFollowsPicture(
  host: BundleHost,
  session: ImageSession,
): Disposable {
  /** The size its page has, by the picture's frame. */
  let fitted: { id: string; width: number; height: number } | null = null;
  let work: Promise<unknown> = Promise.resolve();

  const follow = async (id: string): Promise<void> => {
    const source = session.state().source;
    if (source?.elementId !== id || fitted?.id !== id) return;
    const { width, height } = source;
    if (fitted.width === width && fitted.height === height) return;
    const here = hostHere(host);
    const [geometry] = await here.document.elementGeometry([
      { kind: "rectangle", id } as never,
    ]);
    if (!geometry?.pageId) return;
    fitted = { id, width, height };
    const made = await here.document.mutate(
      resized(id, geometry, width, height),
    );
    if (!made.applied) {
      host.log.warn(`the page did not follow the picture: ${made.error}`);
      return;
    }
    await remeasureHeld(host, id, width, height);
    await session.apply();
  };

  return session.onDidChange(() => {
    const source = session.state().source;
    const id = source?.elementId;
    if (!source || !id) {
      fitted = null;
      return;
    }
    const { width, height } = source;
    // A picture that has just come in has the page it was opened on.
    if (fitted?.id !== id) fitted = { id, width, height };
    else if (fitted.width !== width || fitted.height !== height)
      work = work
        .then(() => follow(id))
        .catch((err: unknown) => host.log.warn("page follow failed", err));
  });
}
