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

// What the Fonts panel (the brief's 17.07) does with a face beyond listing
// it: take the user to where the text first asks for it, and replace it.
// Both act on what the engine reports (protocol 92, engine ADR 1394): a
// face's first use is a story character (`FontFaceResolution.firstUse`),
// and a replacement is one `replaceFont`, previewed on a copy of the
// document (`client.preview`) for the pages it sets anew and the stories it
// leaves overset before it is written.

import type {
  CanvasClient,
  FontFaceResolution,
  FontSummary,
  Mutation,
  PageSummary,
  PreviewReport,
  WorkerToMain,
} from "@paged-media/client";
import { charToContent, paragraphTexts } from "@paged-media/plugin-sdk";
import type { EditorScope } from "@paged-media/shell";

import { pageDoorsOf } from "../../plugins/plugin-pages";

/** Where the text first asks for a face: a story character. */
export type FontUse = NonNullable<FontFaceResolution["firstUse"]>;

/** One face the text asks for. */
export interface Face {
  family: string;
  style: string | null;
  substituted: boolean;
  substitute: string | null;
  /** Runs set in it; null when only the family's reference count is
   *  known. */
  runs: number | null;
  references: number;
  /** The pages its text is set on, in page order (page ids). */
  pages: string[];
  /** Where the text first asks for it. */
  firstUse: FontUse | null;
}

export const faceName = (family: string, style: string | null) =>
  style ? `${family} ${style}` : family;

export const faceKey = (f: Pick<Face, "family" | "style">) =>
  `${f.family}|${f.style ?? ""}`;

/** Each family's faces; a family without face facts is one face. */
export function facesOf(fonts: readonly FontSummary[]): Face[] {
  return fonts.flatMap((f): Face[] =>
    f.faces && f.faces.length > 0
      ? f.faces.map((r) => ({
          family: f.family,
          style: r.requestedStyle,
          substituted: r.substituted,
          substitute: r.resolvedFamily
            ? faceName(r.resolvedFamily, r.resolvedStyle)
            : null,
          runs: r.runs,
          references: f.referenceCount,
          pages: r.pages ?? [],
          firstUse: r.firstUse ?? null,
        }))
      : [
          {
            family: f.family,
            style: null,
            substituted: f.isMissing === true,
            substitute: null,
            runs: null,
            references: f.referenceCount,
            pages: [],
            firstUse: null,
          },
        ],
  );
}

/** A page as the panel names it: its folio, else its place. */
export const folio = (p: PageSummary) => p.name ?? String(p.index + 1);

/** `ids` as their pages, in page order (an id no page has is dropped). */
export function pagesNamed(
  pages: readonly PageSummary[],
  ids: readonly string[],
): PageSummary[] {
  const wanted = new Set(ids);
  return pages
    .filter((p) => wanted.has(p.selfId))
    .sort((a, b) => a.index - b.index);
}

/**
 * Take the user to the face's first use: the camera onto it and its first
 * character selected (`host.viewport.revealText`, the editor's one reveal).
 * False when it could not be shown (its text is overset, or the story no
 * longer reads).
 */
export async function locateFirstUse(
  client: Pick<CanvasClient, "send">,
  scope: EditorScope,
  use: FontUse,
): Promise<boolean> {
  const reply: WorkerToMain = await client.send({
    kind: "requestStoryContent",
    payload: { storyId: use.storyId },
  });
  if (reply.kind !== "storyContentResult" || !reply.payload.content)
    return false;
  const texts = paragraphTexts(reply.payload.content);
  const start = charToContent(texts, use.offset);
  const end = charToContent(texts, use.offset + 1);
  return await pageDoorsOf(scope).text.revealText(
    { storyId: use.storyId, start, end: Math.max(start, end) },
    true,
  );
}

/** The one write that sets every use of `face` in `by`. */
export function replaceMutation(
  face: Pick<Face, "family" | "style">,
  by: Pick<Face, "family" | "style">,
): Mutation {
  return {
    op: "replaceFont",
    args: {
      family: face.family,
      ...(face.style !== null ? { style: face.style } : {}),
      withFamily: by.family,
      ...(by.style !== null ? { withStyle: by.style } : {}),
    },
  } as Mutation;
}

/** What a replacement would do, from a copy of the document. */
export interface ReplacePreview {
  /** The pages (ids) the copy sets differently. */
  changed: string[];
  /** Stories the write would leave overset that are not overset now. */
  overset: number;
  /** The engine's refusal, when it would not write it. */
  refused: string | null;
}

/** Dry-run `mutation` on a copy and say which pages it sets anew. */
export async function previewReplace(
  client: Pick<CanvasClient, "preview">,
  pageIds: readonly string[],
  mutation: Mutation,
): Promise<ReplacePreview> {
  const report: PreviewReport = await client.preview({ mutation });
  if (!report.applied)
    return { changed: [], overset: 0, refused: report.refused ?? "" };
  const before = new Set(report.oversetBefore ?? []);
  return {
    changed: (report.changedPages ?? [])
      .map((i) => pageIds[i])
      .filter((id): id is string => id !== undefined),
    overset: (report.overset ?? []).filter((s) => !before.has(s)).length,
    refused: null,
  };
}
