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

// Going to another slide as PowerPoint does (slide ADR 730): what was
// selected, and the caret, stay behind with the slide that is left.

import type { BundleHost } from "@paged-media/plugin-api";

/** Show `pageId` with nothing selected on it; false where the host has no
 *  view to move. */
export async function goToSlide(
  host: BundleHost,
  pageId: string,
): Promise<boolean> {
  if (!host.supports("viewport.pages@1")) return false;
  // Not waited for: a second PageDown counts from the slide then shown.
  host.selection
    .set([])
    .catch((e: unknown) => host.log.warn(`paged.slide: ${String(e)}`));
  return host.viewport.goToPage(pageId);
}
