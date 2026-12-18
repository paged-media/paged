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

// What Lists reads of a story (the brief's 17.01 and 17.10): its paragraphs'
// text and, for each, the list it counts in and the label the composer sets
// (protocol 92's `numbering` lookup, engine ADR 1390). A draft's numbers are
// read the same way from a SECOND engine holding a copy of the document with
// the draft applied (`previewNumbering`), so a preview is the engine's own
// numbering, never one the editor works out; the open document is not
// touched.

import { useEffect, useState } from "react";

import type {
  CanvasClient,
  ContentSelection,
  Mutation,
  PageSummary,
  ParagraphNumbering,
  StorySummary,
  WorkerToMain,
} from "@paged-media/client";
import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";
import {
  useCanvasClient,
  useEditorScope,
  type EditorScope,
} from "@paged-media/shell";

import { hasSideEngine, openSideDocument } from "../../compare/side-engine";
import { useEngineRead } from "../../document/use-engine-read";

/** A story's paragraphs and their numbering, as the engine has them. */
export interface StoryLists {
  storyId: string;
  /** Each paragraph's text, in body order. */
  texts: string[];
  /** Each paragraph's numbering, by paragraph index. */
  numbering: ParagraphNumbering[];
}

async function storyTexts(
  client: Pick<CanvasClient, "send">,
  storyId: string,
): Promise<string[]> {
  const reply: WorkerToMain = await client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  });
  if (reply.kind !== "storyContentResult" || !reply.payload.content)
    throw new Error(`the story ${storyId} could not be read`);
  return paragraphTexts(reply.payload.content);
}

async function numberingOf(
  client: Pick<CanvasClient, "lookup">,
  storyId: string,
): Promise<ParagraphNumbering[]> {
  const reply = await client.lookup({ kind: "numbering", storyId });
  if (reply.kind !== "numbering")
    throw new Error(`unexpected lookup answer ${reply.kind}`);
  return reply.answer;
}

/** Read one story's paragraphs and numbering. */
export async function readStoryLists(
  client: Pick<CanvasClient, "send" | "lookup">,
  storyId: string,
): Promise<StoryLists> {
  const [texts, numbering] = await Promise.all([
    storyTexts(client, storyId),
    numberingOf(client, storyId),
  ]);
  return { storyId, texts, numbering };
}

/** The story's lists, following the document; null story asks nothing. */
export function useStoryLists(storyId: string | null) {
  return useEngineRead(storyId, (c) => readStoryLists(c, storyId!));
}

/** The paragraphs a content selection touches, `[first, last]` by index
 *  (a caret: its paragraph). */
export function selectedParagraphs(
  texts: readonly string[],
  sel: Pick<ContentSelection, "start" | "end">,
): [number, number] {
  const utf8 = new TextEncoder();
  const lo = Math.min(sel.start, sel.end);
  const hi = Math.max(sel.start, sel.end);
  let at = 0;
  let first = -1;
  let last = -1;
  for (let i = 0; i < texts.length; i++) {
    const end = at + utf8.encode(texts[i]!).length;
    // A paragraph is touched when the range meets it; a range that ends
    // at the very start of a paragraph does not reach into it.
    const touched = lo === hi ? lo >= at && lo <= end : lo <= end && hi > at;
    if (touched) {
      if (first < 0) first = i;
      last = i;
    }
    at = end + 1;
  }
  if (first < 0) return [texts.length - 1, texts.length - 1];
  return [first, last];
}

/** Each paragraph's first story character (no separators). */
export function paragraphStarts(texts: readonly string[]): number[] {
  const out: number[] = [];
  let at = 0;
  for (const t of texts) {
    out.push(at);
    at += [...t].length;
  }
  return out;
}

/** The story characters of a content selection. */
export function selectionChars(
  texts: readonly string[],
  sel: Pick<ContentSelection, "start" | "end">,
): [number, number] {
  return [
    contentToChar(texts, Math.min(sel.start, sel.end)),
    contentToChar(texts, Math.max(sel.start, sel.end)),
  ];
}

/** The leading number of a label ("10.\t" → 10); null for none. */
export function labelNumber(label: string | null): number | null {
  const m = label ? /^\s*(\d+)/.exec(label) : null;
  return m ? Number(m[1]) : null;
}

/** A label as a list shows it: no trailing tab or space. */
export function shownLabel(label: string | null): string {
  return (label ?? "").replace(/[\t\s]+$/u, "");
}

/** What a preview read: each asked story's numbering with the draft
 *  applied; `null` when this editor has no second engine. */
export type NumberingPreview = Map<string, ParagraphNumbering[]> | null;

/**
 * Apply `mutation` to a copy of the open document in a second engine and
 * read the numbering of `storyIds` there. The open document, its history
 * and its selection are not touched. Throws when the engine refuses the
 * draft (its words).
 */
export async function previewNumbering(
  scope: EditorScope,
  client: Pick<CanvasClient, "exportPaged">,
  mutation: Mutation,
  storyIds: readonly string[],
): Promise<NumberingPreview> {
  if (!hasSideEngine(scope)) return null;
  const side = await openSideDocument(scope, await client.exportPaged());
  if (!side) return null;
  try {
    const reply = await side.client.mutate(mutation);
    if (reply.kind !== "mutationApplied") {
      const error = (reply.payload as { error?: unknown } | undefined)?.error;
      throw new Error(
        typeof error === "string" ? error : JSON.stringify(error ?? reply.kind),
      );
    }
    const out = new Map<string, ParagraphNumbering[]>();
    for (const id of storyIds) out.set(id, await numberingOf(side.client, id));
    return out;
  } finally {
    side.dispose();
  }
}

