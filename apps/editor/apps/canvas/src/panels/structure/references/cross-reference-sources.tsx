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

// The document's cross-references as the Cross-references panel lists them
// (Direct Layout 20.03), and Update cross-references.
//
// Two kinds stand in a document. An InDesign cross-reference source
// (`<CrossReferenceSource>`, imported) is read through the
// `crossReferences` lookup (engine ADR 1394): the text it says now, the
// page it is on, its destination's page, and whether an update would
// change it (`outOfDate`) or has nothing to write from (`unresolved`). A
// reference made here (Refer to…, `insertCrossReference`) is a Word field,
// `PAGEREF` or `REF` to a bookmark (engine ADR 1022), read through the
// `textFields` lookup: its text and page, and its destination through the
// bookmark (a named text anchor; a heading's hidden `_Ref` one): a page
// reference whose text is not its destination's page now, or a text
// reference whose text is not its destination's, is out of date.
//
// Update rewrites both, as ONE undo step (the writes share a coalesce key):
// `updateCrossReferences` for the InDesign sources, and `updateFields` for
// each Word reference, which leaves every other field of the story alone.
// A Word reference that already says what its destination says is
// refused by the engine as having nothing to write, and that is no failure.

import type {
  CanvasClient,
  CrossReferenceResult,
  CrossReferenceSummary,
  Mutation,
  TextFieldOccurrence,
} from "@paged-media/client";
import type { ListRowSpec } from "@paged-media/shell";
import { refusalText } from "@paged-media/panel-kit";
import { defineMessages } from "@paged-media/strings";

/** The panel's translator (`useStrings().t`), so a locale change re-renders. */
type T = (
  key: string,
  values?: Readonly<Record<string, string | number>>,
) => string;

import type { TextAnchor } from "./text-anchors";

export const XREF_SOURCE_MESSAGES = defineMessages(
  "app.crossReferenceSources",
  {
    reads: "Reads “{text}”",
    readsOn: "Reads “{text}” · page {folio}",
    to: "to {target}",
    toPage: "to {target}, page {folio}",
    toPageOnly: "to page {folio}",
    outOfDate: "Out of date",
    unresolved: "Destination missing",
    pageReference: "Page of {target}",
    textReference: "Text of {target}",
    updated: "The cross-references were updated.",
    current: "The cross-references are up to date.",
  },
);
const M = XREF_SOURCE_MESSAGES;

/** A Word field's reference: what it says, where it goes. */
export interface FieldReference {
  occurrence: TextFieldOccurrence;
  /** `PAGEREF` (its destination's page) or `REF` (its text). */
  kind: "page" | "text";
  /** Above / below (`PAGEREF \p`). */
  relative: boolean;
  bookmark: string;
}

/** The Word fields that are cross-references (`REF` / `PAGEREF` to a
 *  bookmark), in story order. */
export function fieldReferences(
  fields: readonly TextFieldOccurrence[],
): FieldReference[] {
  return fields.flatMap((f) => {
    if (f.kind !== "field") return [];
    const m = /^\s*(PAGEREF|REF)\s+(\S+)(.*)$/i.exec(f.source);
    if (!m) return [];
    return [
      {
        occurrence: f,
        kind: m[1]!.toUpperCase() === "PAGEREF" ? "page" : "text",
        relative: /\\p\b/i.test(m[3] ?? ""),
        bookmark: m[2]!,
      },
    ];
  });
}

/** A heading the resolver placed: its text and its page. */
export interface Destination {
  text: string;
  pageId: string | null;
}

/** Where a bookmark stands: its anchor's paragraph, as the resolver's
 *  heading there reads it. */
export function destinationOf(
  bookmark: string,
  anchors: readonly TextAnchor[],
  headings: Readonly<
    Record<string, { text?: string | null; pageId?: string | null }>
  >,
): Destination | null {
  const anchor = anchors.find((a) => a.name === bookmark);
  if (!anchor) return null;
  const h = headings[`h:${anchor.storyId}:${anchor.paragraph}`];
  if (!h) return { text: anchor.name, pageId: null };
  return { text: h.text ?? anchor.name, pageId: h.pageId ?? null };
}

/** Whether a Word reference no longer says what its destination does:
 *  a page reference its destination's folio, a text reference its text.
 *  Unknown (null) when the destination is not placed or is above/below. */
