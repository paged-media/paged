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

// What the Conditions panels read (the brief's 17.03–17.05), apart from
// how they show it:
//
//   · THE EDITION in force: the engine's `doc.activeConditionSet`, the set
//     whose recorded visibility every condition of it has now; none is a
//     custom combination. Compared by the engine, never guessed here.
//   · THE TAGS of the selected text, passage by passage (a passage is the
//     part of one paragraph the selection covers): `appliedConditions` on
//     each passage's `storyRange`, and on each of its runs where they
//     disagree. "EU pricing · 1 of 2" counts passages, so a tag on half a
//     selection never reads as a tag on all of it.
//   · VISIBILITY writes go through the typed core command
//     `setConditionVisible`: one write, one undo step; tags never change.

import { useEffect, useState } from "react";

import {
  useCanvasClient,
  useContentSelection,
  useObjectModel,
} from "@paged-media/shell";
import {
  onDocumentChange,
  type CanvasClient,
  type ContentSelection,
} from "@paged-media/client";
import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";

import { invokeCoreCommand } from "../../commands/core-command-dialog";
import type { EditorObjects } from "../../document/object-model";

/** A condition's object-model address. */
export const conditionAddress = (selfId: string) => `condition:${selfId}`;

/** Show or hide a condition: one write, one undo step. */
export async function setConditionVisible(
  objects: EditorObjects,
  selfId: string,
  visible: boolean,
): Promise<boolean> {
  return invokeCoreCommand(objects.registry, "setConditionVisible", {
    condition: conditionAddress(selfId),
    visible,
  }).then(
    () => true,
    () => false,
  );
}

/** Counts a change of the document, so reads made for an older one are
 *  read again. */
function useDocumentTick(client: CanvasClient): number {
  const [tick, setTick] = useState(0);
  useEffect(
    () => onDocumentChange(client, () => setTick((n) => n + 1)),
    [client],
  );
  return tick;
}

export type EditionRead =
  | { readonly status: "loading" }
  /** `id` null: no edition matches what is shown (a custom combination). */
  | { readonly status: "known"; readonly id: string | null }
  | { readonly status: "failed"; readonly reason: string };

