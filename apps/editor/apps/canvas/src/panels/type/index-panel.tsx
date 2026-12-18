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

// References → Index (`paged.index`; the brief's 17.09). Two jobs, apart:
//
//   · MARK REFERENCE: a topic path, one field per level (Main topic,
//     Subtopic, up to four levels), each suggesting the document's topics,
//     over the selected phrase and the page it is on. Mark reference goes
//     through `insertReference` (@paged-media/helpers), the one
//     implementation the `paged.insert.indexEntry` command and paged.doc's
//     Mark Entry dialog use too. The reference is a marker in the text, so
//     its page number follows the text when the pages move.
//   · GENERATE: the engine writes the index into a story (core ADR 168),
//     replacing its text. A story whose text opens with the Index Title
//     paragraph is a generated index: the panel names its page and offers
//     to update it, so a second index is never made by accident. With
//     none, the index goes into the story with the text cursor.

import { useEffect, useId, useState } from "react";
import { MAX_INDEX_LEVELS, insertReference } from "@paged-media/helpers";
import {
  CockpitBtn,
  CockpitSection,
  ListRows,
  useCanvasClient,
  useCollectionRead,
  useContentSelection,
  useDocument,
  useEditorScope,
} from "@paged-media/shell";
import { LoadFailed, StatusLine } from "@paged-media/panel-kit";
import {
  onDocumentChange,
  type CanvasClient,
  type IndexTopicSummary,
} from "@paged-media/client";
import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";
import { defineMessages, useStrings } from "@paged-media/strings";

import { referenceDoorOf } from "../../commands/reference-commands";
import { pageDoorsOf } from "../../plugins/plugin-pages";

const M = defineMessages("app.indexPanel", {
  loading: "Loading index…",
  loadFailed: "The document's index topics could not be read.",
  empty: "No index topics in this document yet. Mark a reference to add one.",
  filter: "Filter topics",
  topics: "Topics",
  markSection: "Mark reference",
  selectedText: "Selected text",
  page: "Page",
  pageOf: "p. {page}",
  noCaret:
    "Select the words to index, or place the text cursor where the reference belongs.",
  mainTopic: "Main topic",
  subtopic: "Subtopic",
  level: "Level {level}",
  addLevel: "Add another level",
  referenceType: "Reference type",
  currentPage: "Current page",
  entryPreview: "Entry preview",
  markReference: "Mark reference",
  marked: "Marked under {topic}.",
  markFailed: "The reference was not marked: {reason}",
  generateSection: "Generate",
  existingIndex: "Generated index · p. {page}",
  existingIndexNoPage: "Generated index",
  moreIndexes:
    "{count, plural, one {This document has # generated index.} other {This document has # generated indexes.}}",
  updateNote: "Generate updates this index; no second index is made.",
  noIndexYet:
    "No generated index yet. It goes into the story with the text cursor, replacing that story's text.",
  placeCursor: "Place the text cursor in the story that will hold the index",
  generate: "Generate index",
  update: "Update index",
  viewIndex: "View index",
  generateFailed: "The index was not generated: {reason}",
});

/** The paragraph style of a generated index's title (core ADR 168). */
const INDEX_TITLE = "ParagraphStyle/$ID/Index Title";

type StoryContent = {
  paragraphs: ReadonlyArray<{ runs: ReadonlyArray<{ text: string }> }>;
};

/** The page name (folio) of `[storyId, offset]`, null when not laid out. */
async function folioOf(
  client: CanvasClient,
  storyId: string,
  offset: number,
): Promise<string | null> {
  const reply = (await client.send({
    kind: "requestCaretGeometry",
    payload: { selection: { storyId, start: offset, end: offset } },
  } as never)) as {
    kind: string;
    payload?: { caret?: { pageId: string } | null };
  };
  const pageId = reply.payload?.caret?.pageId;
  if (!pageId) return null;
  const pages = (await client.collection("pages")) as Array<{
    selfId: string;
    index: number;
    name?: string;
  }>;
  const page = pages.find((p) => p.selfId === pageId);
  return page ? (page.name ?? String(page.index + 1)) : null;
}

