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

// Where a text frame's own text is (study 09.13): the content offsets of
// the first and last of the lines the frame sets, by the engine's line
// evidence; for a frame that sets no line, the story's start when it is
// the thread's first frame, else the story's end. Entering the text of
// the second frame of a thread puts the caret in THAT frame, never at the
// story's start. The Character panel's Edit text and the control bar's
// (its Text level and Edit text) all go through here.

import type { CanvasClient } from "@paged-media/client";

/** The caret offsets `[start, last]` of `frameId`'s own text. */
export async function frameTextRange(
  client: Pick<CanvasClient, "lineEvidence" | "frameChain">,
  storyId: string,
  frameId: string,
): Promise<{ start: number; last: number }> {
  const [report, chain] = await Promise.all([
    client.lineEvidence({ story: storyId }).catch(() => null),
    client.frameChain(storyId).catch(() => []),
  ]);
  const lines = report?.lines ?? [];
  const own = lines.filter((l) => l.frameId === frameId);
  const end = lines.reduce((n, l) => Math.max(n, l.caretEnd), 0);
  const first = chain[0]?.frameId === frameId || chain.length === 0;
  const start = own.length
    ? Math.min(...own.map((l) => l.caretStart))
    : first
      ? 0
      : end;
  const last = own.length ? Math.max(...own.map((l) => l.caretEnd)) : start;
  return { start, last };
}
