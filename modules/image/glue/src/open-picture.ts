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

// A picture that arrives as a file (File ▸ Open, Place, a drop): the raster
// importer's work (activate.ts). It goes into the session, and the image's
// panel comes up for it. The host hears a failure only as a throw, and says
// these words (extensions: `ImporterContribution`).

import type {
  BundleHost,
  ElementId,
  ImportRequest,
} from "@paged-media/plugin-api";
import { hostHere } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import type { ImageSession } from "./session";

const OPEN = defineMessages("image.open", {
  unreadable: "the file is damaged or is not a picture Paged can read",
  noPage: "there is no page to put it on",
  notPlaced: "the picture could not be put into the document",
});

/** A new frame takes at most this much of the page, as Place's does. */
const PAGE_FRACTION = 0.8;

/** An empty graphic frame for a picture of `width` × `height` px, centred on
 *  the page in view at the picture's own size, or smaller to fit. */
export async function newPictureFrame(
  host: BundleHost,
  { width, height }: { width: number; height: number },
  ppi: number | null,
): Promise<ElementId> {
  const here = hostHere(host);
  const [meta, pages] = await Promise.all([
    here.document.meta(),
    here.document.collection<{ selfId?: string; sizePt?: [number, number] }>(
      "pages",
    ),
  ]);
  const page = pages.find((p) => p.selfId === meta.activePage) ?? pages[0];
  if (!page?.selfId) throw new Error(t(OPEN.noPage));
  const [pw, ph] = page.sizePt ?? [612, 792];
  const pt = 72 / (ppi ?? 72);
  const fit = Math.min(
    1,
    (pw * PAGE_FRACTION) / (width * pt),
    (ph * PAGE_FRACTION) / (height * pt),
  );
  const [w, h] = [width * pt * fit, height * pt * fit];
  const [x, y] = [(pw - w) / 2, (ph - h) / 2];
  const made = await here.document.mutate({
    op: "insertFrame",
    args: { pageId: page.selfId, bounds: [y, x, y + h, x + w] },
  });
  if (!made.applied || !made.createdId)
    throw new Error(t(OPEN.notPlaced), {
      cause: made.applied ? undefined : made.error,
    });
  return made.createdId;
}

/** Put the open image into `target`, or into a frame of its own, which goes
 *  again when the document does not take the picture. */
export async function placeOpenImage(
  host: BundleHost,
  session: ImageSession,
  target?: ElementId,
): Promise<ElementId> {
  const here = hostHere(host);
  const { source, ppi } = session.state();
  const frame = target ?? (await newPictureFrame(here, source!, ppi));
  if (await session.placeInto(frame)) return frame;
  const cause = session.state().status;
  if (!target)
    await here.document.mutate({
      op: "deleteFrame",
      args: { frameId: String(frame.id) },
    });
  throw new Error(t(OPEN.notPlaced), { cause });
}

export async function openPicture(
  host: BundleHost,
  session: ImageSession,
  panel: string,
  { name, bytes, intent, target }: ImportRequest,
): Promise<void> {
  if (!(await session.importBytes(name, bytes, intent !== undefined)))
    throw new Error(t(OPEN.unreadable), { cause: session.state().status });
  if (intent !== undefined) await placeOpenImage(host, session, target);
  host.shell.openPanel(panel);
}
