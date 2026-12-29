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

// Stories (Direct Layout 15.02, with 17.12 Story status folded in, and the
// host side of the doc module's Story map, 26.06): every story by its
// opening words, the pages it crosses, its frames and whether it fits —
// "A single sheet of paper… · pp. 6–9 · 4 frames · 23 words overset" —
// never "Story 3" and a character count.
//
//   · Show: On spread (the stories with a frame on the spread in view),
//     All, Overset, Unplaced (in no frame); and a search over the
//     stories' text. A summary line counts the stories that need space.
//   · A row puts the caret at the story's head, selects its first frame
//     and brings it into view, and opens the story's DETAIL in place of
//     the list (`story-detail.tsx`, loaded on demand): its reading order
//     frame by frame, its last frame, the words that run past it with
//     Show overflow and Continue here, Read story (the Story view), and
//     the story's status (fit, language, reflow; 17.12). Back returns to
//     the list as it was: the same filter, search and scroll.
//
// The rows' words come from `story-facts.ts`, read per document revision
// from what the engine answers today; when the engine's StorySummary
// carries them (EN-2) the reads go and the rows stay.

import { Suspense, useLayoutEffect, useRef, useState } from "react";

import {
  CockpitPanelHeader,
  ComingSoon,
  groupSpreads,
  lazyPart,
  ListRows,
  type ListRowSpec,
  useCamera,
  useCanvasClient,
  useCollection,
  useContentSelection,
  useCurrentPage,
  useDocument,
  useEditorScope,
  useSelection,
} from "@paged-media/shell";
import type {
  PageSummary,
  SpreadSummary,
  StorySummary,
} from "@paged-media/client";
import { Segment, Segments } from "@paged-media/panel-kit";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { useAnimatedCamera } from "../../ui/useAnimatedCamera";
import {
  pageRange,
  summaryKey,
  useStoryFacts,
  type StoryFacts,
} from "./story-facts";
import { revealStoryStart, type RevealDeps } from "./story-reveal";

const StoryDetail = lazyPart(() =>
  import("./story-detail").then((m) => ({ default: m.StoryDetail })),
);

export const STORIES_WORDS = defineMessages("app.cockpitStoriesPanel", {
  stories: "Stories",
  loading: "Loading stories…",
  story: "Story {n}",
  empty: "Empty story",
  oversetBadge: "overset",
  noStories: "No stories yet",
  noStoriesBody:
    "This document carries no text stories. Place a text frame and type " +
    "to start one.",
  needSpace:
    "{count, plural, one {# story needs space} other {# stories need space}}",
  show: "Show",
  onSpread: "On spread",
  all: "All",
  oversetFilter: "Overset",
  unplacedFilter: "Unplaced",
  find: "Find text in the stories",
  none: "No story here",
  page: "p. {page}",
  pages: "pp. {range}",
  count: "{count, plural, one {# story} other {# stories}}",
  frames: "{count, plural, one {# frame} other {# frames}}",
  fits: "Fits",
  oversetWords: "{count, plural, one {# word overset} other {# words overset}}",
  overset: "Overset",
  unplaced: "Unplaced",
  reading: "Reading…",
});
const M = STORIES_WORDS;

/** Which stories the list shows. */
export type StoriesFilter = "spread" | "all" | "overset" | "unplaced";

/** "pp. 6–9 · 4 frames · 23 words overset", or what is known so far. */
export function storyLine(
  story: StorySummary,
  facts: StoryFacts | undefined,
  strings: Pick<Strings, "t">,
): string {
  if (!facts) return strings.t(M.reading);
  if (facts.frames.length === 0) return strings.t(M.unplaced);
  const folio = (page: number) =>
    facts.frames.find((f) => f.page === page)?.folio ?? String(page);
  const range = pageRange(facts.pages, folio);
  const parts = [
    range === null
      ? null
      : facts.pages.length > 1
        ? strings.t(M.pages, { range })
        : strings.t(M.page, { page: range }),
    strings.t(M.frames, { count: facts.frames.length }),
    story.overset
      ? facts.oversetWords !== null && facts.readFor === summaryKey(story)
        ? strings.t(M.oversetWords, { count: facts.oversetWords })
        : strings.t(M.overset)
      : strings.t(M.fits),
  ];
  return parts.filter(Boolean).join(" · ");
}

