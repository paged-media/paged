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

// The document map's navigation lenses (editor ADR "Page lenses and
// semantic zoom"; the redesign strategy's §4.3): one panel, six ways to
// find a place in the same document, one search over all of them.
//
//   Pages      the spreads and their pages (the map's own list)
//   Structure  sections, headings, bookmarks and stories. The headings
//              (Direct Layout 22.14) show their level, title and folio,
//              open and close under their top level, keep their section
//              in a search, and go by their anchor: a click finds the
//              heading's paragraph where it is now, so a page inserted
//              before it moves the destination with it. An overset story
//              sits under its heading with its overset words and last
//              frame; a click reveals it (15.04).
//   Stories    the Stories view (panels/structure/stories-panel.tsx),
//              hosted: a story revealed from Structure opens on its
//              detail, and Back returns to Structure as it was (15.04)
//   Layers     the Layers view (panels/structure/layers-panel.tsx), the
//              one tree of the layers and their objects (15.06, 22.13)
//   Issues     the pages with problems: missing and low-resolution links,
//              overset stories, the last preflight's findings; problems
//              that belong to no page (missing fonts) as one document row
//   Data       the records a data binding placed, where they landed (only
//              while the document has a binding)
//
// A click navigates (an explicit navigation: Back returns, editor ADR
// 1211) and, for an object, selects it; it never changes the document.
// Each lens reads only while it is shown. Pure helpers are exported for
// the tests.

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import {
  capitalise,
  elementOfPlacement,
  useCanvasClient,
  useContentSelection,
  useCheckView,
  useCollection,
  useDataRevision,
  useDataService,
  useDeclaredPageNoun,
  useDocument,
  usePublicationIssues,
  type PageNoun,
  type PublicationIssue,
} from "@paged-media/shell";
import type {
  ElementId,
  LinkSummary,
  PageSummary,
  PreflightFinding,
  SectionSummary,
  StorySummary,
} from "@paged-media/client";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { elementKey } from "../structure/layer-objects";
import { paragraphStart, readStoryText } from "../../ui/story-text";
import type { StoryFacts } from "../structure/story-facts";

export const M = defineMessages("app.pageLenses", {
  lenses: "Navigation lens",
  pages: "Pages",
  structure: "Structure",
  layers: "Layers",
  issues: "Issues",
  data: "Data",
  search: "Search pages, sections, headings, objects",
  sections: "Sections",
  headings: "Headings",
  openBranch: "Show what is under {title}",
  closeBranch: "Hide what is under {title}",
  /** An overset story's row under its heading. */
  issueName: "{story}, {state}, under {heading}",
  oversetWords: "{count, plural, one {# word overset} other {# words overset}}",
  oversetStory: "overset",
  lastFrame: "Last frame p. {page}",
  /** A heading row's folio. */
  headingPage: "p. {page}",
  /** A heading's place in its section, in a search result. */
  trail: "{trail} › {title}",
  headingName: "Level {level} heading {title}, page {page}",
  headingNameIn: "Level {level} heading {title}, in {trail}, page {page}",
  noHeadings:
    "No headings yet. A paragraph is a heading when the name of its " +
    "paragraph style says Heading or Title; a number at the end of the " +
    "name is its level (Heading 2).",
  bookmarks: "Bookmarks",
  stories: "Stories",
  story: "Story {n}",
  storyMeta:
    "{chars, plural, one {# character} other {# characters}}{overset, select, true { · overset} other {}}",
  page: "Page {n}",
  /** A page under the noun its document declares (extensions ADR 1111). */
  pageNamed: "{noun} {n}",
  noLayer: "Layer",
  untitledLayer: "Layer {n}",
  hidden: "hidden",
  locked: "locked",
  nothing: "Nothing matches.",
  empty: "Nothing here in this document.",
  noIssues: "No problems found on any page.",
  documentRow: "Document",
  missingLinks: "{count, plural, one {# missing link} other {# missing links}}",
  lowRes:
    "{count, plural, one {# low-resolution image} other {# low-resolution images}}",
  overset: "{count, plural, one {# overset story} other {# overset stories}}",
  preflight:
    "{count, plural, one {# preflight finding} other {# preflight findings}}",
  missingFonts: "{count, plural, one {# missing font} other {# missing fonts}}",
  preflightNotRun: "Preflight has not run: Validate output adds its findings.",
  record: "Record {n}",
  noPlacements: "The binding places nothing yet.",
});

