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

// Extensions ADR 348 (C4) — what the editor gives `host.text`'s selection
// doors, and their pure half. Two offset spaces meet here. The text selection is in CONTENT
// offsets (UTF-8 bytes of the paragraph text, one synthetic "\n" between
// paragraphs: what the caret, `insertText` and `deleteRange` count), while
// the engine's story-range address (`setElementProperty` on a
// `storyRange`, `RequestGet` on `storyRange:`) counts CHARACTERS with no
// paragraph separator. Passing one as the other formats the wrong text
// from the second paragraph on, so every write converts here.

import type {
  TextCaret,
  TextPropertyWrite,
  TextSelection,
} from "@paged-media/plugin-api";

/**
 * The reader the editor injects to back `host.text.caret()` (C-9): a
 * synchronous read of the user's ACTIVE text caret from the editor's
 * text-editing/content-selection state (the caret lives in EDITOR
 * state, not the engine). The SDK adapter owns nothing here but the
 * pass-through + the honest no-backend default — `read()` answers the
 * caret in the engine text-op offset convention (`ContentSelection`
 * story-local offsets; see `TextCaret`), `null` when no caret is
 * active. The editor's backend also answers `null` for a
 * cell-qualified caret (cell-local offsets must not leak as
 * story-local — the documented v1 gap). When absent,
 * `host.text.caret()` is always `null` and `supports("text.caret@1")`
 * is false.
 */
export interface TextCaretBackend {
  read(): TextCaret | null;
}

/**
 * Extensions ADR 348 (C4) — the reader the editor injects to back
 * `host.text.selection()` / `onDidChangeSelection`: the user's text
 * selection in content offsets (`null` for none, and for a cell-qualified
 * one — the C-9 gap), and a change subscription. The SDK builds the
 * property reads and format writes on it over the document doors.
 */
export interface TextSelectionBackend {
  read(): TextSelection | null;
  subscribe(listener: () => void): () => void;
  /** Take the caret out of the text: `host.selection.set` selects as a
   *  click does, and a click leaves the text. */
  clear?(): void;
  /** Do `task` in turn with what is typed (`host.text.inTurn`); undefined
   *  when it is no longer wanted by then. */
  inTurn?<T>(task: () => Promise<T>): Promise<T | undefined>;
  /** The formatting the caret holds for the text typed next, which
   *  `host.text.properties` reads before the document's. */
  held?(): readonly Pick<TextPropertyWrite, "path" | "value">[];
  /** Hold, of `writes`, what is for the text typed next (a caret outside a
   *  word has no characters to format) and answer the writes that are left
   *  for the document. */
  hold?(
    writes: readonly TextPropertyWrite[],
  ): Promise<readonly TextPropertyWrite[]>;
}

/** The text of a story's paragraphs, in body order. */
export type ParagraphTexts = readonly string[];

/** The paragraph texts of a `StoryContent`-shaped value. */
export function paragraphTexts(content: {
  paragraphs: ReadonlyArray<{ runs: ReadonlyArray<{ text: string }> }>;
}): string[] {
  return content.paragraphs.map((p) => p.runs.map((r) => r.text).join(""));
}

const utf8 = new TextEncoder();

/** Characters (Unicode scalar values, as the engine counts) in `s`. */
function charCount(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** The characters of `s` whose UTF-8 encoding fits in `bytes` bytes (a
 *  byte inside a character counts that character as not reached). */
function charsInBytes(s: string, bytes: number): number {
  let used = 0;
  let n = 0;
  for (const ch of s) {
    const w = utf8.encode(ch).length;
    if (used + w > bytes) break;
    used += w;
    n++;
  }
  return n;
}

/** A content offset as a story character offset (the engine's
 *  `content_offset_to_char`, mirrored). */
export function contentToChar(paras: ParagraphTexts, offset: number): number {
  let consumed = 0;
  let chars = 0;
  for (let i = 0; i < paras.length; i++) {
    if (i > 0) {
      if (offset <= consumed) return chars;
      consumed += 1;
    }
    const text = paras[i]!;
    const len = utf8.encode(text).length;
    if (offset <= consumed + len)
      return chars + charsInBytes(text, offset - consumed);
    consumed += len;
    chars += charCount(text);
  }
  return chars;
}

/** A story character offset as a content offset: the inverse of
 *  {@link contentToChar} (the engine's `char_to_content_offset`). A
 *  character at a paragraph's end is that paragraph's end, not the next
 *  one's start. */
export function charToContent(paras: ParagraphTexts, at: number): number {
  let consumed = 0;
  let chars = 0;
  for (let i = 0; i < paras.length; i++) {
    if (i > 0) consumed += 1;
    const text = paras[i]!;
    const n = charCount(text);
    if (at <= chars + n) {
      const head = [...text].slice(0, Math.max(0, at - chars)).join("");
      return consumed + utf8.encode(head).length;
    }
    consumed += utf8.encode(text).length;
    chars += n;
  }
  return consumed;
}

/** The paragraph spans in character space: `[start, end)` per paragraph. */
export function paragraphSpans(paras: ParagraphTexts): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let at = 0;
  for (const p of paras) {
    const n = charCount(p);
    out.push([at, at + n]);
    at += n;
  }
  return out;
}

