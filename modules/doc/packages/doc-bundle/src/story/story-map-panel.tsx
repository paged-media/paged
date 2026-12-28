/*
 * This file is part of paged (https://paged.media).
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

// Doc ADR 630 — the Story Map panel: every story's thread drawn as its
// frames, page by page, with where it stops — "Overset" when the last frame
// cannot hold the text, "Not placed" when no frame shows it. A frame goes
// to that frame (selected, its page brought into view — a jump the
// editor's Go back returns from, editor ADR 1211); an overset story's last
// frame is one press away; "Open story" opens the story as text.
//
// Direct Layout 26.06: the map reads the same facts as the host's Stories
// panel (15.02) — opening words, the frames in thread order with each
// page's PRINTED folio, the overset and unplaced stories — with All,
// Overset and Unplaced filters and a search by opening words. Each frame
// is a tab stop named by its order and folio ("Frame 2 · Continuation ·
// p. vi"); the arrow keys move along a thread. The Story view opened from
// a frame returns to it.

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";

import { useStrings } from "@paged-media/strings";

import { STORY } from "../messages.js";
import {
  frameRole,
  inFilter,
  matchesWords,
  type FrameRole,
  type MapFrame,
  type MapStory,
  type StoryFilter,
} from "./story-map-model.js";

/** What the panel needs from the host (activate wires the doors). */
export interface StoryMapDoors {
  /** The map, read again after every document change. */
  read(): Promise<MapStory[]>;
  onDidChange(listener: () => void): () => void;
  /** Select the frame and bring its page into view (a recorded jump). */
  goToFrame(frame: MapFrame): void;
  /** Open the story in the Story view; back in the layout, `from` (the
   *  frame the user was at) is selected again. */
  openStory(storyId: string, from?: MapFrame | null): void;
}

const ROLE: Record<FrameRole, string> = {
  only: STORY.roleOnly,
  opening: STORY.roleOpening,
  continuation: STORY.roleContinuation,
  last: STORY.roleLast,
};

const FILTERS: Array<[StoryFilter, string]> = [
  ["overset", STORY.filterOverset],
  ["all", STORY.filterAll],
  ["unplaced", STORY.filterUnplaced],
];

