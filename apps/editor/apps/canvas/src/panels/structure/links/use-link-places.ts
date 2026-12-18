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

// Where each placement stands: the page its frame sits on (the engine's
// element geometry, by the rule a click uses: the page that holds the
// frame's centre), read again when the document changes.

import { useEffect, useState } from "react";

import {
  onDocumentChange,
  type ElementId,
  type PageId,
} from "@paged-media/client";
import { useCanvasClient } from "@paged-media/shell";

import type { Placement } from "./links-model";

const FRAME_KINDS = new Set(["rectangle", "oval", "polygon"]);

/** A placement's frame as an element id; null for a host the geometry
 *  door does not name (a picture anchored in text). */
export function placementElement(
  p: Pick<Placement, "id" | "kind">,
): ElementId | null {
  return FRAME_KINDS.has(p.kind)
    ? ({ kind: p.kind, id: p.id } as ElementId)
    : null;
}

/** The page each placement's frame sits on, by frame id; a frame on the
 *  pasteboard, or one the door does not name, is absent. */
export function usePlacementPages(
  placements: readonly Placement[] | null,
): ReadonlyMap<string, PageId> {
  const client = useCanvasClient();
  const [pages, setPages] = useState<ReadonlyMap<string, PageId>>(
    () => new Map(),
  );
  // The frames as data: the same frames are read once per change.
  const key = JSON.stringify(
    (placements ?? []).flatMap((p) => {
      const el = placementElement(p);
      return el ? [el] : [];
    }),
  );
  useEffect(() => {
    const ids = JSON.parse(key) as ElementId[];
    if (ids.length === 0) return;
    let cancelled = false;
    const read = () => {
      void client.elementGeometry(ids).then(
        (items) => {
          if (cancelled) return;
          const next = new Map<string, PageId>();
          for (const item of items) {
            if (item.pageId && typeof item.id.id === "string")
              next.set(item.id.id, item.pageId);
          }
          setPages(next);
        },
        () => undefined,
      );
    };
    read();
    const off = onDocumentChange(client, read);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, key]);
  return pages;
}
