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

// A text frame's place in its story's flow, as the engine explains it
// (`explain`, aspect `overset`, v91): the thread's frames and this one's
// neighbours, whether the story runs past its last frame, and then the
// lines the hidden text would set and the first of them. Read again on
// every document change. The bar's text frame and overset contexts read
// it (studies 09.13, 09.14); nothing here writes.

import {
  onDocumentChange,
  type ElementId,
  type FlowFacts,
} from "@paged-media/client";
import { useEffect, useState } from "react";

import { useOptionalCanvasClient } from "../../state/canvas-client-context";

/** The flow facts of one text frame; null until read, or for none. */
export function useFrameFlow(frame: ElementId | null): FlowFacts | null {
  const client = useOptionalCanvasClient();
  const key = frame ? JSON.stringify(frame) : null;
  const [read, setRead] = useState<{
    key: string;
    flow: FlowFacts | null;
  } | null>(null);
  useEffect(() => {
    if (!client || !key) return;
    const id = JSON.parse(key) as ElementId;
    let live = true;
    const load = () =>
      void client
        .explain(id, { aspect: "overset" })
        .then((e) => {
          if (live) setRead({ key, flow: e.flow ?? null });
        })
        .catch(() => {
          if (live) setRead({ key, flow: null });
        });
    load();
    const off = onDocumentChange(client, load);
    return () => {
      live = false;
      off();
    };
  }, [client, key]);
  return read && read.key === key ? read.flow : null;
}