/** A draft's numbers as the preview reads them. */
export interface PreviewRead {
  state: "idle" | "checking" | "ready" | "unavailable" | "failed";
  /** Each asked story's numbering with the draft applied (`ready`). */
  numbering: Map<string, ParagraphNumbering[]> | null;
  /** The engine's words when it refused the draft (`failed`). */
  reason: string | null;
}

/** The numbering of `storyIds` with `mutation` applied, read from a copy
 *  of the document in a second engine (debounced, so a burst of edits
 *  reads once); idle with no mutation. */
export function useNumberingPreview(
  storyIds: readonly string[],
  mutation: Mutation | null,
): PreviewRead {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const key =
    mutation && storyIds.length > 0 ? JSON.stringify([storyIds, mutation]) : "";
  const [read, setRead] = useState<{
    key: string;
    preview: NumberingPreview | undefined;
    reason: string | null;
  }>({ key: "", preview: undefined, reason: null });
  useEffect(() => {
    if (!key) return;
    const [stories, draft] = JSON.parse(key) as [string[], Mutation];
    let live = true;
    const timer = setTimeout(() => {
      void previewNumbering(scope, client, draft, stories)
        .then((preview) => {
          if (live) setRead({ key, preview, reason: null });
        })
        .catch((err: unknown) => {
          if (live)
            setRead({
              key,
              preview: undefined,
              reason: err instanceof Error ? err.message : String(err),
            });
        });
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [scope, client, key]);
  if (!key) return { state: "idle", numbering: null, reason: null };
  if (read.key !== key)
    return { state: "checking", numbering: null, reason: null };
  if (read.reason !== null)
    return { state: "failed", numbering: null, reason: read.reason };
  if (!read.preview)
    return { state: "unavailable", numbering: null, reason: null };
  return { state: "ready", numbering: read.preview, reason: null };
}

/** A label as a table cell shows it: "4.\t" → "4", "iv)" → "iv". */
export function bareLabel(label: string | null): string {
  return (label ?? "").replace(/[\s.)\]:]+$/u, "");
}

/** The stories of the document and each one's numbering. */
export interface DocumentLists {
  stories: StorySummary[];
  pages: PageSummary[];
  numbering: Map<string, ParagraphNumbering[]>;
}

/** Read every story's numbering (and the pages, to name them). */
export async function readDocumentLists(
  client: Pick<CanvasClient, "collection" | "lookup">,
): Promise<DocumentLists> {
  const [stories, pages] = await Promise.all([
    client.collection("stories") as Promise<StorySummary[]>,
    client.collection("pages") as Promise<PageSummary[]>,
  ]);
  const numbering = new Map<string, ParagraphNumbering[]>();
  for (const s of stories)
    numbering.set(s.selfId, await numberingOf(client, s.selfId));
  return { stories, pages, numbering };
}

/** The document's lists, following the document. */
export function useDocumentLists(on: boolean) {
  return useEngineRead(on ? "lists" : null, (c) => readDocumentLists(c));
}

/** One story's part of a named list: where its numbers start and end. */
export interface ListStoryRow {
  storyId: string;
  /** The story's opening words. */
  excerpt: string;
  first: string;
  last: string;
  /** The story's numbers carry on from an earlier story (the list
   *  continues across stories). The engine's `numbering` lookup counts a
   *  story alone (engine ADR 1390), so `first` and `last` are not the
   *  printed numbers then, and are not shown. */
  carried: boolean;
  pages: string[];
}

/** The stories whose paragraphs count in `listId`, in document order,
 *  with the first and last number of each (from `numbering`, the
 *  document's or a draft's); `continues`: the list (or its draft)
 *  continues across stories. */
export function listStoryRows(
  doc: DocumentLists,
  listId: string,
  continues: boolean,
  numbering: Map<string, ParagraphNumbering[]> = doc.numbering,
): ListStoryRow[] {
  const rows: ListStoryRow[] = [];
  for (const s of doc.stories) {
    const items = (
      numbering.get(s.selfId) ??
      doc.numbering.get(s.selfId) ??
      []
    ).filter((n) => n.list === listId && n.label !== null);
    if (items.length === 0) continue;
    rows.push({
      storyId: s.selfId,
      excerpt: s.excerpt ?? s.selfId,
      first: bareLabel(items[0]!.label),
      last: bareLabel(items.at(-1)!.label),
      carried: continues && rows.length > 0,
      pages: s.pages ?? [],
    });
  }
  return rows;
}

/** The pages a list's stories are on, as "8–11" (first to last by page
 *  order) or one page's name; empty when none is placed. */
export function pageSpan(
  doc: DocumentLists,
  rows: readonly ListStoryRow[],
): string {
  const ids = new Set(rows.flatMap((r) => r.pages));
  const pages = doc.pages
    .filter((p) => ids.has(p.selfId))
    .sort((a, b) => a.index - b.index);
  if (pages.length === 0) return "";
  const name = (p: PageSummary) => p.name ?? String(p.index + 1);
  return pages.length === 1
    ? name(pages[0]!)
    : `${name(pages[0]!)}–${name(pages.at(-1)!)}`;
}
