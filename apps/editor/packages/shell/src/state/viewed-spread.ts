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

// The viewed spread (the Direct Layout brief's three concepts): the
// spread of the current page (current-page.ts's one rule), as page ids in
// document order. A facing document's spread is two pages; a page with no
// spread map is a spread of its own. The spread map is the pages
// collection's `spreadId`, read once per document handle (a page
// structure change rebuilds the handle).

import type { DocumentHandle } from "@paged-media/client";
import { useEffect, useState } from "react";

import { useOptionalCanvasClient } from "./canvas-client-context";
import { useOptionalDocument } from "./document-context";
import { useCurrentPage } from "./use-current-page";

interface SpreadMap {
  of: DocumentHandle | null;
  spreads: readonly (string | null)[];
}

const NONE: SpreadMap = { of: null, spreads: [] };

/** The pages of the spread a page is on (its own id when unknown). */
export function spreadPages(
  index: number,
  order: readonly string[],
  spreads: readonly (string | null)[],
): string[] {
  if (index < 0 || index >= order.length) return [];
  const spread = spreads[index] ?? null;
  if (spread === null) return [order[index]!];
  return order.filter((_, i) => spreads[i] === spread);
}

/** The viewed spread's page ids, and the current page's. */
export function useViewedSpread(): {
  pageIds: readonly string[];
  index: number;
  count: number;
} {
  const page = useCurrentPage();
  const client = useOptionalCanvasClient();
  const handle = useOptionalDocument()?.handle ?? null;
  const [map, setMap] = useState<SpreadMap>(NONE);
  useEffect(() => {
    if (!client || !handle) return;
    let live = true;
    client
      .collection<{ selfId: string; spreadId?: string | null }>("pages")
      .then((pages) => {
        if (!live) return;
        const byId = new Map(pages.map((p) => [p.selfId, p.spreadId ?? null]));
        setMap({
          of: handle,
          spreads: handle.pageIds.map((id) => byId.get(String(id)) ?? null),
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, handle]);
  const order = (handle?.pageIds ?? []).map(String);
  const spreads = map.of === handle ? map.spreads : NONE.spreads;
  return {
    pageIds: spreadPages(page.index, order, spreads),
    index: page.index,
    count: page.count,
  };
}