/** Whether `story` belongs under `filter`; `spreadPages` are the 1-based
 *  pages of the spread in view. */
export function inFilter(
  filter: StoriesFilter,
  story: StorySummary,
  facts: StoryFacts | undefined,
  spreadPages: readonly number[],
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "overset":
      return story.overset === true;
    case "unplaced":
      return facts !== undefined && facts.frames.length === 0;
    case "spread":
      return (
        facts !== undefined && facts.pages.some((p) => spreadPages.includes(p))
      );
  }
}

export function StoriesPanel() {
  return <StoriesView />;
}

/** The Stories view. Hosted (the document map's Stories view, 15.04) the
 *  host's search applies, it can open on a story, and its detail's Back
 *  can return to the host. */
export function StoriesView(props: {
  /** The host's search: given, the view has no title or search field of
   *  its own. */
  query?: string;
  /** Open this story's detail first. */
  initialStory?: string;
  /** Back from the detail, when the host takes it ... */
  onBack?: () => void;
  /** ... and the view it returns to, named on the Back button. */
  backTo?: string;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { handle } = useDocument();
  const { contentSelection, setContentSelection } = useContentSelection();
  const { setElementSelection, setElementGeometry } = useSelection();
  const scope = useEditorScope();
  const { camera, setCamera, viewportSize } = useCamera();
  const animateCamera = useAnimatedCamera(camera, setCamera);
  const stories = useCollection<StorySummary>("stories");
  const pages = useCollection<PageSummary>("pages");
  const spreads = useCollection<SpreadSummary>("spreads");
  const current = useCurrentPage();
  const facts = useStoryFacts(stories, pages);

  const [filter, setFilter] = useState<StoriesFilter>("all");
  const [ownQuery, setQuery] = useState("");
  const hosted = props.query !== undefined;
  const query = props.query ?? ownQuery;
  // The story whose detail shows in place of the list, and where the
  // list was scrolled when it opened (Back returns there).
  const [open, setOpen] = useState<string | null>(props.initialStory ?? null);
  const [scrollTop, setScrollTop] = useState(0);
  // The story Back returns from: its row takes the focus again.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (open !== null || !list) return;
    list.scrollTop = scrollTop;
    if (returnTo)
      list
        .querySelector<HTMLElement>(`[data-list-row="${CSS.escape(returnTo)}"]`)
        ?.focus();
  }, [open, scrollTop, returnTo]);

  const deps: RevealDeps = {
    scope,
    client,
    handle,
    viewportSize,
    setElementSelection,
    setElementGeometry,
    animateCamera,
  };

  if (stories === null) {
    return (
      <div
        data-stories-panel="loading"
        style={{ overflowY: "auto", height: "100%" }}
      >
        <CockpitPanelHeader title={strings.t(M.stories)} />
        <div className="pg-ui-xs" style={{ padding: "10px 12px" }}>
          {strings.t(M.loading)}
        </div>
      </div>
    );
  }

  const openStory = (storyId: string) => {
    setScrollTop(listRef.current?.scrollTop ?? 0);
    setOpen(storyId);
    setContentSelection({ storyId, start: 0, end: 0 });
    void revealStoryStart(deps, storyId);
  };

  const opened = open ? stories.find((s) => s.selfId === open) : undefined;
  if (opened) {
    return (
      <div
        data-stories-panel="detail"
        style={{ overflowY: "auto", height: "100%" }}
      >
        <Suspense
          fallback={
            <div className="pg-ui-xs" style={{ padding: "10px 12px" }}>
              {strings.t(M.reading)}
            </div>
          }
        >
          <StoryDetail
            story={opened}
            facts={facts?.get(opened.selfId)}
            title={titleOf(opened, facts?.get(opened.selfId), stories, strings)}
            line={storyLine(opened, facts?.get(opened.selfId), strings)}
            reveal={deps}
            backTo={props.onBack ? props.backTo : undefined}
            onBack={() => {
              if (props.onBack) return props.onBack();
              setReturnTo(opened.selfId);
              setOpen(null);
            }}
          />
        </Suspense>
      </div>
    );
  }

  // The 1-based pages of the spread in view.
  const entry = handle
    ? groupSpreads(handle.pageIds, spreads).find((e) =>
        e.pageIndices.includes(current.index),
      )
    : undefined;
  const spreadPages = (entry?.pageIndices ?? []).map((i) => i + 1);
  const needSpace = stories.filter((s) => s.overset).length;
  const q = query.trim().toLocaleLowerCase();
  const caretStory = contentSelection?.storyId ?? null;

  const rows: ListRowSpec[] = stories
    .filter((s) => inFilter(filter, s, facts?.get(s.selfId), spreadPages))
    .filter(
      (s) =>
        q === "" ||
        (facts?.get(s.selfId)?.text ?? "").toLocaleLowerCase().includes(q),
    )
    .map((s) => {
      const f = facts?.get(s.selfId);
      return {
        key: s.selfId,
        icon: "panel-character",
        primary: titleOf(s, f, stories, strings),
        secondary: storyLine(s, f, strings),
        badge: s.overset
          ? { label: strings.t(M.oversetBadge), tone: "error" as const }
          : undefined,
        selected: s.selfId === caretStory,
        chevron: true,
        onClick: () => openStory(s.selfId),
      };
    });

  const filters: Array<[StoriesFilter, string]> = [
    ["spread", strings.t(M.onSpread)],
    ["all", strings.t(M.all)],
    ["overset", strings.t(M.oversetFilter)],
    ["unplaced", strings.t(M.unplacedFilter)],
  ];

  return (
    <div
      ref={listRef}
      data-stories-panel="ready"
      style={{
        display: "flex",
        flexDirection: "column",
        overflowY: "auto",
        height: "100%",
      }}
    >
      {hosted ? null : (
        <CockpitPanelHeader
          title={strings.t(M.stories)}
          action={
            <span className="text-note text-muted-foreground">
              {strings.t(M.count, { count: stories.length })}
            </span>
          }
        />
      )}
      {stories.length === 0 ? (
        <ComingSoon icon="panel-character" title={strings.t(M.noStories)}>
          {strings.t(M.noStoriesBody)}
        </ComingSoon>
      ) : (
        <>
          <Segments
            look="views"
            className="mx-3 mt-3"
            label={strings.t(M.show)}
            data-stories-filter={filter}
          >
            {filters.map(([id, label]) => (
              <Segment
                key={id}
                pressed={filter === id}
                data-stories-filter-choice={id}

                onClick={() => setFilter(id)}
              >
                {label}
              </Segment>
            ))}
          </Segments>
          {hosted ? null : (
            <input
              type="search"
              aria-label={strings.t(M.find)}
              placeholder={strings.t(M.find)}
              data-stories-search=""
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pg-input mx-3 mt-2"
            />
          )}
          {needSpace > 0 && (
            <button
              type="button"
              data-stories-overset-summary
              className="pg-text-button mx-3 mt-1 self-start p-0"
              style={{ color: "var(--status-error)" }}
              onClick={() => setFilter("overset")}
            >
              {strings.t(M.needSpace, { count: needSpace })}
            </button>
          )}
          <div data-story-list>
            <ListRows
              rows={rows}
              label={strings.t(M.stories)}
              emptyText={strings.t(M.none)}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** A story's name in the list: its opening words; "Story n" until they
 *  are read; "Empty story" for none. */
function titleOf(
  story: StorySummary,
  facts: StoryFacts | undefined,
  all: readonly StorySummary[],
  strings: Pick<Strings, "t">,
): string {
  if (facts?.excerpt) return facts.excerpt;
  if (facts?.excerpt === "") return strings.t(M.empty);
  return strings.t(M.story, {
    n: all.findIndex((s) => s.selfId === story.selfId) + 1,
  });
}
