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

// Find → Results (`paged.find-results`; the brief's 17.06), loaded when it
// is first shown. Find and Replace with, the scope (this story, the
// selection, the publication), whole words and match case; the matches by
// page in page order, each with its excerpt, the current one named with its
// paragraph style and its place among all of them. A match a change passes
// by is marked with the reason the engine gives (engine ADR 1390: locked,
// hidden, parent page, overset), and the line under the list says how many
// a change takes and which it passes by. Replace changes the current match;
// Review all opens the Replace all review, which states the exact count
// before the one batch runs. The current match is kept through edits and an
// undo (`FindState.anchor`).

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { CSSProperties } from "react";

import {
  changesTheDocument,
  type FindHit,
  type WorkerToMain,
} from "@paged-media/client";
import {
  displayName,
  useCanvasClient,
  useCollection,
  useDocument,
} from "@paged-media/shell";
import { color } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { eligibilityLine, REASON_LABEL } from "./eligibility-words";
import {
  contextParts,
  groupByPage,
  type GoToPageRow,
  type HitGroup,
} from "./find-model";
import {
  findNext,
  goToHit,
  openReview,
  replaceCurrent,
  runSearch,
  setFindOptions,
} from "./find-state";
import {
  Check,
  fieldKeys,
  M as FIND,
  ScopePick,
  status,
  statusText,
} from "./find-parts";
import { findDepsOf, useFind } from "./find-ui";

const M = defineMessages("app.findResults", {
  searchDocument: "Search document",
  replaceWith: "Replace with",
  results: "{count, plural, one {# result} other {# results}}",
  noResults: "No results",
  typeToSearch: "Type to search the document's text.",
  page: "Page {label}",
  noPage: "Not on a page",
  groupCount: "{count, plural, one {# match} other {# matches}}",
  pageShort: "p. {label}",
  matchOf: "Match {index} of {count}",
  reviewAll: "Review all {count}",
  replace: "Replace",
});

type StoryContentReply = {
  paragraphs: Array<{ paragraphStyle?: string }>;
};

/** The paragraph style of the current match's paragraph (a read of its
 *  story), or null while it is read or when it has none. */