export function StoryMapPanel({ doors }: { doors: StoryMapDoors }) {
  const { t } = useStrings();
  const [map, setMap] = useState<MapStory[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState<StoryFilter>("all");
  const [query, setQuery] = useState("");
  // The frame the user is at (gone to, or focused): Open story returns to
  // it, and Go to frame goes there.
  const [at, setAt] = useState<MapFrame | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);
  useEffect(() => doors.onDidChange(() => setRevision((r) => r + 1)), [doors]);
  useEffect(() => {
    let live = true;
    void doors.read().then((m) => {
      if (live) setMap(m);
    });
    return () => {
      live = false;
    };
  }, [doors, revision]);

  if (!map) return <div style={pad}>{t(STORY.mapLoading)}</div>;
  if (map.length === 0)
    return (
      <div data-story-map="empty" style={pad}>
        {t(STORY.mapEmpty)}
      </div>
    );
  const overset = map.filter((s) => s.overset).length;
  const loose = map.filter((s) => s.disconnected).length;
  const shown = map.filter(
    (s) => inFilter(filter, s) && matchesWords(s, query),
  );
  const folio = (f: MapFrame) =>
    f.folio === null
      ? t(STORY.pasteboardShort)
      : t(STORY.pageShort, { page: f.folio });
  const go = (f: MapFrame) => {
    setAt(f);
    doors.goToFrame(f);
  };
  // The arrow keys move along a thread's frames (each is also a tab stop).
  const onFrameKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    const thread = e.currentTarget.closest("[data-story-map-thread]");
    const frames = [
      ...(thread?.querySelectorAll<HTMLButtonElement>(
        "[data-story-map-frame]",
      ) ?? []),
    ];
    const next = frames[frames.indexOf(e.currentTarget) + step];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };
  const goToLast = (s: MapStory) => {
    const last = s.frames[s.frames.length - 1]!;
    go(last);
    listRef.current
      ?.querySelector<HTMLButtonElement>(
        `[data-story-map-frame="${CSS.escape(last.frameId)}"]`,
      )
      ?.focus();
  };
  return (
    <div data-story-map="" style={pad}>
      <div role="tablist" aria-label={t(STORY.filterLabel)} style={tabs}>
        {FILTERS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            data-story-map-filter={id}
            onClick={() => setFilter(id)}
            style={filter === id ? { ...tab, ...tabOn } : tab}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <input
        type="search"
        value={query}
        placeholder={t(STORY.findByWords)}
        aria-label={t(STORY.findByWords)}
        onChange={(e) => setQuery(e.currentTarget.value)}
        data-story-map-search=""
        style={search}
      />
      <div data-story-map-summary role="status" style={summary}>
        {overset > 0
          ? t(STORY.needSpace, { count: overset })
          : t(STORY.mapSummary, { count: map.length })}
        {loose > 0 ? (
          <span style={warn}> · {t(STORY.mapLoose, { count: loose })}</span>
        ) : null}
      </div>
      {shown.length === 0 ? (
        <div data-story-map-none="" style={summary}>
          {t(STORY.noneShown)}
        </div>
      ) : null}
      <ol ref={listRef} style={list}>
        {shown.map((s) => {
          const from =
            at && s.frames.some((f) => f.frameId === at.frameId) ? at : null;
          return (
            <li
              key={s.storyId}
              data-story-map-story={s.storyId}
              data-overset={s.overset ? "true" : undefined}
              data-disconnected={s.disconnected ? "true" : undefined}
              style={row}
            >
              <div style={head}>
                <span style={preview} title={s.preview}>
                  {s.preview || t(STORY.emptyStory)}
                </span>
                <span style={meta}>
                  {t(STORY.frameCount, { count: s.frames.length })}
                  {s.overset ? ` · ${t(STORY.overset)}` : ""}
                </span>
              </div>
              <div
                role="list"
                aria-label={t(STORY.threadLabel)}
                data-story-map-thread={s.storyId}
                style={thread}
              >
                {s.disconnected ? (
                  <span data-story-map-loose style={{ ...badge, ...warnBadge }}>
                    {t(STORY.notPlaced)}
                  </span>
                ) : (
                  s.frames.map((f, i) => {
                    const label = t(STORY.frameLabel, {
                      n: i + 1,
                      role: t(ROLE[frameRole(i, s.frames.length)]),
                      page: folio(f),
                    });
                    return (
                      <span key={f.frameId} role="listitem" style={step}>
                        <button
                          type="button"
                          data-story-map-frame={f.frameId}
                          aria-current={
                            at?.frameId === f.frameId ? "location" : undefined
                          }
                          title={t(STORY.goToFrame, {
                            n: i + 1,
                            page:
                              f.folio === null ? t(STORY.pasteboard) : f.folio,
                          })}
                          onFocus={() => setAt(f)}
                          onClick={() => go(f)}
                          onKeyDown={onFrameKey}
                          style={
                            at?.frameId === f.frameId
                              ? { ...chip, ...chipOn }
                              : chip
                          }
                        >
                          {label}
                        </button>
                      </span>
                    );
                  })
                )}
              </div>
              {s.overset ? (
                <div style={oversetRow}>
                  <span style={danger}>{t(STORY.oversetBelowLast)}</span>
                  <button
                    type="button"
                    data-story-map-overset={s.storyId}
                    title={t(STORY.goToOverset)}
                    onClick={() => goToLast(s)}
                    style={{ ...chip, ...dangerBadge }}
                  >
                    {t(STORY.goToLast)}
                  </button>
                </div>
              ) : null}
              <div style={actions}>
                {!s.disconnected ? (
                  <button
                    type="button"
                    data-story-map-go={s.storyId}
                    onClick={() => go(from ?? s.frames[0]!)}
                    style={link}
                  >
                    {t(STORY.goToFrameAction)}
                  </button>
                ) : null}
                <button
                  type="button"
                  data-story-map-open={s.storyId}
                  onClick={() => doors.openStory(s.storyId, from)}
                  style={link}
                >
                  {t(STORY.openStory)}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The error colour as text: 4.5:1 on a panel in light and dark. */
const DANGER =
  "color-mix(in srgb, var(--status-error, #c1121f) 85%, var(--pg-fg, #1a1a1a))";
const pad: CSSProperties = { padding: 10, fontSize: 12 };
const tabs: CSSProperties = { display: "flex", gap: 4, marginBottom: 6 };
const tab: CSSProperties = {
  minHeight: 24,
  padding: "0 8px",
  borderRadius: 4,
  border: "1px solid var(--pg-field-outline, var(--chrome-border, #c9c9c4))",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
};
const tabOn: CSSProperties = {
  background: "var(--pg-selected-ref, #e8eefc)",
  color: "var(--pg-selected-ref-fg, inherit)",
};
const search: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  marginBottom: 6,
  font: "inherit",
};
const summary: CSSProperties = {
  marginBottom: 8,
  color: "var(--pg-muted-fg, #5b5b57)",
};
const list: CSSProperties = { listStyle: "none", margin: 0, padding: 0 };
const row: CSSProperties = {
  padding: "6px 0",
  borderBottom: "1px solid var(--chrome-border, #e2e2de)",
};
const head: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  marginBottom: 4,
};
const preview: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const meta: CSSProperties = {
  flex: "none",
  color: "var(--pg-muted-fg, #5b5b57)",
  fontVariantNumeric: "tabular-nums",
};
const thread: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 4,
};
const step: CSSProperties = { display: "inline-flex", alignItems: "center" };
const chip: CSSProperties = {
  minHeight: 24,
  padding: "0 8px",
  borderRadius: 12,
  border: "1px solid var(--chrome-border, #c9c9c4)",
  background: "var(--pg-bg, #ffffff)",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
};
const chipOn: CSSProperties = {
  border: "1px solid var(--pg-focus, #2b6cb0)",
};
const badge: CSSProperties = {
  padding: "2px 8px",
  borderRadius: 12,
};
const dangerBadge: CSSProperties = {
  border: "1px solid var(--status-error, #c1121f)",
  color: DANGER,
};
const warnBadge: CSSProperties = {
  border: "1px dashed var(--pg-warning-fg, #953912)",
  color: "var(--pg-warning-fg, #953912)",
};
const oversetRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  marginTop: 4,
};
const actions: CSSProperties = { display: "flex", gap: 6, marginTop: 4 };
const link: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--pg-link, var(--pg-primary, #2b6cb0))",
  font: "inherit",
  cursor: "pointer",
  minHeight: 24,
  padding: 0,
};
const danger: CSSProperties = { color: DANGER };
const warn: CSSProperties = { color: "var(--pg-warning-fg, #953912)" };
