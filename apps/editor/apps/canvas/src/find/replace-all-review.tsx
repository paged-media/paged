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

// Direct Layout 13.08 — Replace all, reviewed before it runs. The review
// counts the matches the engine finds, shows the first one before and after
// (the replacement as it resolves: specials, found text, groups), and lists
// where they are: page, paragraph style, matches. A document edit while it
// is open counts again, and Replace waits for the new count. Applying is the
// Find dialog's Replace All, one undo step (editor ADR 303).
//
// Direct Layout 17.06: the matches a change passes by (locked, hidden, on a
// parent page, overset: engine ADR 1390) are named apart, and Replace states
// the exact count it changes: the eligible ones, in one batch.

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";

import {
  onDocumentChange,
  type CanvasClient,
  type FindHit,
  type PageId,
  type WorkerToMain,
} from "@paged-media/client";
import {
  displayName,
  useCanvasClient,
  useCollection,
  useDocument,
  type ValueStore,
} from "@paged-media/shell";
import { color, radius } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { passedByLine } from "./eligibility-words";
import {
  contextParts,
  isEligible,
  replacementFor,
  type FindScope,
} from "./find-model";
import {
  replaceAll,
  runSearch,
  type FindDeps,
  type FindState,
} from "./find-state";

export const R = defineMessages("app.findReview", {
  title: "Replace all matches",
  summary:
    "{count, plural, one {# match} other {# matches}} on {pages, plural, one {# page} other {# pages}}",
  summaryUnplaced: "{count, plural, one {# match} other {# matches}}",
  counting: "Counting the matches…",
  recounted: "The document changed. The count and the preview are new.",
  before: "Before",
  after: "After",
  page: "Page",
  style: "Style",
  matches: "Matches",
  noPage: "Not placed",
  storyOnly: "Only this story is included.",
  selectionOnly: "Only the selected text is included.",
  everyStory: "Every story is included.",
  outside: "Table cells and notes are outside the search.",
  undo: "Undo after applying · One step",
  back: "Back to Find",
  replace: "Replace {count}",
  none: "No matches are left.",
  unresolved: "^m cannot be put into text.",
});

/** One row of the review: where some of the matches are. */
export interface ReviewRow {
  /** The page, 1-based; null when the text is not on a page (overset). */
  page: number | null;
  /** The paragraph style's `Self`; null when the paragraph has none. */
  style: string | null;
  matches: number;
}

export interface ReplaceReview {
  hits: FindHit[];
  /** The hits a replace takes (`isEligible`). */
  eligible: number;
  rows: ReviewRow[];
  /** The pages the matches are on. */
  pages: number;
  /** The first match's replacement as it resolves; null when it cannot. */
  replacement: string | null;
}

type StoryContentReply = {
  paragraphs: Array<{ paragraphStyle?: string }>;
};

/** The paragraph styles of a story's paragraphs, by index. */
async function paragraphStyles(
  client: Pick<CanvasClient, "send">,
  storyId: string,
): Promise<Array<string | null>> {
  const reply = (await client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  })) as WorkerToMain;
  if (reply.kind !== "storyContentResult") return [];
  const content = (reply.payload as { content?: StoryContentReply | null })
    .content;
  return (content?.paragraphs ?? []).map((p) => p.paragraphStyle ?? null);
}

/** Count the matches the find options name, and where they are. The rows
 *  count the matches a replace takes; the page is the hit's own (engine
 *  ADR 1390), else where its caret is laid out. */
