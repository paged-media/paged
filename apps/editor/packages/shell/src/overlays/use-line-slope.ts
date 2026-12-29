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

// Which way the one selected line runs in its box: a box alone does not say
// which two of its corners are the line's ends. Read off the path, again on
// every change of the item (dragging one end past the other turns it over).

import { useEffect, useRef, useState } from "react";

import type { ElementGeometryItem } from "@paged-media/client";

import { useOptionalCanvasClient } from "../state/canvas-client-context";
import { lineSlope, type LineSlope } from "./handle-layout";

/** The slope of `item`, null for a path of more than two points, "unread"
 *  until the engine has answered. */
export function useLineSlope(
  item: ElementGeometryItem,
): LineSlope | null | "unread" {
  const client = useOptionalCanvasClient();
  const key = item.id.kind === "graphicLine" ? item.id.id : null;
  const [read, setRead] = useState<{
    key: string | null;
    slope: LineSlope | null;
  } | null>(null);
  // One question at a time; the newest item is asked about when it is
  // answered.
  const asked = useRef<ElementGeometryItem | null>(null);
  const newest = useRef(item);
  useEffect(() => {
    newest.current = item;
    if (!client || key === null || asked.current) return;
    const ask = () => {
      const about = newest.current;
      asked.current = about;
      void client
        .pathAnchors(about.id)
        .catch(() => null)
        .then((path) => {
          asked.current = null;
          const [a, b, ...more] = path?.anchors ?? [];
          setRead({
            key: String((about.id as { id?: unknown }).id),
            slope:
              a && b && more.length === 0
                ? lineSlope(a.anchor, b.anchor)
                : null,
          });
          if (newest.current !== about) ask();
        });
    };
    ask();
  }, [client, item, key]);
  return read && read.key === key ? read.slope : "unread";
}