/** The page holding the first frame of `storyId`: its id and name. */
async function framePageOf(
  client: CanvasClient,
  storyId: string,
): Promise<{ pageId: string; folio: string } | null> {
  const chain = (await client.send({
    kind: "requestFrameChain",
    payload: { storyId },
  } as never)) as { payload?: { links?: Array<{ frameId: string }> } };
  const frameId = chain.payload?.links?.[0]?.frameId;
  if (!frameId) return null;
  const geometry = (await client.send({
    kind: "requestElementGeometry",
    payload: { ids: [frameId] },
  } as never)) as { payload?: { items?: Array<{ pageId?: string | null }> } };
  const pageId = geometry.payload?.items?.[0]?.pageId;
  if (!pageId) return null;
  const pages = (await client.collection("pages")) as Array<{
    selfId: string;
    index: number;
    name?: string;
  }>;
  const page = pages.find((p) => p.selfId === pageId);
  return page ? { pageId, folio: page.name ?? String(page.index + 1) } : null;
}

/** The stories that hold a generated index, with the page of the first
 *  one's first frame. */
async function generatedIndexes(
  client: CanvasClient,
): Promise<{ stories: string[]; folio: string | null }> {
  const reply = (await client.send({
    kind: "requestFindText",
    payload: {
      spec: { find: ".+", mode: "regex", paragraphStyle: INDEX_TITLE },
    },
  } as never)) as {
    kind: string;
    payload?: { hits?: Array<{ storyId: string }> };
  };
  const hits = reply.payload?.hits ?? [];
  const stories = [...new Set(hits.map((h) => h.storyId))];
  const first = stories[0];
  const place = first
    ? await framePageOf(client, first).catch(() => null)
    : null;
  return { stories, folio: place?.folio ?? null };
}

/** The selected words, in characters. */
async function phraseOf(
  client: CanvasClient,
  storyId: string,
  start: number,
  end: number,
): Promise<string> {
  const reply = (await client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  } as never)) as { kind: string; payload?: { content?: StoryContent } };
  const content = reply.payload?.content;
  if (!content) return "";
  const paras = paragraphTexts(content);
  const text = [...paras.join("")];
  return text
    .slice(contentToChar(paras, start), contentToChar(paras, end))
    .join("");
}

/** Counts a change of the document. */
function useDocumentTick(client: CanvasClient): number {
  const [tick, setTick] = useState(0);
  useEffect(
    () => onDocumentChange(client, () => setTick((n) => n + 1)),
    [client],
  );
  return tick;
}

interface Place {
  key: string;
  phrase: string;
  folio: string | null;
}

