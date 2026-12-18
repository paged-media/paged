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

// The words a text selection covers, read once from the story: their text
// (what a new link or a bookmark is seeded with) and their character range
// (the `insertHyperlink` address space; a selection counts UTF-8 bytes).

import type { CanvasClient } from "@paged-media/client";
import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";

/** A text selection in content offsets (the editor's own). */
export interface TextSpan {
  storyId: string;
  start: number;
  end: number;
}

export interface SelectedWords {
  storyId: string;
  /** The words, paragraphs joined by a line break. */
  text: string;
  /** Character offsets. */
  start: number;
  end: number;
}

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

/** UTF-8 bytes in `s` (a content offset step). */
export function byteLength(s: string): number {
  return utf8.encode(s).length;
}

/** Read the words `span` covers; null when the story cannot be read. */
export async function readSelectedWords(
  client: Pick<CanvasClient, "send">,
  span: TextSpan,
): Promise<SelectedWords | null> {
  const reply = await client.send({
    kind: "requestStoryContent",
    payload: { storyId: span.storyId },
  });
  if (reply.kind !== "storyContentResult" || !reply.payload.content)
    return null;
  const paras = paragraphTexts(reply.payload.content);
  // Content offsets count a paragraph break as one byte.
  const bytes = utf8.encode(paras.join("\n"));
  return {
    storyId: span.storyId,
    text: fromUtf8.decode(bytes.slice(span.start, span.end)),
    start: contentToChar(paras, span.start),
    end: contentToChar(paras, span.end),
  };
}