export type LensId =
  "pages" | "structure" | "stories" | "layers" | "issues" | "data";

/** The lenses in their order; Data only with a binding. */
export function lensesFor(hasData: boolean): LensId[] {
  const all: LensId[] = ["pages", "structure", "stories", "layers", "issues"];
  return hasData ? [...all, "data"] : all;
}

/** Does `text` match the search `query` (case-insensitive, trimmed)? An
 *  empty query matches everything. */
export function matches(
  query: string,
  ...text: Array<string | null | undefined>
) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return text.some((t) => (t ?? "").toLowerCase().includes(q));
}

/** What the lenses do on a click. */
export interface LensActions {
  /** Fit page `index` (an explicit navigation). */
  goToPage(index: number): void;
  /** Select the page items and bring their page into view. */
  selectAndShow(ids: ElementId[]): void;
}

interface LensProps {
  query: string;
  actions: LensActions;
}

// ───────────────────────────────────────────────────────── tabs

export function LensTabs({
  lens,
  lenses,
  onLens,
}: {
  lens: LensId;
  lenses: readonly LensId[];
  onLens: (lens: LensId) => void;
}) {
  const strings = useStrings();
  const noun = useDeclaredPageNoun();
  return (
    <div
      role="tablist"
      aria-label={strings.t(M.lenses)}
      data-page-lenses=""
      style={{ display: "flex", gap: 2, padding: "0 12px 8px" }}
    >
      {lenses.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={lens === id}
          data-page-lens={id}
          title={lensLabel(id, strings, noun)}
          onClick={() => onLens(id)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            e.preventDefault();
            const i = lenses.indexOf(id);
            const next =
              lenses[
                (i + (e.key === "ArrowRight" ? 1 : -1) + lenses.length) %
                  lenses.length
              ]!;
            onLens(next);
            (
              e.currentTarget.parentElement?.querySelector(
                `[data-page-lens="${next}"]`,
              ) as HTMLElement | null
            )?.focus();
          }}
          tabIndex={lens === id ? 0 : -1}
          style={{
            // As wide as its word, not a fifth each: in a narrow dock the
            // short names leave their room to "Structure".
            flex: "1 1 auto",
            minWidth: 0,
            height: 24,
            padding: "0 4px",
            border: "none",
            borderRadius: "var(--radius-md)",
            background: lens === id ? "var(--pg-muted)" : "transparent",
            color: lens === id ? "var(--pg-fg)" : "var(--pg-muted-fg)",
            fontWeight: lens === id ? 600 : 400,
            fontSize: 11.5,
            fontFamily: "var(--font-sans)",
            cursor: "pointer",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {lensLabel(id, strings, noun)}
        </button>
      ))}
    </div>
  );
}

/** A view's name: Pages under the noun the document declares for its
 *  pages ("Slides", extensions ADR 1111). */
export function lensLabel(
  id: LensId,
  strings: Strings,
  noun: PageNoun | null,
): string {
  return id === "pages" && noun ? capitalise(noun.other) : strings.t(M[id]);
}

// ───────────────────────────────────────────────────── shared rows

function Heading({ children }: { children: ReactNode }) {
  return (
    <div className="pg-label" style={{ padding: "8px 8px 4px" }}>
      {children}
    </div>
  );
}

function Row(props: {
  testId: string;
  label: string;
  /** The row's accessible name, when its words alone say too little. */
  name?: string;
  /** A heading's level. */
  level?: number;
  /** The place last gone to. */
  current?: boolean;
  meta?: string | null;
  indent?: number;
  tone?: "warn" | "error";
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      data-lens-row={props.testId}
      data-heading-level={props.level}
      data-current={props.current || undefined}
      aria-label={props.name}
      aria-current={props.current ? "location" : undefined}
      disabled={props.disabled || !props.onClick}
      onClick={props.onClick}
      style={{
        display: "flex",
        alignItems: "baseline",
        gap: 8,
        width: "100%",
        padding: `5px 8px 5px ${8 + (props.indent ?? 0) * 12}px`,
        border: "none",
        borderRadius: "var(--radius-md)",
        background: props.current ? "var(--selected-bg)" : "transparent",
        color: "var(--pg-fg)",
        textAlign: "left",
        cursor: props.onClick && !props.disabled ? "pointer" : "default",
        fontFamily: "var(--font-sans)",
        fontSize: 12.5,
      }}
    >
      {props.tone && (
        <span
          aria-hidden
          style={{
            width: 7,
            height: 7,
            borderRadius: 999,
            flexShrink: 0,
            background:
              props.tone === "error"
                ? "var(--status-error)"
                : "var(--status-review)",
          }}
        />
      )}
      <span style={ellipsis}>{props.label}</span>
      {props.meta && (
        <span
          className="pg-mono-meta"
          style={{ marginLeft: "auto", flexShrink: 0 }}
        >
          {props.meta}
        </span>
      )}
    </button>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div
      className="pg-ui-xs"
      style={{ padding: "8px", color: "var(--pg-muted-fg)" }}
    >
      {children}
    </div>
  );
}