function useParagraphStyleOf(hit: FindHit | null): string | null {
  const client = useCanvasClient();
  const styles = useCollection<{ selfId: string; name: string }>(
    "paragraphStyles",
  );
  const key = hit ? `${hit.storyId}|${hit.paragraph}` : "";
  const [read, setRead] = useState<{ key: string; style: string | null }>({
    key: "",
    style: null,
  });
  useEffect(() => {
    if (!key) return;
    const [storyId, paragraph] = key.split("|");
    let live = true;
    void client
      .send({ kind: "requestStoryContent", payload: { storyId: storyId! } })
      .then((reply: WorkerToMain) => {
        if (!live || reply.kind !== "storyContentResult") return;
        const content = (
          reply.payload as { content?: StoryContentReply | null }
        ).content;
        setRead({
          key,
          style: content?.paragraphs[Number(paragraph)]?.paragraphStyle ?? null,
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, key]);
  if (read.key !== key || !read.style) return null;
  const row = styles?.find((s) => s.selfId === read.style);
  return displayName(row?.name ?? read.style.replace(/^ParagraphStyle\//, ""));
}

/** The Navigation pane's Results tab (Find → Results). */
export function FindResultsPanel() {
  const strings = useStrings();
  const { state, store, deps, paged, scope } = useFind();
  const client = useCanvasClient();
  const { handle } = useDocument();
  const pages = useCollection<GoToPageRow>("pages") ?? [];
  const fieldRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  // Groups the user opened or closed; the current match's is open.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const o = state.options;

  // Cmd+F focuses the field (the command bumps `focusSearch`).
  useEffect(() => {
    if (state.focusSearch > 0) {
      fieldRef.current?.focus();
      fieldRef.current?.select();
    }
  }, [state.focusSearch]);

  // The hits follow the document: a search that ran is run again after an
  // edit, a beat later so a burst of typing searches once.
  const searched = state.searchedFor !== null;
  // The editor handle changes identity with its state; the search reads
  // the newest one when it runs, so the subscription outlives re-renders.
  const searchAgain = useEffectEvent(() => {
    if (paged) void runSearch(findDepsOf(paged, scope), store);
  });
  useEffect(() => {
    if (!searched) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = client.subscribe((msg) => {
      if (!changesTheDocument(msg)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(searchAgain, 200);
    });
    return () => {
      if (timer) clearTimeout(timer);
      off();
    };
  }, [client, searched]);

  const search = () => {
    if (deps) void runSearch(deps, store);
  };
  const act = (run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void run().finally(() => setBusy(false));
  };
  const hits = state.hits;
  const current = hits[state.current] ?? null;
  const currentStyle = useParagraphStyleOf(current);
  const pageIds = (handle?.pageIds ?? []).map(String);
  const groups = groupByPage(hits, pageIds);
  const labelOf = (g: HitGroup) => {
    if (g.position === null) return strings.t(M.noPage);
    const row = pages.find((p) => p.selfId === g.pageId);
    return strings.t(M.page, { label: row?.name ?? String(g.position) });
  };
  const shortLabel = (g: HitGroup) => {
    const row = pages.find((p) => p.selfId === g.pageId);
    return strings.t(M.pageShort, {
      label: row?.name ?? String(g.position ?? ""),
    });
  };
  const groupKey = (g: HitGroup) => g.pageId ?? "none";
  const isOpen = (g: HitGroup) =>
    folded[groupKey(g)] ??
    (current ? g.hits.includes(state.current) : groups.indexOf(g) === 0);

  return (
    <div
      data-find-results-panel={state.searchedFor === null ? "idle" : "searched"}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        padding: "8px 12px",
      }}
    >
      <input
        ref={fieldRef}
        type="search"
        data-find-search=""
        aria-label={strings.t(M.searchDocument)}
        placeholder={strings.t(M.searchDocument)}
        value={o.find}
        onChange={(e) => setFindOptions(store, { find: e.target.value })}
        onKeyDown={(e) =>
          fieldKeys(
            e,
            (shift) => {
              if (!deps) return;
              // Enter searches; again on the same text goes to the next hit.
              if (state.searchedFor === o.find && hits.length > 0)
                void findNext(deps, store, shift);
              else search();
            },
            () => setFindOptions(store, { find: "" }),
          )
        }
        className="pg-input"
        style={{ flex: 1, minWidth: 0 }}
      />
      <input
        type="text"
        data-find-replace-with=""
        aria-label={strings.t(M.replaceWith)}
        placeholder={strings.t(M.replaceWith)}
        value={o.replace}
        onChange={(e) => setFindOptions(store, { replace: e.target.value })}
        onKeyDown={(e) =>
          fieldKeys(
            e,
            () => {
              if (deps) act(() => replaceCurrent(deps, store));
            },
            () => {},
          )
        }
        className="pg-input"
        style={{ flex: 1, minWidth: 0 }}
      />
      <div
        style={{
          display: "flex",
          gap: 10,
          flexWrap: "wrap",
          fontSize: "var(--dock-text-2)",
        }}
      >
        <ScopePick options={o} set={(patch) => setFindOptions(store, patch)} />
        <Check
          id="wholeWord"
          label={strings.t(FIND.wholeWord)}
          on={o.wholeWord}
          set={(v) => setFindOptions(store, { wholeWord: v })}
        />
        <Check
          id="matchCase"
          label={strings.t(FIND.matchCase)}
          on={o.matchCase}
          set={(v) => setFindOptions(store, { matchCase: v })}
        />
      </div>
      <div data-find-count={hits.length} style={status}>
        {state.searchedFor === null
          ? strings.t(M.typeToSearch)
          : state.status?.kind === "noScope"
            ? statusText(strings, state.status)
            : hits.length === 0
              ? strings.t(M.noResults)
              : strings.t(M.results, { count: hits.length })}
      </div>
      {groups.map((g) => (
        <details
          key={groupKey(g)}
          open={isOpen(g)}
          data-find-page={g.position ?? "none"}
          onToggle={(e) => {
            const open = (e.currentTarget as HTMLDetailsElement).open;
            if (open === isOpen(g)) return;
            const key = groupKey(g);
            setFolded((f) => ({ ...f, [key]: open }));
          }}
        >
          <summary data-find-page-summary="" style={summary}>
            {labelOf(g)} · {strings.t(M.groupCount, { count: g.hits.length })}
          </summary>
          <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {g.hits.map((i) => {
              const hit = hits[i]!;
              const parts = contextParts(hit);
              const on = i === state.current;
              return (
                <li key={`${hit.storyId}:${hit.start}:${i}`}>
                  <button
                    type="button"
                    data-find-hit={i}
                    data-find-hit-skip={hit.skip ?? undefined}
                    aria-current={on ? "true" : undefined}
                    onClick={() => {
                      if (deps) void goToHit(deps, store, i);
                    }}
                    style={{
                      ...hitRow,
                      background: on ? color.primarySoft : "transparent",
                    }}
                  >
                    <span style={excerpt}>
                      <span style={{ color: color.mutedFg }}>
                        {parts.before}
                      </span>
                      <mark style={mark}>{parts.match}</mark>
                      <span style={{ color: color.mutedFg }}>
                        {parts.after}
                      </span>
                    </span>
                    <span data-find-hit-meta="" style={meta}>
                      {on
                        ? [
                            currentStyle,
                            strings.t(M.matchOf, {
                              index: i + 1,
                              count: hits.length,
                            }),
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : g.position === null
                          ? null
                          : shortLabel(g)}
                      {hit.skip ? (
                        <span data-find-skip-label="" style={skipBadge}>
                          {strings.t(REASON_LABEL[hit.skip])}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </details>
      ))}
      {hits.length > 0 ? (
        <div data-find-eligibility="" style={status}>
          {eligibilityLine(strings, hits)}
        </div>
      ) : null}
      {state.status?.kind === "skipped" ? (
        <div data-find-status="" role="status" style={status}>
          {statusText(strings, state.status)}
        </div>
      ) : null}
      {hits.length > 0 ? (
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
          <button
            type="button"
            data-find-review-all=""
            disabled={!deps || busy}
            onClick={() => openReview(store)}
            className="pg-outline-button"
          >
            {strings.t(M.reviewAll, { count: hits.length })}
          </button>
          <button
            type="button"
            data-find-replace-current=""
            disabled={!deps || busy}
            onClick={() => {
              if (deps) act(() => replaceCurrent(deps, store));
            }}
            className="pg-outline-button pg-primary-button"
          >
            {strings.t(M.replace)}
          </button>
        </div>
      ) : null}
    </div>
  );
}

const hitRow: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 1,
  width: "100%",
  textAlign: "left",
  padding: "4px 6px",
  border: "none",
  borderRadius: 4,
  cursor: "pointer",
  fontSize: "var(--dock-text)",
  lineHeight: 1.4,
  color: color.fg,
};
const excerpt: CSSProperties = {
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};
const meta: CSSProperties = {
  display: "flex",
  gap: 6,
  fontSize: "var(--dock-text-2)",
  color: color.mutedFg,
};
const skipBadge: CSSProperties = {
  color: "var(--status-warn, var(--pg-muted-fg))",
  fontWeight: 600,
};
const mark: CSSProperties = {
  background: "var(--pg-warning-bed)",
  color: "var(--pg-warning-fg)",
  borderRadius: 2,
  padding: "0 1px",
};
const summary: CSSProperties = {
  cursor: "pointer",
  fontSize: "var(--dock-text-2)",
  fontWeight: 600,
  padding: "4px 0",
};
