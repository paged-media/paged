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

// The document's named text anchors (InDesign's text destinations, Word's
// bookmarks): what a cross-reference can point at besides a heading. Each
// story's content lists its anchors with the paragraph that holds them;
// they are read again when the document changes.

import { useEffect, useState } from "react";

import { onDocumentChange } from "@paged-media/client";
import { useCanvasClient } from "@paged-media/shell";

export interface TextAnchor {
  selfId: string;
  name: string;
  storyId: string;
  paragraph: number;
}

interface StoryContentAnchors {
  textAnchors?: ReadonlyArray<{
    selfId: string;
    name?: string | null;
    paragraph: number;
  }> | null;
}

/** The named anchors of every story, in story order; null while read. */
export function useTextAnchors(): readonly TextAnchor[] | null {
  const client = useCanvasClient();
  const [anchors, setAnchors] = useState<readonly TextAnchor[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const stories = await client.collection<{ selfId: string }>("stories");
      const out: TextAnchor[] = [];
      for (const s of stories) {
        const reply = await client.send({
          kind: "requestStoryContent",
          payload: { storyId: s.selfId },
        });
        if (reply.kind !== "storyContentResult" || !reply.payload.content)
          continue;
        const content = reply.payload.content as StoryContentAnchors;
        for (const a of content.textAnchors ?? [])
          if (a.name)
            out.push({
              selfId: a.selfId,
              name: a.name,
              storyId: s.selfId,
              paragraph: a.paragraph,
            });
      }
      return out;
    };
    const refresh = () => {
      read()
        .then((out) => {
          if (live) setAnchors(out);
        })
        .catch(() => {
          // A story could not be read: the anchors read so far stand.
          if (live) setAnchors((prev) => prev ?? []);
        });
    };
    refresh();
    const off = onDocumentChange(client, refresh);
    return () => {
      live = false;
      off();
    };
  }, [client]);
  return anchors;
}
