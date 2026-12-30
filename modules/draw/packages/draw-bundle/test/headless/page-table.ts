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

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import {
  transformAnchorTable,
  type AnchorTable,
} from "@paged-media/vector-geometry";

/** The contours of `id` where they lie on its page; null for an item that is
 *  on none or has no path. */
export async function pageTableOf(
  host: BundleHost,
  id: ElementId,
): Promise<AnchorTable | null> {
  const read = await host.document.pathAnchors(id).catch(() => null);
  if (!read?.pageId || read.anchors.length < 2) return null;
  return transformAnchorTable(read, read.itemTransform ?? [1, 0, 0, 1, 0, 0]);
}
