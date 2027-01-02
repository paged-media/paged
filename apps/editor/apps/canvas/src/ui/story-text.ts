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

// A story's words, as the panels that list stories and page items show
// them: the opening words for a row (Stories, the object tree, Layers),
// the words past the last frame (Stories' overset), and the offset of a
// paragraph (a heading's anchor). One read per story per document
// revision: `requestStoryContent`, the engine's own text.

import type { CanvasClient } from "@paged-media/client";
import { countWords } from "@paged-media/helpers";

import {
  paragraphsOf,
  type StoryText,
} from "../panels/inspector/info-readouts";

export type { StoryText };

/** The story's text as the engine reports it, or null when it cannot be
 *  read (the story went, the engine did not answer). */
export async function readStoryText(
  client: Pick<CanvasClient, "send">,
  storyId: string,
): Promise<StoryText | null> {
  try {
    const reply = await client.send({
      kind: "requestStoryContent",
      payload: { storyId },
    });
    return reply.kind === "storyContentResult"
      ? ((reply.payload.content as StoryText | null) ?? null)
      : null;
  } catch {
    return null;
  }
}

/** The story's paragraphs joined by a break: its character offsets are the
 *  engine's (a paragraph break takes one). */
export function plainText(story: StoryText): string {
  return paragraphsOf(story).join("\n");
}

/** The first words of `text`, on one line: at most `max` characters, cut
 *  at a word and marked with an ellipsis when cut. Empty for no text. */
export function excerptOf(text: string, max = 40): string {
  // The characters that stand for a table, a note or an anchored object say
  // nothing to a reader.
  const line = text
    // eslint-disable-next-line no-control-regex -- the engine's markers
    .replace(/[\u0000-\u001f\ufeff\ufffc]+/g, " ")
    // A page number or a footnote reference: private-use characters.
    .replace(/[\ue000-\uf8ff]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The words of `text` from character `from` on (the overset words). */
export function wordsFrom(text: string, from: number): number {
  return countWords(text.slice(Math.max(0, from)));
}

/** The character offset where paragraph `index` starts. */
export function paragraphStart(story: StoryText, index: number): number {
  const paragraphs = paragraphsOf(story);
  let at = 0;
  for (let i = 0; i < index && i < paragraphs.length; i++)
    at += paragraphs[i]!.length + 1;
  return at;
}
