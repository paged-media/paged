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

// A slide's title as the panels name it (Direct Layout 28.09): the text of
// its title placeholder, first line, read through the object model (the
// placeholder kind's `type` and `content`). A slide without one has none;
// the panel then names it by its number.

import type { BundleHost } from "@paged-media/plugin-api";

import { slideAddress } from "./object-model.js";

const PLACEHOLDER = "plugin:media.paged.slide/placeholder";

/** The titles of `pageIds`' slides, by page id (only those that have one). */
export async function slideTitles(
  host: BundleHost,
  pageIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const pageId of new Set(pageIds)) {
    const title = await titleOf(host, pageId).catch(() => null);
    if (title) out.set(pageId, title);
  }
  return out;
}

async function titleOf(
  host: BundleHost,
  pageId: string,
): Promise<string | null> {
  const placeholders = await host.objects.query(
    `${slideAddress(pageId)} > ${PLACEHOLDER}`,
  );
  for (const a of placeholders) {
    const type = await host.objects.get(a, "type");
    if (type.kind !== "value" || type.value !== "title") continue;
    const content = await host.objects.get(a, "content");
    if (content.kind !== "value" || typeof content.value !== "string") continue;
    const line = content.value.split("\n")[0]?.trim();
    if (line) return line;
  }
  return null;
}