export async function reviewOf(
  deps: FindDeps,
  store: ValueStore<FindState>,
  reads: Pick<CanvasClient, "caretGeometry" | "send">,
  pageIds: readonly PageId[],
): Promise<ReplaceReview> {
  const hits = await runSearch(deps, store);
  const styles = new Map<string, Array<string | null>>();
  for (const id of new Set(hits.map((h) => h.storyId))) {
    styles.set(id, await paragraphStyles(reads, id));
  }
  const rows: ReviewRow[] = [];
  const taken = hits.filter(isEligible);
  for (const hit of taken) {
    const pageId =
      hit.pageId ??
      (
        await reads.caretGeometry({
          storyId: hit.storyId,
          start: hit.start,
          end: hit.start,
        })
      )?.pageId ??
      null;
    const index = pageId === null ? -1 : pageIds.indexOf(pageId as PageId);
    const page = index < 0 ? null : index + 1;
    const style = styles.get(hit.storyId)?.[hit.paragraph] ?? null;
    const row = rows.find((r) => r.page === page && r.style === style);
    if (row) row.matches += 1;
    else rows.push({ page, style, matches: 1 });
  }
  rows.sort((a, b) => (a.page ?? Infinity) - (b.page ?? Infinity));
  const { options } = store.get();
  const first = taken[0] ?? hits[0];
  return {
    hits,
    eligible: taken.length,
    rows,
    // Every placed match's page, those a replace passes by included.
    pages: new Set([
      ...rows.flatMap((r) => (r.page === null ? [] : [r.page])),
      ...hits.flatMap((h) => {
        const at = h.pageId ? pageIds.indexOf(h.pageId as PageId) : -1;
        return at < 0 ? [] : [at + 1];
      }),
    ]).size,
    replacement: first
      ? replacementFor(options.replace, first, options.mode)
      : null,
  };
}

type StyleRow = { selfId: string; name: string };