/** The edition in force, as the engine compares it. */
export function useActiveEdition(): EditionRead {
  const client = useCanvasClient();
  const model = useObjectModel();
  const tick = useDocumentTick(client);
  const [read, setRead] = useState<EditionRead>({ status: "loading" });
  useEffect(() => {
    const objects = model?.objects;
    if (!objects) return;
    let cancelled = false;
    void objects.get("doc", "activeConditionSet").then(
      (r) => {
        if (cancelled) return;
        if (r.kind === "value")
          setRead({
            status: "known",
            id: typeof r.value === "string" && r.value ? r.value : null,
          });
        else if (r.kind === "absent") setRead({ status: "known", id: null });
        else
          setRead({
            status: "failed",
            reason: r.kind === "refused" ? r.reason : r.kind,
          });
      },
      (err: unknown) => {
        if (!cancelled)
          setRead({
            status: "failed",
            reason: err instanceof Error ? err.message : String(err),
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [model, tick]);
  return read;
}

/** One passage of the selection and the conditions on it. */
export interface Passage {
  /** Story characters `[start, end)`. */
  readonly start: number;
  readonly end: number;
  /** Conditions on all of it. */
  readonly all: readonly string[];
  /** Conditions on part of it only. */
  readonly part: readonly string[];
}

export interface SelectionTags {
  readonly storyId: string;
  readonly passages: readonly Passage[];
}

type StoryContent = {
  paragraphs: ReadonlyArray<{ runs: ReadonlyArray<{ text: string }> }>;
};

type Get = (
  address: string,
  path: string,
) => Promise<{ kind: string; value?: unknown }>;

const tagsOf = (value: unknown): string[] =>
  typeof value === "string" ? value.split(/\s+/).filter(Boolean) : [];

const chars = (s: string) => [...s].length;

/** The conditions of `[start, end)` of `storyId`: all of it when the range
 *  reads one value, else run by run (`runs` are the paragraph's runs,
 *  with their start in story characters). */
async function passageTags(
  get: Get,
  storyId: string,
  start: number,
  end: number,
  runs: ReadonlyArray<readonly [number, number]>,
): Promise<Passage> {
  const read = await get(
    `storyRange:${storyId}@${start}..${end}`,
    "appliedConditions",
  );
  if (read.kind === "value") {
    const all = tagsOf(read.value);
    return { start, end, all, part: [] };
  }
  const seen: string[][] = [];
  for (const [a, b] of runs) {
    const s = Math.max(a, start);
    const e = Math.min(b, end);
    if (s >= e) continue;
    const r = await get(
      `storyRange:${storyId}@${s}..${e}`,
      "appliedConditions",
    );
    seen.push(r.kind === "value" ? tagsOf(r.value) : []);
  }
  const union = [...new Set(seen.flat())];
  const all = union.filter((c) => seen.every((tags) => tags.includes(c)));
  return { start, end, all, part: union.filter((c) => !all.includes(c)) };
}

/** Every passage of `sel` with its conditions. */
async function readSelectionTags(
  client: CanvasClient,
  get: Get,
  sel: ContentSelection,
): Promise<SelectionTags> {
  const reply = (await client.send({
    kind: "requestStoryContent",
    payload: { storyId: sel.storyId },
  } as never)) as { kind: string; payload?: { content?: StoryContent } };
  const content = reply.payload?.content;
  if (reply.kind !== "storyContentResult" || !content)
    throw new Error(`story ${sel.storyId} could not be read`);
  const paras = paragraphTexts(content);
  const from = contentToChar(paras, Math.min(sel.start, sel.end));
  const to = contentToChar(paras, Math.max(sel.start, sel.end));
  const passages: Passage[] = [];
  let at = 0;
  for (const p of content.paragraphs) {
    const runs: Array<[number, number]> = [];
    let r = at;
    for (const run of p.runs) {
      const n = chars(run.text);
      runs.push([r, r + n]);
      r += n;
    }
    const s = Math.max(at, from);
    const e = Math.min(r, to);
    if (s < e) passages.push(await passageTags(get, sel.storyId, s, e, runs));
    at = r;
  }
  return { storyId: sel.storyId, passages };
}

export type TagsRead =
  /** No text range is selected (nothing, a caret, a table cell). */
  | { readonly status: "none" }
  | { readonly status: "loading" }
  | { readonly status: "known"; readonly tags: SelectionTags }
  | { readonly status: "failed"; readonly reason: string };

/** The conditions on the selected text, passage by passage. */
export function useSelectionTags(): TagsRead {
  const client = useCanvasClient();
  const model = useObjectModel();
  const { contentSelection: sel } = useContentSelection();
  const tick = useDocumentTick(client);
  const range =
    sel && !sel.cell && sel.start !== sel.end
      ? { storyId: sel.storyId, start: sel.start, end: sel.end }
      : null;
  const key = range ? `${range.storyId}@${range.start}..${range.end}` : null;
  const [read, setRead] = useState<{ key: string; read: TagsRead } | null>(
    null,
  );
  useEffect(() => {
    const objects = model?.objects;
    if (!key || !objects) return;
    const [storyId, span] = key.split("@") as [string, string];
    const [start, end] = span.split("..").map(Number) as [number, number];
    let cancelled = false;
    const get: Get = (address, path) => objects.get(address, path);
    void readSelectionTags(client, get, { storyId, start, end }).then(
      (tags) => {
        if (!cancelled) setRead({ key, read: { status: "known", tags } });
      },
      (err: unknown) => {
        if (!cancelled)
          setRead({
            key,
            read: {
              status: "failed",
              reason: err instanceof Error ? err.message : String(err),
            },
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, model, key, tick]);
  if (!key) return { status: "none" };
  return read && read.key === key ? read.read : { status: "loading" };
}

/** How many passages carry `condition` on all of them, and on part. */
export function tagCount(
  tags: SelectionTags,
  condition: string,
): { all: number; part: number } {
  let all = 0;
  let part = 0;
  for (const p of tags.passages) {
    if (p.all.includes(condition)) all++;
    else if (p.part.includes(condition)) part++;
  }
  return { all, part };
}
