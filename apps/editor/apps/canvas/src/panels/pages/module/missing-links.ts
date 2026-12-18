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

// The frames whose placed file is missing, by the page they sit on: the
// Spreads view's warning badge per page, which leads to those frames
// (Direct Layout 18.21). A missing `LinkSummary` names its host frame;
// `elementGeometry` puts the frame on a page (none on the pasteboard).

import { useEffect, useState } from "react";

import type { ElementId, LinkSummary } from "@paged-media/client";
import { useCanvasClient, useCollectionRead } from "@paged-media/shell";

const HOST_KINDS: Record<string, ElementId["kind"]> = {
  Rectangle: "rectangle",
  Oval: "oval",
  Polygon: "polygon",
  GraphicLine: "graphicLine",
};

const NONE: ReadonlyMap<string, ElementId[]> = new Map();

/** pageId → the frames on it with a missing link; null until known. */
export function useMissingLinkHosts(): ReadonlyMap<string, ElementId[]> | null {
  const client = useCanvasClient();
  const { items: links } = useCollectionRead<LinkSummary>("links");
  const [byPage, setByPage] = useState<ReadonlyMap<string, ElementId[]> | null>(
    null,
  );
  const key = links
    ? links
        .filter((l) => l.status === "missing" && HOST_KINDS[l.hostKind])
        .map((l) => `${l.hostKind}:${l.hostSelfId}`)
        .sort()
        .join("|")
    : null;
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const ids = key.split("|").map((part) => {
      const at = part.indexOf(":");
      return {
        kind: HOST_KINDS[part.slice(0, at)]!,
        id: part.slice(at + 1),
      } as ElementId;
    });
    void client
      .elementGeometry(ids)
      .then((geoms) => {
        if (cancelled) return;
        const next = new Map<string, ElementId[]>();
        geoms.forEach((g, i) => {
          if (!g.pageId) return;
          const id = (g as { id?: ElementId }).id ?? ids[i]!;
          next.set(g.pageId, [...(next.get(g.pageId) ?? []), id]);
        });
        setByPage(next);
      })
      .catch(() => {
        if (!cancelled) setByPage(NONE);
      });
    return () => {
      cancelled = true;
    };
    // `links` is read again after every change to the document: a frame
    // moved to another page moves its badge.
  }, [client, key, links]);
  // No missing link: nothing to look up.
  if (key === null) return null;
  return key === "" ? NONE : byPage;
}
