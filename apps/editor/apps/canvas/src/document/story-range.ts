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

// The editor's one conversion of a text selection to the story range the
// engine reads and writes (the shell's `state/story-range.tsx` says why
// they differ). The shell's hooks get it through `<PagedShell
// storyRanges>`; a command or a handler outside React calls
// `storyRangeOf` itself. The maths is plugin-sdk's; the story's paragraph
// texts are read once per story and document revision, and every caller
// at that revision shares the read.

import type { CanvasClient, ContentSelection } from "@paged-media/client";
import {
  charToContent,
  contentToChar,
  fromElementId,
  paragraphTexts,
} from "@paged-media/plugin-sdk";
import type { StoryRangeId, StoryRangeResolver } from "@paged-media/shell";

import { rawClient } from "../ui/typing-coalescer";

/** A story's paragraph texts, in body order. */
type ParagraphTexts = readonly string[];

/** One story's paragraph texts, read at a document revision; `value` once
 *  the read has answered. */
interface TextsRead {
  at: string;
  texts: Promise<ParagraphTexts | null>;
  value?: ParagraphTexts | null;
}

// Per editor by construction: keyed by the editor's engine client, one
// read per story (the newest revision's), dropped with the client.
const textsReads = new WeakMap<object, Map<string, TextsRead>>();

/** The open document's revision as a key; null when the client keeps none
 *  (then nothing is kept: every call reads). */
function revisionOf(client: CanvasClient): string | null {
  const r = client.documentRevision;
  return r ? `${r.docId}#${r.revision}` : null;
}

async function readTexts(
  client: Pick<CanvasClient, "send">,
  storyId: string,
): Promise<ParagraphTexts | null> {
  try {
    const reply = await client.send({
      kind: "requestStoryContent",
      payload: { storyId },
    });
    return reply.kind === "storyContentResult" && reply.payload.content
      ? paragraphTexts(reply.payload.content)
      : null;
  } catch {
    // The story went or the engine did not answer: no range.
    return null;
  }
}

/** The paragraph texts of `storyId` at the open revision; null when the
 *  story cannot be read. */
export function storyParagraphTexts(
  client: CanvasClient,
  storyId: string,
): Promise<ParagraphTexts | null> {
  const at = revisionOf(client);
  if (at === null) return readTexts(client, storyId);
  const key = rawClient(client);
  let byStory = textsReads.get(key);
  if (!byStory) {
    byStory = new Map();
    textsReads.set(key, byStory);
  }
  const kept = byStory.get(storyId);
  if (kept?.at === at) return kept.texts;
  const read: TextsRead = { at, texts: readTexts(client, storyId) };
  void read.texts.then((value) => {
    read.value = value;
  });
  byStory.set(storyId, read);
  return read.texts;
}

/** The paragraph a caret at content `offset` stands in. Its character
 *  `c` is the end of the first paragraph that reaches `c`; the caret is
 *  one paragraph further for each paragraph break it stands past that end
 *  (an empty paragraph, or the start of the next one): what
 *  `charToContent` gives back for `c` measures it. */
function caretParagraph(paras: ParagraphTexts, offset: number): number {
  const c = contentToChar(paras, offset);
  let first = 0;
  let chars = 0;
  for (; first < paras.length - 1; first++) {
    chars += [...paras[first]!].length;
    if (c <= chars) break;
  }
  const past = Math.max(0, offset - charToContent(paras, c));
  return Math.max(0, Math.min(paras.length - 1, first + past));
}

/** The story range `selection` covers in a story of `paras`: its ends in
 *  characters, in order, and for a caret the paragraph it stands in (at a
 *  paragraph's end the character offset is also the next one's start). */
export function storyRangeIn(
  paras: ParagraphTexts,
  selection: Pick<ContentSelection, "storyId" | "start" | "end">,
): StoryRangeId {
  const lo = Math.min(selection.start, selection.end);
  const hi = Math.max(selection.start, selection.end);
  return {
    kind: "storyRange",
    id: {
      story_id: selection.storyId,
      start: contentToChar(paras, lo),
      end: contentToChar(paras, hi),
      ...(lo === hi ? { paragraph: caretParagraph(paras, lo) } : {}),
    },
  };
}

/** The story range of a table cell's own text: its offsets as they are
 *  (`storyRangeOf`). */
function cellRange(selection: ContentSelection): StoryRangeId {
  return {
    kind: "storyRange",
    id: {
      story_id: selection.storyId,
      start: Math.min(selection.start, selection.end),
      end: Math.max(selection.start, selection.end),
      cell: selection.cell!,
    },
  };
}

/**
 * The story range a text selection covers, in story characters; null when
 * the story cannot be read. A table cell's own text is addressed by its
 * cell with its offsets as they are: the story's content read carries no
 * cell text, so they are exact for a cell's first paragraph of ASCII text
 * only. `fresh` reads the story again, after every write sent before it,
 * where the revision may not have caught up with them yet (typing).
 */
export async function storyRangeOf(
  client: CanvasClient,
  selection: ContentSelection,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<StoryRangeId | null> {
  if (selection.cell) return cellRange(selection);
  const paras = await (fresh
    ? readTexts(client, selection.storyId)
    : storyParagraphTexts(client, selection.storyId));
  return paras ? storyRangeIn(paras, selection) : null;
}

/** `storyRangeOf`'s answer when it needs no read: the story's texts at
 *  the open revision have answered already. `undefined` otherwise. */
export function peekStoryRange(
  client: CanvasClient,
  selection: ContentSelection,
): StoryRangeId | null | undefined {
  if (selection.cell) return cellRange(selection);
  const at = revisionOf(client);
  if (at === null) return undefined;
  const kept = textsReads.get(rawClient(client))?.get(selection.storyId);
  if (kept?.at !== at || kept.value === undefined) return undefined;
  return kept.value ? storyRangeIn(kept.value, selection) : null;
}

/** The editor's story ranges, as `<PagedShell storyRanges>` takes them. */
export const storyRanges: StoryRangeResolver = {
  resolve: (client, selection) => storyRangeOf(client, selection),
  peek: peekStoryRange,
};

/** A story range as the engine's address: `storyRange:<story>@<a>..<b>`,
 *  a caret's paragraph as `#<paragraph>` (the address grammar's paragraph
 *  part, extensions ADR 1115). Null for none, and for a table cell's own
 *  text: this address's callers (styles, X-Ray, tabs, search) read and
 *  write a story's body, as before; a schema field reaches a cell's text
 *  through the object model, whose grammar has the cell part. */
export function storyRangeAddress(range: StoryRangeId | null): string | null {
  return range && !range.id.cell ? fromElementId(range) : null;
}

/** The address of `count` characters typed at the caret `at` (a caret's
 *  story range, `storyRangeOf`): in the story's body, or in the table cell
 *  whose own text `at` is in (09.21: a held character style goes on what
 *  is typed in a cell too). Null for none typed. */
export function typedTextAddress(
  at: StoryRangeId,
  count: number,
): string | null {
  if (count <= 0) return null;
  const { story_id, start, cell } = at.id;
  return fromElementId({
    kind: "storyRange",
    id: { story_id, start, end: start + count, ...(cell ? { cell } : {}) },
  });
}
