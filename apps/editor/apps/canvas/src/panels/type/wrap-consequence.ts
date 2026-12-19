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

// What a text wrap change did to the text around it (Direct Layout 18.23).
//
// When the Text Wrap panel gets a selection it keeps a baseline: the wrap
// settings of each selected item, read from the model, and the line breaks
// and overset state of every story with a frame on the items' pages (the
// engine's line evidence). After each change it reads them again: the
// stories whose lines now break elsewhere reflowed, those overset now and
// not before are the new overflow. Revert writes the baseline's wrap
// settings back in one step, so it undoes the wrap change and nothing done
// meanwhile.

import type {
  CanvasClient,
  ElementId,
  Mutation,
  StorySummary,
} from "@paged-media/client";

import { excerptOf } from "../../ui/story-text";

/** The wrap settings the panel writes. */
export const WRAP_PATHS = [
  "frameTextWrapMode",
  "frameTextWrapOffsets",
  "frameTextWrapContourType",
  "frameTextWrapContourIncludeInside",
  "frameTextWrapSide",
  "textWrapInvert",
] as const;

type Client = Pick<
  CanvasClient,
  "send" | "collection" | "lineEvidence" | "elementGeometry"
>;

/** One item's wrap settings, as wire values (absent: not readable). */
export interface WrapValues {
  address: string;
  values: Partial<Record<(typeof WRAP_PATHS)[number], unknown>>;
}

/** A story around the items, as the baseline and each reading see it. */
export interface StoryState {
  storyId: string;
  /** Its opening words. */
  name: string;
  overset: boolean;
  /** Where each line starts and stands, in order: the story's line
   *  breaks and their places. */
  breaks: string;
  /** Its last frame's id: where its overflow is reached. */
  lastFrame: string | null;
}

export interface Baseline {
  wrap: WrapValues[];
  pageIds: string[];
  stories: StoryState[];
}

export interface Consequence {
  /** The wrap settings differ from the baseline's. */
  changed: boolean;
  /** Stories whose lines break elsewhere than at the baseline. */
  reflowed: StoryState[];
  /** Stories overset now and not at the baseline. */
  overset: StoryState[];
}

export const addressOf = (id: ElementId) => `${id.kind}:${id.id}`;

async function getValue(
  client: Client,
  address: string,
  path: string,
): Promise<unknown> {
  const reply = (await client.send({
    kind: "requestGet",
    payload: { address, path },
  } as never)) as {
    kind: string;
    payload: { value?: unknown; error?: string | null };
  };
  if (reply.kind !== "propertyValue" || reply.payload.error) return undefined;
  return reply.payload.value ?? undefined;
}

/** An item with no wrap reads its mode as "": the same as None, and
 *  None is what puts it back. */
function normal(path: string, v: unknown): unknown {
  const raw = (v as { value?: unknown } | null)?.value;
  return path === "frameTextWrapMode" && raw === ""
    ? { type: "text", value: "None" }
    : v;
}

export async function readWrapValues(
  client: Client,
  ids: readonly ElementId[],
): Promise<WrapValues[]> {
  const out: WrapValues[] = [];
  for (const id of ids) {
    const address = addressOf(id);
    const values: WrapValues["values"] = {};
    for (const path of WRAP_PATHS) {
      const v = await getValue(client, address, path);
      if (v !== undefined) values[path] = normal(path, v);
    }
    out.push({ address, values });
  }
  return out;
}

async function readStories(
  client: Client,
  pageIds: readonly string[],
): Promise<StoryState[]> {
  const pages = new Set(pageIds);
  const all = (await client.collection(
    "stories",
  )) as unknown as readonly StorySummary[];
  const around = all.filter((s) => (s.pages ?? []).some((p) => pages.has(p)));
  const out: StoryState[] = [];
  for (const s of around) {
    const lines = await client
      .lineEvidence({ story: s.selfId })
      .catch(() => null);
    out.push({
      storyId: s.selfId,
      name: excerptOf(s.excerpt ?? s.selfId, 28),
      overset: lines?.overset != null || s.overset === true,
      breaks: lines
        ? lines.lines
            .map(
              (l) =>
                `${l.frameId ?? ""}:${l.start}@${Math.round(l.left)},${Math.round(l.baseline)}`,
            )
            .join(" ")
        : "",
      lastFrame: s.frames?.at(-1) ?? null,
    });
  }
  return out;
}

/** The baseline of the items `ids`. */
export async function takeBaseline(
  client: Client,
  ids: readonly ElementId[],
): Promise<Baseline> {
  const geometry = await client.elementGeometry([...ids]);
  const pageIds = [
    ...new Set(
      geometry.map((g) => g.pageId).filter((p): p is string => p != null),
    ),
  ].map(String);
  return {
    wrap: await readWrapValues(client, ids),
    pageIds,
    stories: await readStories(client, pageIds),
  };
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

function wrapChanged(baseline: Baseline, now: WrapValues[]): boolean {
  return baseline.wrap.some((b, i) =>
    WRAP_PATHS.some(
      (p) => p in b.values && !same(b.values[p], now[i]?.values[p]),
    ),
  );
}

/** What changed since `baseline`, read now. */
export async function measure(
  client: Client,
  ids: readonly ElementId[],
  baseline: Baseline,
): Promise<Consequence> {
  const now = await readWrapValues(client, ids);
  if (!wrapChanged(baseline, now))
    return { changed: false, reflowed: [], overset: [] };
  const after = await readStories(client, baseline.pageIds);
  const before = new Map(baseline.stories.map((s) => [s.storyId, s]));
  const reflowed: StoryState[] = [];
  const overset: StoryState[] = [];
  for (const s of after) {
    const was = before.get(s.storyId);
    if (!was || was.breaks !== s.breaks) reflowed.push(s);
    if (s.overset && !was?.overset) overset.push(s);
  }
  return { changed: true, reflowed, overset };
}

/** The write that puts the baseline's wrap settings back, one step;
 *  null when nothing differs. */
export async function revertMutation(
  client: Client,
  ids: readonly ElementId[],
  baseline: Baseline,
): Promise<Mutation | null> {
  const now = await readWrapValues(client, ids);
  const ops: Mutation[] = [];
  baseline.wrap.forEach((b, i) => {
    for (const path of WRAP_PATHS) {
      if (!(path in b.values)) continue;
      if (same(b.values[path], now[i]?.values[path])) continue;
      ops.push({
        op: "set",
        args: { address: b.address, path, value: b.values[path] },
      } as unknown as Mutation);
    }
  });
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as unknown as Mutation);
}
