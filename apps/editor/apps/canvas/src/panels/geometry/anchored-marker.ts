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

// Where an anchored object stands in its text (Direct Layout 18.02), and
// the two offset spaces the Anchor panel moves between.
//
// The marker is read from paged's object model (engine ADR 1348): a text's
// `anchoredFrames` are the frames whose anchor stands in it, so the story
// that lists the frame holds its marker and a range from the story's start
// that lists it reaches past it. One script narrows that range to the
// character, in one round trip; it writes nothing.
//
// The anchor's offset is a CONTIGUOUS story character (no break between
// paragraphs: `anchorFrame`'s and the object model's space). A text
// selection counts UTF-8 bytes with one break per paragraph boundary (the
// selection contract, engine `selection.rs`). `placeAt` and `caretAt`
// convert between them through the story's own text.

import type { CanvasClient, ElementId } from "@paged-media/client";

import { readStoryText, excerptOf } from "../../ui/story-text";
import { paragraphsOf } from "../inspector/info-readouts";

/** An anchor's place: its story and contiguous character offset. */
export interface AnchorMarker {
  storyId: string;
  offset: number;
}

/** What the panel says of a place in a story. */
export interface MarkerPlace extends AnchorMarker {
  /** The story's opening words (its name in the panel). */
  story: string;
  /** 0-based paragraph the place is in. */
  paragraph: number;
  /** The words just before the place in its paragraph ("" at its start). */
  before: string;
  /** The place as a text selection's offset (UTF-8 bytes, a break per
   *  paragraph boundary): where Go to anchor puts the caret. */
  caret: number;
}

/** An element's object-model address (`rectangle:u12`). */
export const addressOf = (id: ElementId): string => `${id.kind}:${id.id}`;

/** A story id as an address segment (`%` and `@` escaped, as the engine
 *  spells them). */
function seg(id: string): string {
  return id.replace(/[%@]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
}

function markerScript(target: string, storyIds: readonly string[]): string {
  return `(() => {
  const target = ${JSON.stringify(target)};
  const has = (a) => {
    const raw = paged.textObjects(a, "anchoredFrames");
    const l = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(l) && l.indexOf(target) >= 0;
  };
  for (const id of ${JSON.stringify(storyIds.map(seg))}) {
    if (!has("story:" + id)) continue;
    const upTo = (n) => has("storyRange:" + id + "@0.." + n);
    let hi = 1;
    while (!upTo(hi)) hi *= 2;
    let lo = hi > 1 ? hi / 2 : 0;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (upTo(mid)) hi = mid; else lo = mid;
    }
    console.log(JSON.stringify({ storyId: id, offset: lo }));
    return;
  }
  console.log("null");
})();`;
}

/** The story and character an anchored frame's marker stands at; null
 *  when no story's text holds it (a frame on a page, or one in a table
 *  cell, whose text the object model does not list). Throws when the
 *  engine cannot be asked. */
export async function findAnchorMarker(
  client: Pick<CanvasClient, "collection" | "executeScript">,
  frame: ElementId,
): Promise<AnchorMarker | null> {
  const stories = (await client.collection("stories")) as ReadonlyArray<{
    selfId: string;
  }>;
  const ids = stories.map((s) => s.selfId);
  const reply = await client.executeScript(markerScript(addressOf(frame), ids));
  if (reply.error) throw new Error(reply.error);
  // console.log lines come back as `[log] <text>`.
  const last = (reply.output.at(-1) ?? "null").replace(/^\[log\]\s*/, "");
  const found = JSON.parse(last) as AnchorMarker | null;
  if (!found) return null;
  // The script answered the escaped segment; give back the story's id.
  const storyId = ids.find((id) => seg(id) === found.storyId) ?? found.storyId;
  return { storyId, offset: found.offset };
}

const encoder = new TextEncoder();
const bytes = (s: string) => encoder.encode(s).length;
const chars = (s: string) => [...s].length;

/** The words before character `at` of `text`: the last few, cut. */
function wordsBefore(text: string, at: number): string {
  const head = [...text].slice(0, at).join("").replace(/\s+/g, " ").trim();
  if (head === "") return "";
  const words = head.split(" ");
  const tail = words.slice(-3).join(" ");
  return words.length > 3 ? `…${excerptOf(tail, 32)}` : excerptOf(tail, 32);
}

/** `marker` described through its story's text; null when the story
 *  cannot be read. */
export async function placeAt(
  client: Pick<CanvasClient, "send">,
  marker: AnchorMarker,
): Promise<MarkerPlace | null> {
  const story = await readStoryText(client, marker.storyId);
  if (!story) return null;
  const paragraphs = paragraphsOf(story);
  let base = 0;
  let caret = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const text = paragraphs[i]!;
    const n = chars(text);
    const last = i === paragraphs.length - 1;
    if (marker.offset < base + n || last) {
      const within = Math.max(0, Math.min(n, marker.offset - base));
      return {
        ...marker,
        story: excerptOf(paragraphs.join(" "), 28),
        paragraph: i,
        before: wordsBefore(text, within),
        caret: caret + bytes([...text].slice(0, within).join("")),
      };
    }
    base += n;
    caret += bytes(text) + 1;
  }
  return null;
}

/** The anchor offset (contiguous characters, and its paragraph) of a text
 *  selection's caret `byteOffset` in `storyId`, with the place it names;
 *  null when the story cannot be read. */
export async function caretAt(
  client: Pick<CanvasClient, "send">,
  storyId: string,
  byteOffset: number,
): Promise<MarkerPlace | null> {
  const story = await readStoryText(client, storyId);
  if (!story) return null;
  const paragraphs = paragraphsOf(story);
  let base = 0;
  let caret = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const text = paragraphs[i]!;
    const size = bytes(text);
    const last = i === paragraphs.length - 1;
    if (byteOffset <= caret + size || last) {
      const local = Math.max(0, Math.min(size, byteOffset - caret));
      const head = new TextDecoder().decode(
        encoder.encode(text).slice(0, local),
      );
      const within = chars(head);
      return {
        storyId,
        offset: base + within,
        story: excerptOf(paragraphs.join(" "), 28),
        paragraph: i,
        before: wordsBefore(text, within),
        caret: caret + bytes(head),
      };
    }
    base += chars(text);
    caret += size + 1;
  }
  return null;
}
