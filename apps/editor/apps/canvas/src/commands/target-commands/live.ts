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

// What the target-typed commands read of the live editor (Direct Layout
// MN-3). A command's `applicability` and its handler both see the editor
// handle (`PagedEditor`), typed `unknown` by the contract: these readers
// take it structurally, so a partial handle (a test's) reads as "nothing".

import {
  unmetNeed,
  type CommandApplicability,
  type CommandContribution,
  type CommandNeed,
  type PagedEditor,
} from "@paged-media/shell";
import type {
  CanvasClient,
  ContentSelection,
  ElementId,
} from "@paged-media/client";
import { paragraphTexts } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { M } from "./messages";

/** The editor handle's slices these commands read. */
export interface LiveState {
  document?: { handle?: { pageCount?: number } | null } | null;
  editContext?: { type?: string } | null;
  contentSelection?: { contentSelection?: ContentSelection | null } | null;
  selection?: {
    elementSelection?: readonly ElementId[];
    elementGeometry?: ReadonlyArray<{ id: ElementId; hasImage?: boolean }>;
    pathEditMode?: boolean;
  } | null;
  registries?: {
    commands?: {
      applicability?(id: string): CommandApplicability;
    };
  } | null;
}

export const live = (state: unknown): LiveState => (state ?? {}) as LiveState;

export const HERE: CommandApplicability = { state: "here" };

/** `here` when every need is met, else the first unmet one. */
export function needs(
  state: unknown,
  ...list: CommandNeed[]
): CommandApplicability | null {
  return unmetNeed(state, list);
}

export const disabled = (reason: string): CommandApplicability => ({
  state: "disabled",
  reason,
});

/** The panel's show command, as the registry answers it: a panel this
 *  editor does not offer makes the command that opens it absent too. */
export function panelApplicability(
  state: unknown,
  panelId: string,
): CommandApplicability | null {
  const verdict = live(state).registries?.commands?.applicability?.(
    `paged.panel.show.${panelId}`,
  );
  if (!verdict || verdict.state === "here") return null;
  return verdict;
}

/** Open panel `panelId` through its show command (features respected). */
export async function showPanel(
  paged: PagedEditor,
  panelId: string,
): Promise<void> {
  await paged.registries.commands.invoke(`paged.panel.show.${panelId}`);
}

/** The live text selection, when it is in body text (not a table cell). */
export function bodyText(state: unknown): ContentSelection | null {
  const sel = live(state).contentSelection?.contentSelection ?? null;
  return sel && !sel.cell ? sel : null;
}

/** Why there is no body text to act on, or null when there is. */
export function bodyTextReason(
  state: unknown,
  range = false,
): CommandApplicability | null {
  const sel = live(state).contentSelection?.contentSelection ?? null;
  if (!sel) return disabled(t(M.needsText));
  if (sel.cell) return disabled(t(M.notInCell));
  if (range && sel.start === sel.end) return disabled(t(M.needsRange));
  return null;
}

/** The selected frames that show a picture (the selection's geometry says
 *  which do). */
export function pictureFrames(state: unknown): ElementId[] {
  const sel = live(state).selection;
  const ids = sel?.elementSelection ?? [];
  const geometry = sel?.elementGeometry ?? [];
  const key = (id: ElementId) => `${id.kind}:${String(id.id)}`;
  const withPicture = new Set(
    geometry.filter((g) => g.hasImage === true).map((g) => key(g.id)),
  );
  return ids.filter((id) => withPicture.has(key(id)));
}

/** The story's paragraphs as text, or null when it cannot be read. */
export async function storyParagraphs(
  client: Pick<CanvasClient, "send">,
  storyId: string,
): Promise<string[] | null> {
  try {
    const reply = await client.send({
      kind: "requestStoryContent",
      payload: { storyId },
    });
    if (reply.kind !== "storyContentResult" || !reply.payload.content)
      return null;
    return paragraphTexts(reply.payload.content);
  } catch {
    // An unreadable story: null, and the command says so.
    return null;
  }
}

/** The character span `[start, end)` of every paragraph (one character
 *  per break, as story-range addresses count). */
export function paragraphSpans(
  paras: readonly string[],
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let at = 0;
  for (const p of paras) {
    const n = [...p].length;
    out.push([at, at + n]);
    at += n + 1;
  }
  return out;
}

/** The index of the paragraph character offset `c` stands in. */
export function paragraphAt(
  spans: ReadonlyArray<readonly [number, number]>,
  c: number,
): number {
  const i = spans.findIndex((s) => c <= s[1]);
  return i < 0 ? Math.max(0, spans.length - 1) : i;
}

/** A command whose handler takes the editor handle typed. */
export interface TargetCommand extends Omit<CommandContribution, "handler"> {
  handler: (paged: PagedEditor, payload?: unknown) => unknown;
}

/** The registry's shape: its handlers take the editor as `unknown` (the
 *  contract's), which is the live `PagedEditor` the registry hands them. */
export function asContributions(
  list: readonly TargetCommand[],
): CommandContribution[] {
  return list.map((c) => ({
    ...c,
    handler: (paged: unknown, payload?: unknown) =>
      c.handler(paged as PagedEditor, payload),
  }));
}
