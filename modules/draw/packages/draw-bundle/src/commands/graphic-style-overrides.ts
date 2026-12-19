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

// Which objects linked to a graphic style carry LOCAL CHANGES (Direct
// Layout 24.02): the objects a Redefine would overwrite, and the ones
// "Review overrides" takes the user to. Detected, not stored (see the
// graphic-styles module header): one property read per linked object, so
// it is asked for when the user asks, never in a panel's reload.

import type { BundleHost, ElementId, PageId } from "@paged-media/plugin-api";

import { linkIndex } from "../link-index";
import {
  graphicAppearanceOf,
  graphicStyleOverridden,
  graphicStyleRefOf,
} from "./graphic-styles";
import { hostHere, isOnScreen } from "../open-document";

/** The objects linked to `styleId`, and those of them with local changes,
 *  in paint order. */
export async function graphicStyleOverrides(
  host: BundleHost,
  styleId: string,
): Promise<{ linked: ElementId[]; overridden: ElementId[] }> {
  const { linked } = await linkIndex(host).snapshot();
  const mine: ElementId[] = [];
  const overridden: ElementId[] = [];
  for (const entry of linked) {
    const ref = graphicStyleRefOf(entry.envelope);
    if (ref?.id !== styleId) continue;
    mine.push(entry.id);
    const read = await graphicAppearanceOf(host, entry.id).catch(() => null);
    if (read && graphicStyleOverridden(ref, read.appearance))
      overridden.push(entry.id);
  }
  return { linked: mine, overridden };
}

/** Where a review starts from, so it can take the user back. */
export interface ReviewOrigin {
  page: PageId | null;
  selection: ElementId[];
}

/** Take the user to `id`: its page into view, and it selected. */
export async function revealElement(
  host: BundleHost,
  id: ElementId,
): Promise<void> {
  host = hostHere(host);
  const [geometry] = await host.document
    .elementGeometry([id])
    .catch(() => [] as const);
  const page = geometry?.pageId;
  if (page && isOnScreen(host))
    await host.viewport.goToPage(page as PageId).catch(() => false);
  await host.selection.set([id]);
}

/** Back to where a review started: its page and its selection. */
export async function returnTo(
  host: BundleHost,
  origin: ReviewOrigin,
): Promise<void> {
  host = hostHere(host);
  if (origin.page) await host.viewport.goToPage(origin.page).catch(() => false);
  await host.selection.set(origin.selection);
}