export function fieldOutOfDate(
  ref: FieldReference,
  dest: Destination | null,
  folioOf: (pageId: string) => string | undefined,
): boolean | null {
  if (!dest || ref.relative) return null;
  if (ref.kind === "text") return ref.occurrence.value !== dest.text;
  const folio = dest.pageId ? folioOf(dest.pageId) : undefined;
  return folio === undefined ? null : ref.occurrence.value !== folio;
}

/** The rows the panel lists: the InDesign sources (named, with the
 *  lookup's facts when it has them), then the Word references. */
export function sourceRows(
  summaries: readonly CrossReferenceSummary[],
  results: readonly CrossReferenceResult[],
  references: readonly FieldReference[],
  anchors: readonly TextAnchor[],
  headings: Readonly<
    Record<string, { text?: string | null; pageId?: string | null }>
  >,
  folioOf: (pageId: string) => string | undefined,
  t: T,
): ListRowSpec[] {
  const bySource = new Map(results.map((r) => [r.sourceId, r]));
  const reads = (text: string, pageId: string | null) => {
    const folio = pageId ? folioOf(pageId) : undefined;
    return folio ? t(M.readsOn, { text, folio }) : t(M.reads, { text });
  };
  const rows: ListRowSpec[] = summaries.map((x) => {
    const r = bySource.get(x.selfId);
    const parts = [
      // The format by its name (R13, ADR 254), never its id.
      x.formatName ?? r?.formatName ?? null,
      r ? reads(r.text, r.pageId) : null,
      r?.destinationPage ? t(M.toPageOnly, { folio: r.destinationPage }) : null,
    ].filter((p): p is string => p !== null && p !== "");
    return {
      key: x.selfId,
      icon: "panel-cross-references",
      primary: x.name,
      secondary: parts.length > 0 ? parts.join(" · ") : undefined,
      badge: r?.unresolved
        ? { label: t(M.unresolved), tone: "error" }
        : r?.outOfDate
          ? { label: t(M.outOfDate), tone: "warn" }
          : undefined,
    };
  });
  for (const ref of references) {
    const f = ref.occurrence;
    const dest = destinationOf(ref.bookmark, anchors, headings);
    const target = dest?.text ?? ref.bookmark;
    const stale = fieldOutOfDate(ref, dest, folioOf);
    const destFolio = dest?.pageId ? folioOf(dest.pageId) : undefined;
    rows.push({
      key: f.id,
      icon: "panel-cross-references",
      primary: t(ref.kind === "page" ? M.pageReference : M.textReference, {
        target,
      }),
      secondary: [
        reads(f.value, f.pageId),
        destFolio
          ? t(M.toPage, { target, folio: destFolio })
          : t(M.to, { target }),
      ].join(" · "),
      badge: !dest
        ? { label: t(M.unresolved), tone: "error" }
        : stale
          ? { label: t(M.outOfDate), tone: "warn" }
          : undefined,
    });
  }
  return rows;
}

/** A refusal that says the field already shows what an update would
 *  write: nothing to do, no failure. The engine's own sentence
 *  (`lower_update_fields`), so a changed wording fails the panel's test. */
function nothingToUpdate(error: unknown): boolean {
  const what = (error as { details?: { what?: unknown } } | null)?.details
    ?.what;
  return typeof what === "string" && what.includes("already shows its result");
}

/** Update cross-references: the InDesign sources and each Word reference,
 *  as one undo step. Says how many changed, or why it could not. */
export async function updateCrossReferences(
  client: Pick<CanvasClient, "mutate" | "endCoalesce">,
  hasSources: boolean,
  references: readonly FieldReference[],
  t: T,
): Promise<{ ok: boolean; text: string }> {
  // One run of writes per click: its own key.
  const coalesce = `paged.crossReferences.update:${Date.now()}:${Math.random()}`;
  let changed = 0;
  let refused: string | null = null;
  const send = async (op: Mutation, quiet: boolean) => {
    const reply = await client.mutate(op, { coalesce });
    if (reply.kind === "mutationFailed") {
      if (!(quiet && nothingToUpdate(reply.payload.error)))
        refused ??= refusalText(reply.payload.error, "Cross-reference");
      return;
    }
    changed++;
  };
  if (hasSources) await send({ op: "updateCrossReferences", args: {} }, false);
  for (const ref of references)
    await send(
      {
        op: "updateFields",
        args: {
          storyId: ref.occurrence.storyId,
          offset: ref.occurrence.offset,
        },
      } as Mutation,
      true,
    );
  await client.endCoalesce(coalesce).catch(() => null);
  if (refused !== null) return { ok: false, text: refused };
  return { ok: true, text: changed > 0 ? t(M.updated) : t(M.current) };
}
