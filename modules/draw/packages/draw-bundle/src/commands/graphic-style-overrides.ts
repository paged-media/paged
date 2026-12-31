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

// Review overrides (Direct Layout 24.02): the user goes through the objects of
// a graphic style that have been changed directly, and back.

import type { BundleHost, ElementId, PageId } from "@paged-media/plugin-api";

import { hostHere, isOnScreen } from "../open-document";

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