export function IndexPanel() {
  const strings = useStrings();
  const read = useCollectionRead<IndexTopicSummary>("indexTopics");
  const client = useCanvasClient();
  const scope = useEditorScope();
  const { handle } = useDocument();
  const { contentSelection } = useContentSelection();
  const tick = useDocumentTick(client);
  const listId = useId();
  const [levels, setLevels] = useState<string[]>(["", ""]);
  const [marked, setMarked] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [existing, setExisting] = useState<{
    stories: string[];
    folio: string | null;
  } | null>(null);

  // A story's body text, not a table cell's: the index is a story.
  const sel =
    contentSelection && !contentSelection.cell ? contentSelection : null;
  const selKey = sel ? `${sel.storyId}@${sel.start}..${sel.end}` : null;

  useEffect(() => {
    if (!selKey) return;
    const [storyId, span] = selKey.split("@") as [string, string];
    const [start, end] = span.split("..").map(Number) as [number, number];
    let cancelled = false;
    void Promise.all([
      start === end
        ? Promise.resolve("")
        : phraseOf(client, storyId, Math.min(start, end), Math.max(start, end)),
      folioOf(client, storyId, Math.min(start, end)),
    ]).then(
      ([phrase, folio]) => {
        if (!cancelled) setPlace({ key: selKey, phrase, folio });
      },
      () => {
        if (!cancelled) setPlace({ key: selKey, phrase: "", folio: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, selKey, tick]);

  useEffect(() => {
    let cancelled = false;
    void generatedIndexes(client).then(
      (found) => {
        if (!cancelled) setExisting(found);
      },
      () => {
        if (!cancelled) setExisting({ stories: [], folio: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, tick]);

  const here = place && place.key === selKey ? place : null;
  const topic = levels.map((l) => l.trim()).filter((l) => l.length > 0);
  const indexStory = existing?.stories[0] ?? null;
  const target = indexStory ?? sel?.storyId ?? null;

  const mark = async () => {
    setMarked(null);
    const door = referenceDoorOf({
      client,
      getSelection: () => contentSelection,
    });
    const out = await insertReference(door, { kind: "indexEntry", topic });
    setMarked(
      out.applied
        ? { ok: true, text: strings.t(M.marked, { topic: topic.join(" › ") }) }
        : {
            ok: false,
            text: strings.t(M.markFailed, { reason: out.error ?? "" }),
          },
    );
  };

  const generate = async () => {
    if (!target) return;
    setGenerateError(null);
    const reply = (await client
      .mutate({ op: "generateIndex", args: { storyId: target } })
      .catch((err: unknown) => ({
        kind: "failed",
        payload: { error: err instanceof Error ? err.message : String(err) },
      }))) as { kind: string; payload?: { error?: unknown } };
    if (reply.kind !== "mutationApplied")
      setGenerateError(
        strings.t(M.generateFailed, {
          reason:
            typeof reply.payload?.error === "string"
              ? reply.payload.error
              : JSON.stringify(reply.payload?.error ?? reply.kind),
        }),
      );
  };

  const viewIndex = async () => {
    if (!indexStory) return;
    const place = await framePageOf(client, indexStory).catch(() => null);
    if (place) await pageDoorsOf(scope).pages.goToPage(place.pageId, "page");
  };

  const topics = () => {
    if (read.error !== null)
      return (
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
        />
      );
    const items = read.items;
    if (items === null)
      return (
        <div className="p-3 text-xs text-muted-foreground">
          {strings.t(M.loading)}
        </div>
      );
    if (items.length === 0)
      return (
        <div className="p-3 text-xs text-muted-foreground" data-empty-index="">
          {strings.t(M.empty)}
        </div>
      );
    return (
      <div data-index-topic-list="">
        <ListRows
          label={strings.t(M.topics)}
          search={items.length > 8}
          searchPlaceholder={strings.t(M.filter)}
          rows={items.map((t) => ({
            key: t.selfId,
            icon: "panel-index",
            primary: t.name,
            secondary: t.sortOrder ?? undefined,
          }))}
        />
      </div>
    );
  };
  const names = [...new Set((read.items ?? []).map((t) => t.name))];
  const levelLabel = (i: number) =>
    i === 0
      ? strings.t(M.mainTopic)
      : i === 1
        ? strings.t(M.subtopic)
        : strings.t(M.level, { level: i + 1 });

  return (
    <div
      data-index-panel={
        read.error !== null
          ? "failed"
          : read.items === null
            ? "loading"
            : "ready"
      }
    >
      <CockpitSection title={strings.t(M.topics)}>{topics()}</CockpitSection>

      <CockpitSection title={strings.t(M.markSection)}>
        <div
          className="flex flex-col gap-1.5 pb-2 text-xs"
          data-index-entry-insert=""
        >
          {sel ? (
            <>
              {here?.phrase ? (
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted-foreground">
                    {strings.t(M.selectedText)}
                  </span>
                  <span data-index-phrase="">“{here.phrase}”</span>
                </div>
              ) : null}
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted-foreground">
                  {strings.t(M.page)}
                </span>
                <span className="pg-value" data-index-folio="">
                  {here?.folio ? strings.t(M.pageOf, { page: here.folio }) : ""}
                </span>
              </div>
            </>
          ) : (
            <div className="text-muted-foreground" data-index-no-caret="">
              {strings.t(M.noCaret)}
            </div>
          )}
          <datalist id={listId}>
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          {levels.map((value, i) => (
            <label key={i} className="flex items-center gap-2">
              <span className="w-[84px] shrink-0 text-muted-foreground">
                {levelLabel(i)}
              </span>
              <input
                className="h-[26px] min-w-0 flex-1 rounded-[6px] border border-input bg-transparent px-2 text-xs"
                list={listId}
                value={value}
                onChange={(e) =>
                  setLevels((prev) =>
                    prev.map((v, j) => (j === i ? e.target.value : v)),
                  )
                }
                data-index-level={String(i + 1)}
              />
            </label>
          ))}
          {levels.length < MAX_INDEX_LEVELS && (
            <div>
              <CockpitBtn
                sm
                tone="soft"
                onClick={() => setLevels((prev) => [...prev, ""])}
                testId="index-add-level"
              >
                {strings.t(M.addLevel)}
              </CockpitBtn>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-muted-foreground">
              {strings.t(M.referenceType)}
            </span>
            <span>{strings.t(M.currentPage)}</span>
          </div>
          {topic.length > 0 && (
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-muted-foreground">
                {strings.t(M.entryPreview)}
              </span>
              <span data-index-entry-preview="">
                {topic.join(" › ")}
                {here?.folio ? ` · ${here.folio}` : ""}
              </span>
            </div>
          )}
          {marked && (
            <StatusLine
              tone={marked.ok ? "ok" : "error"}
              attr="data-index-marked"
            >
              {marked.text}
            </StatusLine>
          )}
          <div className="flex justify-end">
            <CockpitBtn
              sm
              primary
              disabled={!sel || topic.length === 0}
              onClick={() => void mark()}
              testId="index-mark-reference"
            >
              {strings.t(M.markReference)}
            </CockpitBtn>
          </div>
        </div>
      </CockpitSection>

      <CockpitSection title={strings.t(M.generateSection)}>
        <div className="flex flex-col gap-1.5 pb-3 text-xs">
          {indexStory ? (
            <>
              <div
                className="flex items-baseline justify-between gap-2"
                data-index-existing={indexStory}
              >
                <span>
                  {existing?.folio
                    ? strings.t(M.existingIndex, { page: existing.folio })
                    : strings.t(M.existingIndexNoPage)}
                </span>
                {handle && (
                  <CockpitBtn
                    sm
                    tone="soft"
                    onClick={() => void viewIndex()}
                    testId="index-view"
                  >
                    {strings.t(M.viewIndex)}
                  </CockpitBtn>
                )}
              </div>
              {(existing?.stories.length ?? 0) > 1 && (
                <StatusLine tone="warn" attr="data-index-several">
                  {strings.t(M.moreIndexes, {
                    count: existing?.stories.length ?? 0,
                  })}
                </StatusLine>
              )}
              <div className="text-muted-foreground">
                {strings.t(M.updateNote)}
              </div>
            </>
          ) : (
            <div className="text-muted-foreground" data-index-none="">
              {strings.t(M.noIndexYet)}
            </div>
          )}
          <button
            type="button"
            disabled={!target}
            onClick={() => void generate()}
            data-generate-index={indexStory ? "update" : "new"}
            title={target ? undefined : strings.t(M.placeCursor)}
            className="h-[30px] w-full rounded-[7px] border text-xs disabled:opacity-55"
            style={{ borderColor: "var(--chrome-divider)" }}
          >
            {strings.t(indexStory ? M.update : M.generate)}
          </button>
          {generateError ? (
            <StatusLine tone="error" attr="data-generate-index-error">
              {generateError}
            </StatusLine>
          ) : null}
        </div>
      </CockpitSection>
    </div>
  );
}