const ellipsis: CSSProperties = {
  minWidth: 0,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

/** "Page 3" — or "Slide 3" under the noun the document declares for its
 *  pages (extensions ADR 1111). */
export function pageWord(
  strings: Strings,
  noun: PageNoun | null,
  n: string | number,
): string {
  return noun
    ? strings.t(M.pageNamed, { noun: capitalise(noun.one), n })
    : strings.t(M.page, { n });
}

/** The page number a reader sees for page `index`: its folio (the name
 *  InDesign shows, "iv", "A-2") when it has one, else its position. */
export function pageLabel(
  index: number,
  page: Pick<PageSummary, "name"> | undefined,
): string {
  return page?.name ? page.name : String(index + 1);
}

// ───────────────────────────────────────────────────── Structure

/** The headings the resolver numbered, in document order: text, level
 *  and page. */
export function headingsOf(
  numbering: Record<
    string,
    {
      text?: string | null;
      level?: number | null;
      pageId?: string | null;
      pageNumber: number;
    }
  >,
  pageIds: ReadonlyArray<string>,
): Array<{ id: string; text: string; level: number; pageIndex: number }> {
  const out: Array<{
    id: string;
    text: string;
    level: number;
    pageIndex: number;
  }> = [];
  for (const [id, pos] of Object.entries(numbering)) {
    const level = pos.level ?? 0;
    if (level <= 0 || !pos.pageId) continue;
    const pageIndex = pageIds.indexOf(pos.pageId);
    if (pageIndex < 0) continue;
    out.push({ id, text: pos.text ?? "", level, pageIndex });
  }
  return out.sort(
    (a, b) =>
      a.pageIndex - b.pageIndex ||
      a.id.localeCompare(b.id, undefined, { numeric: true }),
  );
}

/** A heading anchor's story and paragraph (`h:<story>:<paragraph>`, the
 *  resolver's heading anchors); null for any other anchor. */
export function anchorOf(
  id: string,
): { storyId: string; paragraph: number } | null {
  const m = /^h:(.+):(\d+)$/.exec(id);
  return m ? { storyId: m[1]!, paragraph: Number(m[2]) } : null;
}

/** Each heading with the titles of the headings it sits under (the
 *  nearest one of each lower level before it): its section. */
export function withSections<T extends { text: string; level: number }>(
  headings: ReadonlyArray<T>,
): Array<T & { trail: string[] }> {
  const open: Array<{ level: number; text: string }> = [];
  return headings.map((h) => {
    while (open.length > 0 && open[open.length - 1]!.level >= h.level)
      open.pop();
    const trail = open.map((o) => o.text);
    open.push({ level: h.level, text: h.text });
    return { ...h, trail };
  });
}

/** What the Structure lens keeps while another view shows (the document
 *  map holds it, so Back finds it as it was): the top-level headings the
 *  reader closed, and the heading last gone to. */
export interface StructureState {
  readonly closed: readonly string[];
  readonly current: string | null;
}

export const NO_STRUCTURE_STATE: StructureState = { closed: [], current: null };

/** The heading each overset story falls under: the last heading (in
 *  reading order) on or before the story's first page; none (`null`) for
 *  a story before every heading or on no page. */
export function storiesUnderHeadings(
  headings: ReadonlyArray<{ id: string; pageIndex: number }>,
  stories: ReadonlyArray<{ storyId: string; pageIndex: number | null }>,
): Map<string | null, string[]> {
  const out = new Map<string | null, string[]>();
  for (const s of stories) {
    let under: string | null = null;
    if (s.pageIndex !== null)
      for (const h of headings) if (h.pageIndex <= s.pageIndex) under = h.id;
    const list = out.get(under) ?? [];
    list.push(s.storyId);
    out.set(under, list);
  }
  return out;
}

/** One row of the headings tree. */
export interface HeadingTreeRow<H> {
  heading: H;
  /** A top-level heading with something under it: it opens and closes. */
  branch: boolean;
  /** The top-level heading it sits under (itself for one; null before
   *  the first). */
  top: string | null;
  /** The overset stories drawn under it. */
  issues: string[];
}

/**
 * The headings as a tree of their top level (Direct Layout 15.04, 22.14):
 * each top-level heading a branch over the headings and overset stories
 * after it, up to the next one. A closed branch hides what is under it, in
 * a search too, so what the reader closed stays closed. In a search
 * (`hit` given) a heading shows when it matches or a story under it does
 * (`issueHit`), and a branch when anything under it shows.
 */
export function headingTree<H extends { id: string; level: number }>(
  headings: readonly H[],
  issuesUnder: ReadonlyMap<string | null, readonly string[]>,
  closed: ReadonlySet<string>,
  hit: ((h: H) => boolean) | null,
  issueHit: ((h: H, storyId: string) => boolean) | null,
): Array<HeadingTreeRow<H>> {
  if (headings.length === 0) return [];
  const topLevel = Math.min(...headings.map((h) => h.level));
  const groups: Array<{ top: H | null; members: H[] }> = [];
  for (const h of headings) {
    if (h.level === topLevel) groups.push({ top: h, members: [] });
    else if (groups.length === 0) groups.push({ top: null, members: [h] });
    else groups[groups.length - 1]!.members.push(h);
  }
  const issuesOf = (h: H) =>
    (issuesUnder.get(h.id) ?? []).filter((s) => !issueHit || issueHit(h, s));
  const out: Array<HeadingTreeRow<H>> = [];
  for (const { top, members } of groups) {
    const shown = members
      .map((m) => ({ m, issues: issuesOf(m) }))
      .filter(({ m, issues }) => !hit || hit(m) || issues.length > 0);
    if (top) {
      const issues = issuesOf(top);
      if (hit && !hit(top) && issues.length === 0 && shown.length === 0)
        continue;
      const open = !closed.has(top.id);
      out.push({
        heading: top,
        branch:
          members.length > 0 || (issuesUnder.get(top.id) ?? []).length > 0,
        top: top.id,
        issues: open ? issues : [],
      });
      if (!open) continue;
    }
    for (const { m, issues } of shown)
      out.push({ heading: m, branch: false, top: top?.id ?? null, issues });
  }
  return out;
}

export function StructureLens({
  query,
  actions,
  facts,
  state,
  onState,
  onRevealStory,
}: LensProps & {
  /** The stories' facts (`useStoryFacts`), read by the map so they are
   *  there when the view comes back. */
  facts: ReadonlyMap<string, StoryFacts> | null;
  state: StructureState;
  onState: (next: StructureState) => void;
  /** Show an overset story where it can be fixed (the map's Stories
   *  view, on its detail). */
  onRevealStory: (storyId: string) => void;
}) {
  const strings = useStrings();
  const noun = useDeclaredPageNoun();
  const client = useCanvasClient();
  const { handle, resolution } = useDocument();
  const sections = useCollection<SectionSummary>("sections") ?? [];
  const stories = useCollection<StorySummary>("stories");
  const bookmarks =
    useCollection<{
      selfId: string;
      name: string;
      destinationPage?: string | null;
    }>("bookmarks") ?? [];
  const pages = useCollection<PageSummary>("pages") ?? [];
  const { setContentSelection } = useContentSelection();
  const pageIds = (handle?.pageIds ?? []).map(String);
  const headings = withSections(
    resolution ? headingsOf(resolution.numbering, pageIds) : [],
  );
  const closed = new Set(state.closed);
  const folio = (index: number) =>
    pageLabel(
      index,
      pages.find((p) => p.index === index + 1),
    );
  const q = query.trim();

  // By the anchor: where the heading is in this render's resolution (a
  // page inserted before it has moved it), and the caret at the start of
  // its paragraph.
  const goToHeading = (id: string) => {
    onState({ ...state, current: id });
    const pos = resolution?.numbering[id];
    const index = pos?.pageId ? pageIds.indexOf(String(pos.pageId)) : -1;
    if (index >= 0) actions.goToPage(index);
    const anchor = anchorOf(id);
    if (!anchor) return;
    void readStoryText(client, anchor.storyId)
      .then((story) => {
        if (!story) return;
        const start = paragraphStart(story, anchor.paragraph);
        setContentSelection({ storyId: anchor.storyId, start, end: start });
      })
      .catch(() => {});
  };
  const toggle = (id: string) =>
    onState({
      ...state,
      closed: closed.has(id)
        ? state.closed.filter((c) => c !== id)
        : [...state.closed, id],
    });

  const revealStory = (storyId: string) => {
    void client
      .frameChain(storyId)
      .then((chain) => {
        const first = chain[0];
        if (first)
          actions.selectAndShow([
            { kind: "textFrame", id: first.frameId } as ElementId,
          ]);
      })
      .catch(() => {});
  };
  // An overset story: its last frame, where the text runs out, selected
  // and shown, and the story opened where it can be fixed. The facts come
  // in after the row (they read every story's text and flow): a click
  // before they have asks the story's frame chain for its last frame.
  const revealIssue = (storyId: string) => {
    const f = facts?.get(storyId);
    const last = f?.frames[f.frames.length - 1]?.frameId ?? null;
    const show = (frameId: string) =>
      actions.selectAndShow([{ kind: "textFrame", id: frameId } as ElementId]);
    if (last) show(last);
    else
      void client
        .frameChain(storyId)
        .then((chain) => {
          const end = chain[chain.length - 1];
          if (end) show(end.frameId);
        })
        .catch(() => {});
    onRevealStory(storyId);
  };

  // The overset stories go under their heading; the rest stay in the
  // list of stories below.
  const storyById = new Map((stories ?? []).map((s, i) => [s.selfId, i]));
  const under = storiesUnderHeadings(
    headings,
    (stories ?? [])
      .filter((s) => s.overset)
      .map((s) => {
        const first = facts?.get(s.selfId)?.pages[0];
        return {
          storyId: s.selfId,
          pageIndex: first === undefined ? null : first - 1,
        };
      }),
  );
  const placed = new Set(
    [...under.entries()].filter(([h]) => h !== null).flatMap(([, ids]) => ids),
  );
  const storyName = (storyId: string) =>
    facts?.get(storyId)?.excerpt ||
    strings.t(M.story, { n: (storyById.get(storyId) ?? 0) + 1 });
  const issueMeta = (storyId: string) => {
    const f = facts?.get(storyId);
    const last = f?.frames[f.frames.length - 1];
    return [
      f && f.oversetWords !== null
        ? strings.t(M.oversetWords, { count: f.oversetWords })
        : strings.t(M.oversetStory),
      last?.page
        ? strings.t(M.lastFrame, { page: last.folio ?? last.page })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const sectionRows = sections.filter((s) =>
    matches(query, s.prefix, String((s.startPageIndex ?? -1) + 1)),
  );
  const tree = headingTree(
    headings,
    under,
    closed,
    q ? (h) => matches(query, h.text, folio(h.pageIndex)) : null,
    q
      ? (h, storyId) =>
          matches(query, h.text) || matches(query, facts?.get(storyId)?.text)
      : null,
  );
  const topLevel = Math.min(...headings.map((h) => h.level));
  const bookmarkRows = bookmarks.filter((b) => matches(query, b.name));
  const storyRows = (stories ?? [])
    .filter((s) => !placed.has(s.selfId))
    .map((s) => ({ s, label: storyName(s.selfId) }))
    .filter(({ s, label }) =>
      matches(query, label, facts?.get(s.selfId)?.text),
    );
  const total =
    sectionRows.length + tree.length + bookmarkRows.length + storyRows.length;

  return (
    <div data-lens-body="structure">
      {sectionRows.length > 0 && <Heading>{strings.t(M.sections)}</Heading>}
      {sectionRows.map((s) => (
        <Row
          key={s.selfId}
          testId={`section:${s.selfId}`}
          label={s.prefix || "§"}
          meta={
            s.startPageIndex != null
              ? pageWord(strings, noun, s.startPageIndex + 1)
              : null
          }
          onClick={
            s.startPageIndex != null
              ? () => actions.goToPage(s.startPageIndex!)
              : undefined
          }
        />
      ))}
      {tree.length > 0 && <Heading>{strings.t(M.headings)}</Heading>}
      {tree.map(({ heading: h, branch, top, issues }) => {
        const isTop = top === h.id;
        // Under its top-level heading, a row's section is that branch; in
        // a search the headings between may be hidden, so it says the
        // rest of its trail ("Printmaking › In the studio" under Part 2).
        const trail = h.trail.slice(isTop || top === null ? 0 : 1);
        const label =
          q && trail.length > 0
            ? strings.t(M.trail, { trail: trail.join(" › "), title: h.text })
            : h.text;
        const indent = isTop ? 0 : q ? 1 : h.level - topLevel;
        return (
          <div key={h.id} data-lens-heading-group={h.id}>
            <div style={{ display: "flex", alignItems: "center" }}>
              {branch ? (
                <button
                  type="button"
                  data-lens-branch={h.id}
                  aria-expanded={!closed.has(h.id)}
                  aria-label={strings.t(
                    closed.has(h.id) ? M.openBranch : M.closeBranch,
                    { title: h.text },
                  )}
                  onClick={() => toggle(h.id)}
                  style={toggleStyle}
                >
                  {closed.has(h.id) ? "▸" : "▾"}
                </button>
              ) : (
                <span aria-hidden style={toggleStyle} />
              )}
              <Row
                testId={`heading:${h.id}`}
                label={label}
                name={strings.t(
                  h.trail.length > 0 ? M.headingNameIn : M.headingName,
                  {
                    level: h.level,
                    title: h.text,
                    trail: h.trail.join(" › "),
                    page: folio(h.pageIndex),
                  },
                )}
                indent={indent}
                level={h.level}
                current={state.current === h.id}
                meta={strings.t(M.headingPage, { page: folio(h.pageIndex) })}
                onClick={() => goToHeading(h.id)}
              />
            </div>
            {issues.map((storyId) => (
              <div key={storyId} style={{ display: "flex" }}>
                <span aria-hidden style={toggleStyle} />
                <Row
                  testId={`story:${storyId}`}
                  label={storyName(storyId)}
                  name={strings.t(M.issueName, {
                    story: storyName(storyId),
                    state: issueMeta(storyId),
                    heading: h.text,
                  })}
                  indent={indent + 1}
                  tone="error"
                  meta={issueMeta(storyId)}
                  onClick={() => revealIssue(storyId)}
                />
              </div>
            ))}
          </div>
        );
      })}
      {bookmarkRows.length > 0 && <Heading>{strings.t(M.bookmarks)}</Heading>}
      {bookmarkRows.map((b) => {
        const index = b.destinationPage
          ? pageIds.indexOf(b.destinationPage)
          : -1;
        return (
          <Row
            key={b.selfId}
            testId={`bookmark:${b.selfId}`}
            label={b.name}
            meta={index >= 0 ? pageWord(strings, noun, index + 1) : null}
            onClick={index >= 0 ? () => actions.goToPage(index) : undefined}
          />
        );
      })}
      {storyRows.length > 0 && <Heading>{strings.t(M.stories)}</Heading>}
      {storyRows.map(({ s, label }) => (
        <Row
          key={s.selfId}
          testId={`story:${s.selfId}`}
          label={label}
          tone={s.overset ? "error" : undefined}
          meta={
            s.overset
              ? issueMeta(s.selfId)
              : strings.t(M.storyMeta, {
                  chars: s.characterCount,
                  overset: "false",
                })
          }
          onClick={() =>
            s.overset ? revealIssue(s.selfId) : revealStory(s.selfId)
          }
        />
      ))}
      {total === 0 && <Note>{strings.t(q ? M.nothing : M.empty)}</Note>}
      {headings.length === 0 && !q && (
        <div data-lens-no-headings="">
          <Note>{strings.t(M.noHeadings)}</Note>
        </div>
      )}
    </div>
  );
}

const toggleStyle: CSSProperties = {
  width: 18,
  flexShrink: 0,
  alignSelf: "stretch",
  border: "none",
  background: "transparent",
  color: "var(--pg-muted-fg)",
  cursor: "pointer",
  fontSize: 10,
  padding: 0,
};

// ───────────────────────────────────────────────────────── Issues

/** One page's problems. */
export interface PageIssues {
  pageIndex: number;
  missingLinks: ElementId[];
  lowRes: ElementId[];
  overset: ElementId[];
  preflight: PageFinding[];
}

/** A check's finding as the lens counts it (the PDF check's, from the
 *  check-result store). */
export type PageFinding = Pick<PreflightFinding, "code" | "message"> & {
  severity: string;
  pageIndex?: number | null;
};

/** Low resolution: an image placed at under this many effective ppi. */
export const LOW_RES_PPI = 150;

const HOST_KIND: Record<string, ElementId["kind"]> = {
  Rectangle: "rectangle",
  Oval: "oval",
  Polygon: "polygon",
  GraphicLine: "graphicLine",
};

/** The page items that hold a problem, by kind, before their pages are
 *  known: missing links' and low-resolution links' host frames. */
export function linkProblemHosts(links: ReadonlyArray<LinkSummary>): {
  missing: ElementId[];
  lowRes: ElementId[];
} {
  const missing: ElementId[] = [];
  const lowRes: ElementId[] = [];
  for (const l of links) {
    const kind = l.hostKind ? HOST_KIND[l.hostKind] : undefined;
    if (!kind || !l.hostSelfId) continue;
    const id = { kind, id: l.hostSelfId } as ElementId;
    if (l.status === "missing") missing.push(id);
    else if (
      typeof l.effectivePpi === "number" &&
      l.effectivePpi > 0 &&
      l.effectivePpi < LOW_RES_PPI
    )
      lowRes.push(id);
  }
  return { missing, lowRes };
}

/** Group the located problems by page, pages in order. */
export function issuesByPage(
  pageIds: ReadonlyArray<string>,
  located: ReadonlyArray<{
    kind: "missingLinks" | "lowRes" | "overset";
    id: ElementId;
    pageId: string | null;
  }>,
  preflight: ReadonlyArray<PageFinding>,
): PageIssues[] {
  const byIndex = new Map<number, PageIssues>();
  const at = (pageIndex: number) => {
    let p = byIndex.get(pageIndex);
    if (!p) {
      p = {
        pageIndex,
        missingLinks: [],
        lowRes: [],
        overset: [],
        preflight: [],
      };
      byIndex.set(pageIndex, p);
    }
    return p;
  };
  for (const l of located) {
    const i = l.pageId ? pageIds.indexOf(l.pageId) : -1;
    if (i < 0) continue;
    at(i)[l.kind].push(l.id);
  }
  for (const f of preflight) {
    if (f.pageIndex == null || f.pageIndex < 0 || f.pageIndex >= pageIds.length)
      continue;
    at(f.pageIndex).preflight.push(f);
  }
  return [...byIndex.values()].sort((a, b) => a.pageIndex - b.pageIndex);
}

/** The located problems, from the editor's one gathering of the
 *  publication's issues (editor ADR 1223): the issue markers, Publication
 *  health and this lens read the same issues, so their counts agree and
 *  the frames are placed once. A low-resolution picture whose link is
 *  missing counts as missing here. */
export function locatedFromIssues(
  issues: ReadonlyArray<PublicationIssue>,
): Array<{
  kind: "missingLinks" | "lowRes" | "overset";
  id: ElementId;
  pageId: string | null;
}> {
  const KIND = {
    "missing-link": "missingLinks",
    "low-res": "lowRes",
    overset: "overset",
  } as const;
  const missing = new Set(
    issues
      .filter((i) => i.kind === "missing-link" && i.element)
      .map((i) => elementKey(i.element!)),
  );
  const out: Array<{
    kind: "missingLinks" | "lowRes" | "overset";
    id: ElementId;
    pageId: string | null;
  }> = [];
  for (const i of issues) {
    if (!i.element) continue;
    const kind = KIND[i.kind as keyof typeof KIND];
    if (!kind) continue;
    if (kind === "lowRes" && missing.has(elementKey(i.element))) continue;
    out.push({ kind, id: i.element, pageId: i.pageId ?? null });
  }
  return out;
}

export function IssuesLens({ query, actions }: LensProps) {
  const strings = useStrings();
  const noun = useDeclaredPageNoun();
  const { handle } = useDocument();
  const pages = useCollection<PageSummary>("pages") ?? [];
  const fonts = useCollection<{ isMissing?: boolean }>("fonts") ?? [];
  const preflight = useCheckView("pdf");
  const located = locatedFromIssues(usePublicationIssues().issues);

  const pageIds = (handle?.pageIds ?? []).map(String);
  const rows = issuesByPage(
    pageIds,
    located,
    preflight.result?.findings ?? [],
  ).filter((p) =>
    matches(query, String(p.pageIndex + 1), pages[p.pageIndex]?.name),
  );
  const missingFonts = fonts.filter((f) => f.isMissing).length;
  const summary = (p: PageIssues) =>
    [
      p.missingLinks.length > 0
        ? strings.t(M.missingLinks, { count: p.missingLinks.length })
        : null,
      p.lowRes.length > 0
        ? strings.t(M.lowRes, { count: p.lowRes.length })
        : null,
      p.overset.length > 0
        ? strings.t(M.overset, { count: p.overset.length })
        : null,
      p.preflight.length > 0
        ? strings.t(M.preflight, { count: p.preflight.length })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  const errorTone = (p: PageIssues) =>
    p.missingLinks.length > 0 ||
    p.overset.length > 0 ||
    p.preflight.some((f) => f.severity === "error")
      ? ("error" as const)
      : ("warn" as const);

  return (
    <div data-lens-body="issues">
      {missingFonts > 0 && matches(query, strings.t(M.documentRow)) && (
        <Row
          testId="document"
          label={strings.t(M.documentRow)}
          meta={strings.t(M.missingFonts, { count: missingFonts })}
          tone="error"
        />
      )}
      {rows.map((p) => {
        const items = [...p.missingLinks, ...p.overset, ...p.lowRes];
        return (
          <Row
            key={p.pageIndex}
            testId={`page:${p.pageIndex}`}
            label={pageWord(
              strings,
              noun,
              pageLabel(p.pageIndex, pages[p.pageIndex]),
            )}
            meta={summary(p)}
            tone={errorTone(p)}
            onClick={() =>
              items.length > 0
                ? actions.selectAndShow(items)
                : actions.goToPage(p.pageIndex)
            }
          />
        );
      })}
      {rows.length === 0 && missingFonts === 0 && (
        <Note>{strings.t(query.trim() ? M.nothing : M.noIssues)}</Note>
      )}
      {preflight.result === null && <Note>{strings.t(M.preflightNotRun)}</Note>}
    </div>
  );
}

// ─────────────────────────────────────────────────────────── Data

/** The placed records, one row per record, with the page items they
 *  landed in. */
export function recordsOf(
  placements: ReadonlyArray<{ address: string; record?: number }>,
): Array<{ record: number; items: ElementId[] }> {
  const by = new Map<number, ElementId[]>();
  for (const p of placements) {
    if (p.record == null) continue;
    const id = elementOfPlacement(p.address);
    if (!id) continue;
    const list = by.get(p.record) ?? [];
    list.push(id);
    by.set(p.record, list);
  }
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([record, items]) => ({ record, items }));
}

/** Is there a data binding in this document? (The Data lens shows only
 *  then.) */
export function useHasDataBinding(): boolean {
  const service = useDataService();
  const revision = useDataRevision();
  // The last answer, for the service it came from.
  const [answer, setAnswer] = useState<{
    service: unknown;
    has: boolean;
  } | null>(null);
  useEffect(() => {
    let live = true;
    if (!service?.status) return;
    void service
      .status()
      .then((s) => {
        if (live) setAnswer({ service, has: s.length > 0 });
      })
      .catch(() => {
        if (live) setAnswer({ service, has: false });
      });
    return () => {
      live = false;
    };
  }, [service, revision]);
  return service != null && answer?.service === service && answer.has;
}

export function DataLens({ query, actions }: LensProps) {
  const strings = useStrings();
  const service = useDataService();
  const revision = useDataRevision();
  const [records, setRecords] = useState<ReturnType<typeof recordsOf>>([]);
  useEffect(() => {
    let live = true;
    if (!service?.placements) return;
    void service
      .placements()
      .then((p) => {
        if (live) setRecords(recordsOf(p));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [service, revision]);
  const rows = records.filter((r) =>
    matches(
      query,
      strings.t(M.record, { n: r.record + 1 }),
      String(r.record + 1),
    ),
  );
  return (
    <div data-lens-body="data">
      {rows.map((r) => (
        <Row
          key={r.record}
          testId={`record:${r.record}`}
          label={strings.t(M.record, { n: r.record + 1 })}
          onClick={() => actions.selectAndShow(r.items)}
        />
      ))}
      {rows.length === 0 && (
        <Note>{strings.t(query.trim() ? M.nothing : M.noPlacements)}</Note>
      )}
    </div>
  );
}

export type { Strings };