/** The review, in the Find dialog's place while it is open. */
export function ReplaceAllReview({
  deps,
  store,
  scope,
  onBack,
}: {
  deps: FindDeps;
  store: ValueStore<FindState>;
  /** What the search covers: the caret's story, the kept selection or
   *  every story (the Find scope, the brief's 17.06). */
  scope: FindScope;
  onBack: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { handle } = useDocument();
  const styleRows = useCollection<StyleRow>("paragraphStyles") ?? [];
  const [review, setReview] = useState<ReplaceReview | null>(null);
  const [recounted, setRecounted] = useState(false);
  const [applying, setApplying] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const applyingNow = useRef(false);
  const generation = useRef(0);

  const count = useEffectEvent((afterEdit: boolean) => {
    const mine = ++generation.current;
    void reviewOf(deps, store, client, handle?.pageIds ?? []).then((next) => {
      if (mine !== generation.current) return;
      setReview(next);
      setRecounted(afterEdit);
    });
  });
  const edited = useEffectEvent(() => {
    if (applyingNow.current) return;
    // The count is stale: Replace waits for the new one.
    setReview(null);
    count(true);
  });

  useEffect(() => {
    back.current?.focus();
    count(false);
    const off = onDocumentChange(client, () => edited());
    return () => {
      generation.current += 1;
      off();
    };
  }, [client]);

  const n = review?.hits.length ?? 0;
  const taking = review?.eligible ?? 0;
  const blocked =
    !review || taking === 0 || applying || review.replacement === null;
  const passedBy = review ? passedByLine(strings, review.hits) : null;
  const apply = () => {
    if (blocked) return;
    applyingNow.current = true;
    setApplying(true);
    // The guard stays up: the review closes once the replace is done.
    void replaceAll(deps, store).finally(onBack);
  };
  const keys = (e: ReactKeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    onBack();
  };

  const first = review?.hits.find(isEligible) ?? review?.hits[0];
  const parts = first ? contextParts(first) : null;
  const styleName = (id: string | null) => {
    if (!id) return "—";
    const row = styleRows.find((s) => s.selfId === id);
    return displayName(row?.name ?? id.replace(/^ParagraphStyle\//, ""));
  };

  return (
    <div data-replace-review={review ? "ready" : "counting"} onKeyDown={keys}>
      <h2 id="find-replace-title" style={heading}>
        {strings.t(R.title)}
      </h2>
      <p data-replace-review-summary="" aria-live="polite" style={line}>
        {review
          ? n === 0
            ? strings.t(R.none)
            : review.pages === 0
              ? strings.t(R.summaryUnplaced, { count: n })
              : strings.t(R.summary, { count: n, pages: review.pages })
          : strings.t(R.counting)}
      </p>
      {passedBy ? (
        <p data-replace-review-skipped="" style={line}>
          {passedBy}
        </p>
      ) : null}
      {recounted ? (
        <p data-replace-review-note="" role="status" style={note}>
          {strings.t(R.recounted)}
        </p>
      ) : null}
      {parts && review ? (
        <dl style={preview}>
          <dt style={term}>{strings.t(R.before)}</dt>
          <dd data-replace-review-before="" style={sample}>
            {parts.before}
            <mark style={was}>{parts.match}</mark>
            {parts.after}
          </dd>
          <dt style={term}>{strings.t(R.after)}</dt>
          <dd data-replace-review-after="" style={sample}>
            {review.replacement === null ? (
              strings.t(R.unresolved)
            ) : (
              <>
                {parts.before}
                <mark style={now}>
                  {review.replacement.replace(/\n/g, " ")}
                </mark>
                {parts.after}
              </>
            )}
          </dd>
        </dl>
      ) : null}
      {review && review.rows.length > 0 ? (
        <table data-replace-review-rows="" style={table}>
          <thead>
            <tr>
              <th style={cell}>{strings.t(R.page)}</th>
              <th style={cell}>{strings.t(R.style)}</th>
              <th style={{ ...cell, textAlign: "right" }}>
                {strings.t(R.matches)}
              </th>
            </tr>
          </thead>
          <tbody>
            {review.rows.map((r) => (
              <tr
                key={`${r.page ?? "-"}|${r.style ?? ""}`}
                data-replace-review-row={`${r.page ?? "-"}`}
              >
                <td style={cell} className="pg-value">
                  {r.page ?? strings.t(R.noPage)}
                </td>
                <td style={cell}>{styleName(r.style)}</td>
                <td
                  style={{ ...cell, textAlign: "right" }}
                  className="pg-value"
                >
                  {r.matches}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p style={note}>
        {strings.t(
          scope === "story"
            ? R.storyOnly
            : scope === "selection"
              ? R.selectionOnly
              : R.everyStory,
        )}{" "}
        {strings.t(R.outside)}
      </p>
      <p style={note}>{strings.t(R.undo)}</p>
      <div style={buttons}>
        <button
          ref={back}
          type="button"
          data-replace-review-action="back"
          onClick={onBack}
          style={button}
        >
          {strings.t(R.back)}
        </button>
        <button
          type="button"
          data-replace-review-action="apply"
          disabled={blocked}
          onClick={apply}
          style={{
            ...button,
            background: color.primary,
            color: color.primaryFg,
            opacity: blocked ? 0.5 : 1,
          }}
        >
          {strings.t(R.replace, { count: taking })}
        </button>
      </div>
    </div>
  );
}

const heading: CSSProperties = {
  margin: "0 0 10px",
  fontSize: 14,
  fontWeight: 600,
};
const line: CSSProperties = { margin: "0 0 8px", fontSize: 12 };
const note: CSSProperties = {
  margin: "0 0 6px",
  fontSize: 11,
  color: color.mutedFg,
};
const preview: CSSProperties = { margin: "0 0 8px" };
const term: CSSProperties = { fontSize: 11, color: color.mutedFg };
const sample: CSSProperties = {
  margin: "2px 0 6px",
  padding: "4px 6px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  fontSize: 12,
};
const was: CSSProperties = {
  background: "transparent",
  color: "inherit",
  textDecoration: "line-through",
};
const now: CSSProperties = {
  background: "transparent",
  color: "inherit",
  fontWeight: 600,
};
const table: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  margin: "0 0 8px",
  fontSize: 12,
};
const cell: CSSProperties = {
  padding: "3px 4px",
  borderBottom: `1px solid ${color.border}`,
  textAlign: "left",
};
const buttons: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 6,
  marginTop: 8,
};
const button: CSSProperties = {
  padding: "5px 10px",
  borderRadius: 6,
  fontSize: 12,
  cursor: "pointer",
  border: `1px solid ${color.border}`,
  color: color.fg,
  background: "transparent",
};
