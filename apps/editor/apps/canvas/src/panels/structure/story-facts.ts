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

// What the Stories panel says of each story (Direct Layout 15.02, and the
// host side of the doc module's Story map, 26.06): its opening words, the
// frames it runs through in reading order with each frame's page, the
// pages it crosses, and how many words run past its last frame.
//
// The engine's `StorySummary` carries the counts and the overset flag;
// the rest is read here per document revision, from what the engine
// already answers: each story's frame chain (`requestFrameChain`), the
// frames' pages (one `requestElementGeometry` for all of them), the text
// (`requestStoryContent`) and, for an overset story, where the text not
// placed starts (Explain's flow facts, `oversetFrom`). The text and the
// overset are read again only for a story whose summary changed; the
// chains and pages, cheap, every time. When the summary carries the
// opening words, frames and pages itself (EN-2), these reads go.

import { useEffect, useRef, useState } from "react";

import { useCanvasClient } from "@paged-media/shell";
import type {
  CanvasClient,
  ElementId,
  PageSummary,
  StorySummary,
} from "@paged-media/client";

import {
  excerptOf,
  plainText,
  readStoryText,
  wordsFrom,
} from "../../ui/story-text";

/** One frame of a story's thread. */
export interface StoryFrame {
  frameId: string;
  /** 1-based page number, null on the pasteboard or unknown. */
  page: number | null;
  /** The page's printed folio, else its number. */
  folio: string | null;
  /** The frame the text continues in, null for the last. */
  next: string | null;
}

/** What a row knows of its story beyond the summary. */
export interface StoryFacts {
  storyId: string;
  /** The story's text, one line per paragraph; null until read. */
  text: string | null;
  /** Its first words ("" when it is empty); null until read. */
  excerpt: string | null;
  /** The frames in reading order ([] for an unplaced story). */
  frames: StoryFrame[];
  /** The pages it crosses in reading order, without repeats. */
  pages: number[];
  /** Words past the last frame: 0 when it fits; null while unknown. */
  oversetWords: number | null;
  /** The first character not placed (the overflow's start), when known. */
  oversetFrom: number | null;
  /** The summary these facts were read for (`summaryKey`): a newer one
   *  makes the overset words stale until the next read lands. */
  readFor: string;
}

/** "6–9", "6", "iv–vii": the first and last page a story crosses. */
export function pageRange(
  pages: readonly number[],
  folio: (page: number) => string,
): string | null {
  if (pages.length === 0) return null;
  const first = Math.min(...pages);
  const last = Math.max(...pages);
  return first === last ? folio(first) : `${folio(first)}–${folio(last)}`;
}

/** A summary's fingerprint: what makes its text and overset worth reading
 *  again. */
export const summaryKey = (s: StorySummary): string =>
  JSON.stringify([
    s.characterCount,
    s.paragraphCount,
    s.overset ?? false,
    s.oversetAt ?? null,
  ]);

interface Held {
  key: string;
  text: string | null;
  oversetFrom: number | null;
  oversetWords: number | null;
  /** The chain the overset was read against (a relink changes it). */
  chain: string;
}

/** Read the facts of `stories`, reusing what `held` already knows of a
 *  story whose summary and chain did not change. */
export async function readStoryFacts(
  client: Pick<
    CanvasClient,
    "send" | "frameChain" | "elementGeometry" | "explain"
  >,
  stories: readonly StorySummary[],
  pages: readonly PageSummary[],
  held: Map<string, Held>,
): Promise<{ facts: Map<string, StoryFacts>; held: Map<string, Held> }> {
  const chains = await Promise.all(
    stories.map((s) => client.frameChain(s.selfId).catch(() => [])),
  );
  const frameIds = chains.flatMap((c) => c.map((l) => l.frameId));
  const geometry =
    frameIds.length > 0
      ? await client
          .elementGeometry(
            frameIds.map((id) => ({ kind: "textFrame", id }) as ElementId),
          )
          .catch(() => [])
      : [];
  const byPageId = new Map(pages.map((p) => [p.selfId, p]));
  const pageOf = new Map<string, PageSummary>();
  for (const g of geometry) {
    const page = g.pageId ? byPageId.get(g.pageId) : undefined;
    if (page) pageOf.set(String((g.id as { id?: unknown }).id), page);
  }
  const nextHeld = new Map<string, Held>();
  const facts = new Map<string, StoryFacts>();
  await Promise.all(
    stories.map(async (s, i) => {
      const chain = chains[i] ?? [];
      const chainKey = chain.map((l) => l.frameId).join(",");
      const key = summaryKey(s);
      const before = held.get(s.selfId);
      const fresh = before && before.key === key && before.chain === chainKey;
      let text = fresh ? before.text : null;
      if (!fresh) {
        const read = await readStoryText(client, s.selfId);
        text = read ? plainText(read) : null;
      }
      let oversetFrom = fresh ? before.oversetFrom : null;
      let oversetWords = fresh ? before.oversetWords : s.overset ? null : 0;
      const last = chain[chain.length - 1];
      if (!fresh && s.overset && last) {
        const x = await client
          // The flow facts come with the whole explanation (not with
          // the overview).
          .explain({ kind: "textFrame", id: last.frameId } as ElementId, {
            aspect: "all",
          })
          .catch(() => null);
        oversetFrom = x?.flow?.oversetFrom ?? null;
        oversetWords =
          oversetFrom !== null && text !== null
            ? wordsFrom(text, oversetFrom)
            : null;
      }
      nextHeld.set(s.selfId, {
        key,
        text,
        oversetFrom,
        oversetWords,
        chain: chainKey,
      });
      const frames = chain.map((l) => {
        const page = pageOf.get(l.frameId);
        return {
          frameId: l.frameId,
          page: page?.index ?? null,
          folio: page ? (page.name ?? String(page.index)) : null,
          next: l.next,
        };
      });
      const crossed: number[] = [];
      for (const f of frames)
        if (f.page !== null && !crossed.includes(f.page)) crossed.push(f.page);
      facts.set(s.selfId, {
        storyId: s.selfId,
        text,
        excerpt: text === null ? null : excerptOf(text),
        frames,
        pages: crossed,
        oversetWords: s.overset ? oversetWords : 0,
        oversetFrom: s.overset ? oversetFrom : null,
        readFor: key,
      });
    }),
  );
  return { facts, held: nextHeld };
}

/**
 * The facts of every story in `stories`, read again whenever the list is
 * (the stories collection is read again on every change to the document),
 * a burst of changes costing one read. Null until the first read lands.
 */
export function useStoryFacts(
  stories: readonly StorySummary[] | null,
  pages: readonly PageSummary[] | null,
): ReadonlyMap<string, StoryFacts> | null {
  const client = useCanvasClient();
  const [facts, setFacts] = useState<ReadonlyMap<string, StoryFacts> | null>(
    null,
  );
  const held = useRef(new Map<string, Held>());
  useEffect(() => {
    if (!stories || !pages) return;
    let live = true;
    const timer = setTimeout(() => {
      void readStoryFacts(client, stories, pages, held.current).then(
        (next) => {
          if (!live) return;
          held.current = next.held;
          setFacts(next.facts);
        },
        () => {},
      );
    }, 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, stories, pages]);
  return facts;
}