/** The paragraph a CONTENT offset stands in (the caret's paragraph). */
export function paragraphAtContent(
  paras: ParagraphTexts,
  offset: number,
): number {
  let consumed = 0;
  for (let i = 0; i < paras.length; i++) {
    const len = utf8.encode(paras[i]!).length;
    if (offset <= consumed + len) return i;
    consumed += len + 1;
  }
  return Math.max(0, paras.length - 1);
}

const WORD_SEGMENTER: Intl.Segmenter | null =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

/**
 * The word around a collapsed caret, in character space, or null when the
 * caret stands between words (a space, a paragraph edge with nothing
 * word-like next to it). Word formats the whole word when B is pressed
 * with the caret inside one; at a word's end it formats that word.
 */
export function wordAroundCaret(
  paras: ParagraphTexts,
  contentOffset: number,
): [number, number] | null {
  const pi = paragraphAtContent(paras, contentOffset);
  const text = paras[pi] ?? "";
  const spans = paragraphSpans(paras);
  const base = spans[pi]?.[0] ?? 0;
  const local = contentToChar(paras, contentOffset) - base;
  // Segment by UTF-16 index, report in characters.
  const chars = [...text];
  const segments: Array<{ start: number; end: number; word: boolean }> = [];
  if (WORD_SEGMENTER) {
    for (const s of WORD_SEGMENTER.segment(text)) {
      const start = charCount(text.slice(0, s.index));
      segments.push({
        start,
        end: start + charCount(s.segment),
        word: s.isWordLike === true,
      });
    }
  } else {
    let i = 0;
    while (i < chars.length) {
      const word = /[\p{L}\p{N}_]/u.test(chars[i]!);
      let j = i + 1;
      while (j < chars.length && /[\p{L}\p{N}_]/u.test(chars[j]!) === word) j++;
      segments.push({ start: i, end: j, word });
      i = j;
    }
  }
  const hit =
    segments.find((s) => s.word && s.start < local && local < s.end) ??
    segments.find((s) => s.word && s.end === local) ??
    segments.find((s) => s.word && s.start === local);
  return hit ? [base + hit.start, base + hit.end] : null;
}

/** A story range's text, as core's `content` read answers it (engine
 *  `story_text`): characters `[start, end)` of the story, paragraph breaks
 *  counting none, with a "\n" wherever the range crosses into the next
 *  paragraph; an empty paragraph strictly inside the range is a line of its
 *  own. Without a range, the whole story. Extensions ADR 1115. */
export function storyRangeText(
  paras: ParagraphTexts,
  range?: { start: number; end: number },
): string {
  if (!range) return paras.join("\n");
  const { start, end } = range;
  const pieces: string[] = [];
  let offset = 0;
  for (const text of paras) {
    const chars = [...text];
    const p0 = offset;
    const p1 = offset + chars.length;
    offset = p1;
    const lo = Math.max(start, p0);
    const hi = Math.min(end, p1);
    const inside = chars.length === 0 ? start < p0 && p0 < end : lo < hi;
    if (inside) pieces.push(chars.slice(lo - p0, hi - p0).join(""));
  }
  return pieces.join("\n");
}

/** A story range in the text operations' space (`deleteRange`,
 *  `insertText`: UTF-8 bytes and one per paragraph break), as core writes a
 *  story range's `content` (engine `content_span_in`). A range that starts
 *  at a paragraph's end starts at the next paragraph's first character; a
 *  caret that names its paragraph stands in that paragraph. Without a
 *  range, the whole story. Extensions ADR 1115. */
export function storyRangeContentSpan(
  paras: ParagraphTexts,
  range?: { start: number; end: number; paragraph?: number },
): [number, number] {
  const chars = paras.flatMap((p) => [...p]);
  const len = chars.length;
  if (range && range.start === range.end && range.paragraph !== undefined) {
    const at = caretInParagraph(paras, range.start, range.paragraph);
    if (at !== null) return [at, at];
  }
  const endOf = (c: number) => charToContent(paras, Math.min(c, len));
  const startOf = (c: number) => {
    const ch = chars[c];
    return ch === undefined ? endOf(c) : endOf(c + 1) - utf8.encode(ch).length;
  };
  return range
    ? [startOf(Math.min(range.start, len)), endOf(range.end)]
    : [startOf(0), endOf(len)];
}

/** The content offset of story character `at` inside paragraph `p`; null
 *  when that paragraph does not hold it (engine `caret_in`). */
function caretInParagraph(
  paras: ParagraphTexts,
  at: number,
  p: number,
): number | null {
  let chars = 0;
  let content = 0;
  for (let i = 0; i < paras.length; i++) {
    if (i > 0) content += 1;
    const text = paras[i]!;
    const n = charCount(text);
    if (i === p) {
      if (at < chars || at > chars + n) return null;
      const head = [...text].slice(0, at - chars).join("");
      return content + utf8.encode(head).length;
    }
    chars += n;
    content += utf8.encode(text).length;
  }
  return null;
}
