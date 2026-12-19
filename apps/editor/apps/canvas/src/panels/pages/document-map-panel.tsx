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

// Cockpit — Document Map (the kit's design/review-mode LEFT panel:
// ui_kits/editor/left-panels.jsx DocumentMap + Health footer).
//
// REAL: the spread tree (pages grouped by walking the `spreads`
// collection in document order — SpreadSummary carries pageCount but
// not page membership, so consumption order stands in until the
// engine exposes it), live page thumbnails, search, click→fit camera,
// and the health footer's document metrics + PDF/X-4 readiness.
//
// W2.12 — named SECTIONS are now real: the `sections` collection
// (`SectionSummary{prefix,labelStyle,startPageIndex,pageCount}`)
// renders as chips, and "Add section" fires the v28 `insertSection`
// Operation (undoable) starting a section at the document's first
// page. Per-section status chips (Approved/In Review/…) still await
// the collaboration backend.
//
// W2.7 — per-page STATUS CHIPS on each spread row, each on the page it is
// about (Direct Layout 15.04, which retired the "doc-level" seam chips):
//   - MISSING LINKS: `LinkSummary.status === "missing"` names its host
//     frame; `elementGeometry` resolves the frame to its page
//     (`useMissingLinksByPage`). A click goes to the page.
//   - OVERSET: the editor's one gathering of the publication's issues
//     (editor ADR 1223) places an overset story on the last frame of its
//     chain, so on that frame's page. A click selects the frame and
//     shows it.
//   - MASTERS: a row says its pages' master only where it differs from
//     the master most pages show ("B master").
// What belongs to no page (a missing font, an overset story whose last
// frame is on the pasteboard) is not put on any row: the publication
// summary, one line at the foot that opens, holds it ("Location
// unknown"). The margins are not repeated on every row.
//
// Direct Layout 15.04 — the map is one host for its views: Pages, the
// Structure view (sections, headings, bookmarks, stories), the Stories
// view, the Layers view, Issues and, with a binding, Data, over one
// search that offers the other views. A story revealed from Structure
// opens on its detail in Stories; Back returns to Structure with its
// search, open branches, current heading and scroll (`map-return.ts`).

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import {
  Icon,
  StatusPill,
  groupSpreads,
  revealing,
  useDeclaredPageNoun,
  useSelection,
  printOutputFacts,
  statusColor,
  useCamera,
  useCanvasClient,
  useCollection,
  useDocument,
  useDocumentMeta,
  useDocumentStats,
  useEditorScope,
  usePublicationIssues,
  type PanelProps,
  type SpreadEntry,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import type {
  CanvasClient,
  ElementId,
  FontSummary,
  LinkSummary,
  PageId,
  PageSummary,
  SectionSummary,
  SpreadSummary,
  StorySummary,
} from "@paged-media/client";

import { layoutPages, fitCamera } from "../../ui/layout";
import { placedLinksValue } from "../../issues/publication-issues";
import { exportReadiness, exportTargetById } from "../output/export-targets";
import { useAnimatedCamera } from "../../ui/useAnimatedCamera";
import {
  DataLens,
  IssuesLens,
  lensesFor,
  lensLabel,
  LensTabs,
  M as LENS,
  matches,
  NO_STRUCTURE_STATE,
  StructureLens,
  useHasDataBinding,
  type LensActions,
  type LensId,
  type StructureState,
} from "./page-lenses";
import {
  documentMapLens,
  setDocumentMapLens,
  subscribeDocumentMapLens,
} from "./document-map-lens";
import { restoreView, type MapReturn } from "./map-return";
import { masterDifferences, oversetByPage } from "./map-rows";
import { usePageMap } from "./module/page-map";
import { StoriesView } from "../structure/stories-panel";
import { useStoryFacts } from "../structure/story-facts";
import { LayersView } from "../structure/layers-panel";

const M = defineMessages("app.cockpitDocumentMapPanel", {
  title: "Document Map",
  searchPages: "Search pages",
  /** Under the noun the document declares for its pages (extensions ADR
   *  1111): "Search slides". */
  searchNamed: "Search {nouns}",
  noDocument: "No document loaded.",
  sections: "Sections",
  noPrefix: "(no prefix)",
  sectionTitle: "{prefix} · {numbering} · pages {range}",
  addSectionTitle: "Start a section at the first page (insertSection)",
  adding: "Adding…",
  addSection: "Add section",
  missingLinksTitle:
    "{count, plural, one {# missing link} other {# missing links}} on this " +
    "page — go to page",
  missingLinks: "{count, plural, one {# missing link} other {# missing links}}",
  /** A row's overset stories: their text runs out on its pages. */
  oversetOnPage:
    "{count, plural, one {# overset story} other {# overset stories}}",
  oversetOnPageTitle: "Select the frame where the text runs out",
  /** A row whose pages show another master than most pages do. */
  masterDiff: "{master} master",
  noMaster: "No master",
  publicationSummary: "Publication summary",
  summaryIssues:
    "{count, plural, =0 {No issues} one {# issue} other {# issues}}",
  /** Overset stories whose text runs out on no page. */
  locationUnknown:
    "Location unknown: {count, plural, one {# overset story} other {# overset stories}}",
  pages: "Pages",
  stories: "Stories",
  frames: "Frames",
  placedLinks: "Placed links",
  placedLinksEmbedded: "{count} · {embedded} embedded",
  oversetStories: "Overset stories",
  missingLinksRisk: "Missing links",
  missingFonts: "Missing fonts",
  printPdf: "Print PDF",
  openToSeeHealth: "Open a document to see its health.",
  /** Before the other views a search can run in. */
  searchIn: "Search in",
});

/** Map a `LinkSummary.hostKind` (parse-side frame kind: `"Rectangle"`,
 *  `"Oval"`, `"Polygon"`, `"GraphicLine"`) to the `ElementId` the
 *  worker's `elementGeometry` resolver addresses. Returns `null` for
 *  kinds that can't host a placed image / aren't selectable frames. */
function hostElementId(hostSelfId: string, hostKind: string): ElementId | null {
  switch (hostKind) {
    case "Rectangle":
      return { kind: "rectangle", id: hostSelfId };
    case "Oval":
      return { kind: "oval", id: hostSelfId };
    case "Polygon":
      return { kind: "polygon", id: hostSelfId };
    case "GraphicLine":
      return { kind: "graphicLine", id: hostSelfId };
    default:
      return null;
  }
}

/** REAL per-page attribution of MISSING links. A missing
 *  `LinkSummary` names its host FRAME (`hostSelfId` + `hostKind`);
 *  `elementGeometry` resolves that frame to a `pageId`. We resolve all
 *  missing-link hosts in one batch and bucket the count by 0-based page
 *  index. Re-runs on every Operation push (mutation/undo/redo/load) so
 *  the chips track relocate/relink edits the moment those ops land.
 *
 *  Returns `null` until the first resolve completes (so chips don't
 *  flash absent before the geometry round-trip), then a Map of
 *  pageIndex → missing-link count (only pages WITH missing links
 *  appear). */
function useMissingLinksByPage(
  client: CanvasClient,
  links: LinkSummary[] | null,
  pageIds: ReadonlyArray<PageId>,
): Map<number, number> | null {
  const [byPage, setByPage] = useState<Map<number, number> | null>(null);

  // Identity of the missing-link host set — re-resolve only when the
  // set of missing hosts (or the page order) actually changes.
  const missingKey = links
    ? links
        .filter((l) => l.status === "missing")
        .map((l) => `${l.hostKind}:${l.hostSelfId}`)
        .sort()
        .join("|")
    : null;
  const pageKey = pageIds.join("|");

  // The resolve reads the links and pages of the render it runs after;
  // it runs when the missing hosts or the page order change, not when the
  // collections hand back new arrays with the same contents.
  const resolve = useEffectEvent((isCancelled: () => boolean) => {
    const missing = (links ?? []).filter((l) => l.status === "missing");
    // Build the id→hostKey index so we can bucket each resolved
    // geometry back to its page.
    const ids: ElementId[] = [];
    for (const l of missing) {
      const id = hostElementId(l.hostSelfId, l.hostKind);
      if (id) ids.push(id);
    }
    const pageIndexOf = new Map<string, number>();
    pageIds.forEach((pid, i) => pageIndexOf.set(pid, i));

    void client
      .elementGeometry(ids)
      .then((geoms) => {
        if (isCancelled()) return;
        const next = new Map<number, number>();
        for (const g of geoms) {
          // C-23 — a pasteboard element belongs to no page, so it is
          // not counted in a PER-PAGE map. Skipping is the honest
          // answer here; a document map is page-indexed by definition.
          if (!g.pageId) continue;
          const idx = pageIndexOf.get(g.pageId);
          if (idx == null) continue;
          next.set(idx, (next.get(idx) ?? 0) + 1);
        }
        setByPage(next);
      })
      .catch(() => {
        if (isCancelled()) return;
        setByPage(new Map());
      });
  });
  // Without links nothing is known yet, and without a missing link no
  // page has one: both answer while rendering; only missing hosts are
  // resolved.
  if (missingKey === null && byPage !== null) setByPage(null);
  if (missingKey === "" && (byPage === null || byPage.size > 0))
    setByPage(new Map());
  useEffect(() => {
    if (!missingKey) return;
    let cancelled = false;
    resolve(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [client, missingKey, pageKey]);

  return byPage;
}

/** Human label for a section's number style. */
function numberingLabel(style: string): string {
  switch (style) {
    case "upperRoman":
      return "I, II, III";
    case "lowerRoman":
      return "i, ii, iii";
    case "upperAlpha":
      return "A, B, C";
    case "lowerAlpha":
      return "a, b, c";
    default:
      return "1, 2, 3";
  }
}

export function DocumentMapPanel(_props: PanelProps) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { handle, snapshots } = useDocument();
  const spreads = useCollection<SpreadSummary>("spreads");
  const sections = useCollection<SectionSummary>("sections");
  const pages = useCollection<PageSummary>("pages");
  const links = useCollection<LinkSummary>("links");
  const stories = useCollection<StorySummary>("stories");
  const { camera, setCamera, viewportSize } = useCamera();
  const animateCamera = useAnimatedCamera(camera, setCamera);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Editor ADR "Page lenses and semantic zoom": the lens shown; Data only
  // while the document has a data binding.
  // The lens lives in the editor's scope: "Document map: Headings" and
  // "Objects" choose it before they open the panel (Direct Layout MN-3).
  const mapScope = useEditorScope();
  const lensChoice = useSyncExternalStore(
    (l) => subscribeDocumentMapLens(mapScope, l),
    () => documentMapLens(mapScope),
    () => "pages" as LensId,
  );
  const lenses = lensesFor(useHasDataBinding());
  const lens = lenses.includes(lensChoice) ? lensChoice : "pages";
  const selection = useSelection();
  // Direct Layout 15.04 — the map is one host for its views, and what a
  // view was showing survives a trip to another: the Structure view's
  // closed branches and current heading are held here, and a story
  // revealed from it opens in the Stories view on its detail, whose Back
  // returns to Structure with its search, branches, heading and scroll.
  const [structure, setStructure] =
    useState<StructureState>(NO_STRUCTURE_STATE);
  const [revealed, setRevealed] = useState<{
    story: string;
    back: MapReturn;
  } | null>(null);
  // A Back on its way: the scroll and the row to give back once the view
  // it returns to is drawn.
  const returning = useRef<MapReturn | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // The stories' facts for Structure's overset rows, read while Structure
  // or a story revealed from it shows, so Back finds them in place.
  const storyFacts = useStoryFacts(
    lens === "structure" || revealed ? stories : null,
    pages,
  );
  // A view chosen by hand drops the way back.
  const setLens = (next: LensId) => {
    setRevealed(null);
    setDocumentMapLens(mapScope, next);
  };
  const revealStory = (storyId: string) => {
    const row = `story:${storyId}`;
    setRevealed({
      story: storyId,
      back: {
        lens,
        query,
        scrollTop: panelRef.current?.scrollTop ?? 0,
        row,
      },
    });
    setDocumentMapLens(mapScope, "stories");
  };
  const goBack = () => {
    if (!revealed) return;
    const { back } = revealed;
    setRevealed(null);
    setQuery(back.query);
    returning.current = back;
    setDocumentMapLens(mapScope, back.lens);
  };
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const back = returning.current;
    if (!back || !panel || lens !== back.lens) return;
    returning.current = null;
    return restoreView(panel, back);
  }, [lens]);

  // Extensions ADR 1111 — a deck's pages are slides.
  const noun = useDeclaredPageNoun();
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const entries = useMemo(
    () => (handle ? groupSpreads(handle.pageIds, spreads, noun) : []),
    [handle, spreads, noun],
  );
  const rects = handle
    ? layoutPages(handle.pageSizesPt, handle.pageOriginsPt)
    : [];

  // REAL per-page missing-link counts (gap 2) — host frame resolved to
  // its page via elementGeometry.
  const missingLinksByPage = useMissingLinksByPage(
    client,
    links,
    handle?.pageIds ?? [],
  );

  // Direct Layout 15.04 — a problem shows where it is: an overset story
  // on the row of the page its text runs out on (the editor's one
  // gathering of the issues, editor ADR 1223). What has no page (a
  // missing font, an overset story on the pasteboard) stays unplaced, in
  // the summary.
  const overset = oversetByPage(usePublicationIssues().issues);
  // A master shows on the rows whose pages differ from most pages.
  const { map: pageMap } = usePageMap();
  const masterOf = pageMap
    ? masterDifferences(pageMap)
    : new Map<number, string>();

  // Each page by its index, for the search by folio.
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const pageByIndex = useMemo(() => {
    const m = new Map<number, PageSummary>();
    for (const p of pages ?? []) m.set(p.index - 1, p);
    return m;
  }, [pages]);

  const addSection = () => {
    if (!handle || handle.pageCount === 0) return;
    setAdding(true);
    void client
      .mutate({
        op: "insertSection",
        args: {
          // Start a section at the document's first page — the
          // minimal honest insert; prefix/numbering/start default.
          atPage: handle.pageIds[0],
          prefix: null,
          numberingStyle: null,
          startAt: null,
        },
      })
      .finally(() => setAdding(false));
  };

  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    // A spread's name, its page range, or a page's own name (its folio).
    return entries.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.range.includes(q) ||
        e.pageIndices.some((i) => matches(q, pageByIndex.get(i)?.name)),
    );
  }, [entries, query, pageByIndex]);

  const jumpToIndices = (pageIndices: number[]) => {
    // `layoutPages` stacks ALL pages vertically (spreads are not
    // side-by-side), so fitting the union rect of a multi-page spread
    // lands the camera on the inter-page GAP. Fit the spread's FIRST
    // page instead; a spread-aware `layoutPages` (pages of one spread
    // side by side) is the structural fix (follow-up).
    const first = pageIndices.map((i) => rects[i]).find((r) => r != null);
    if (!first) return;
    animateCamera(
      fitCamera(
        viewportSize[0],
        viewportSize[1],
        first,
        40,
        camera.rotation ?? 0,
      ),
    );
  };

  // What a lens does on a click: a page jump, or a selection shown on its
  // page — an explicit navigation either way (Back returns), never an edit.
  const lensActions: LensActions = {
    goToPage: (index) => jumpToIndices([index]),
    selectAndShow: (ids) => {
      void revealing(mapScope, async () => {
        const applied = await client.setElementSelection(ids, "replace");
        selection.setElementSelection(applied);
        const geometry = await client.elementGeometry(applied);
        selection.setElementGeometry(geometry);
        const pageId = geometry.find((g) => g.pageId != null)?.pageId;
        const index = pageId && handle ? handle.pageIds.indexOf(pageId) : -1;
        if (index >= 0) jumpToIndices([index]);
      }).catch(() => {
        /* the item went away meanwhile: nothing to show */
      });
    },
  };

  const jumpTo = (entry: SpreadEntry) => {
    setSelected(entry.key);
    jumpToIndices(entry.pageIndices);
  };

  return (
    <div
      data-document-map-panel
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        fontFamily: "var(--font-sans)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "12px 12px 8px",
        }}
      >
        <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap" }}>
          {strings.t(M.title)}
        </span>
      </div>
      <LensTabs lens={lens} lenses={lenses} onLens={setLens} />
      <div style={{ padding: "0 12px 8px" }}>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            height: 32,
            padding: "0 10px",
            borderRadius: "var(--radius-md)",
            background: "var(--pg-muted)",
            color: "var(--pg-muted-fg)",
          }}
        >
          <Icon name="ui-search" size={15} />
          <input
            data-document-map-search
            aria-label={strings.t(LENS.search)}
            placeholder={
              lens !== "pages"
                ? strings.t(LENS.search)
                : noun
                  ? strings.t(M.searchNamed, { nouns: noun.other })
                  : strings.t(M.searchPages)
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              background: "transparent",
              outline: "none",
              fontSize: 12.5,
              fontFamily: "var(--font-sans)",
              color: "var(--pg-fg)",
            }}
          />
        </label>
      </div>

      {query.trim() !== "" && (
        <OtherViews lens={lens} lenses={lenses} onLens={setLens} />
      )}
      <div
        ref={panelRef}
        role="tabpanel"
        data-lens-panel={lens}
        style={
          lens === "stories" || lens === "layers"
            ? {
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
              }
            : { flex: 1, overflowY: "auto", padding: "2px 6px" }
        }
      >
        {handle && handle.pageCount > 0 && lens === "structure" && (
          <StructureLens
            query={query}
            actions={lensActions}
            facts={storyFacts}
            state={structure}
            onState={setStructure}
            onRevealStory={revealStory}
          />
        )}
        {handle && handle.pageCount > 0 && lens === "stories" && (
          <StoriesView
            key={revealed?.story ?? ""}
            query={query}
            initialStory={revealed?.story}
            onBack={revealed ? goBack : undefined}
            backTo={
              revealed
                ? lensLabel(revealed.back.lens, strings, noun)
                : undefined
            }
          />
        )}
        {handle && handle.pageCount > 0 && lens === "layers" && (
          <LayersView query={query} />
        )}
        {handle && handle.pageCount > 0 && lens === "issues" && (
          <IssuesLens query={query} actions={lensActions} />
        )}
        {handle && handle.pageCount > 0 && lens === "data" && (
          <DataLens query={query} actions={lensActions} />
        )}
        {lens !== "pages" ? null : !handle || handle.pageCount === 0 ? (
          <div className="pg-ui-xs" style={{ padding: "10px 8px" }}>
            {strings.t(M.noDocument)}
          </div>
        ) : (
          <>
            {sections && sections.length > 0 && (
              <div data-section-chips style={{ padding: "2px 4px 6px" }}>
                <div className="pg-label" style={{ marginBottom: 5 }}>
                  {strings.t(M.sections)}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {sections.map((s) => {
                    const start =
                      s.startPageIndex != null ? s.startPageIndex + 1 : null;
                    const range =
                      start != null
                        ? s.pageCount > 1
                          ? `${start}–${start + s.pageCount - 1}`
                          : `${start}`
                        : "—";
                    return (
                      <button
                        key={s.selfId}
                        type="button"
                        data-section-chip={s.selfId}
                        title={strings.t(M.sectionTitle, {
                          prefix: s.prefix || strings.t(M.noPrefix),
                          numbering: numberingLabel(s.labelStyle),
                          range,
                        })}
                        onClick={() => {
                          if (s.startPageIndex != null)
                            jumpToIndices([s.startPageIndex]);
                        }}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          height: 24,
                          padding: "0 8px",
                          borderRadius: 999,
                          border: "1px solid var(--pg-border)",
                          background: "var(--pg-muted)",
                          color: "var(--pg-fg)",
                          cursor: "pointer",
                          fontSize: 11.5,
                          fontFamily: "var(--font-sans)",
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>
                          {s.prefix || "§"}
                        </span>
                        <span className="pg-mono-meta">{range}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {visible.map((entry) => (
              <SpreadRow
                key={entry.key}
                entry={entry}
                selected={selected === entry.key}
                pageIds={handle.pageIds}
                snapshots={snapshots}
                missingLinksByPage={missingLinksByPage}
                overset={entry.pageIndices.flatMap(
                  (i) => overset.byPage.get(i) ?? [],
                )}
                masters={[
                  ...new Set(
                    entry.pageIndices
                      .filter((i) => masterOf.has(i))
                      .map((i) => masterOf.get(i)!),
                  ),
                ]}
                onClick={() => jumpTo(entry)}
                onChipJump={(pageIndices) => {
                  setSelected(entry.key);
                  jumpToIndices(pageIndices);
                }}
                onReveal={(ids) => {
                  setSelected(entry.key);
                  lensActions.selectAndShow(ids);
                }}
              />
            ))}
          </>
        )}
        {lens === "pages" && handle && handle.pageCount > 0 && (
          <button
            type="button"
            data-add-section
            disabled={adding}
            onClick={addSection}
            title={strings.t(M.addSectionTitle)}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              width: "calc(100% - 8px)",
              margin: "8px 4px",
              height: 34,
              borderRadius: "var(--radius-md)",
              border: "1px dashed var(--chrome-divider)",
              background: "transparent",
              color: "var(--pg-fg)",
              cursor: adding ? "default" : "pointer",
              opacity: adding ? 0.6 : 1,
              fontSize: 12.5,
              fontFamily: "var(--font-sans)",
            }}
          >
            <Icon name="ui-plus" size={14} />{" "}
            {adding ? strings.t(M.adding) : strings.t(M.addSection)}
          </button>
        )}
      </div>

      <PublicationSummary unplacedOverset={overset.unplaced} />
    </div>
  );
}

/** With a search, the other views it runs in: one click shows the same
 *  search there (Direct Layout 15.04). */
function OtherViews({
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
      data-map-other-views=""
      className="pg-ui-xs"
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "baseline",
        gap: "2px 8px",
        padding: "0 12px 6px",
        color: "var(--pg-muted-fg)",
      }}
    >
      <span>{strings.t(M.searchIn)}</span>
      {lenses
        .filter((l) => l !== lens)
        .map((l) => (
          <button
            key={l}
            type="button"
            data-map-other-view={l}
            onClick={() => onLens(l)}
            style={{
              border: "none",
              background: "transparent",
              padding: 0,
              color: "var(--pg-primary)",
              cursor: "pointer",
              font: "inherit",
            }}
          >
            {lensLabel(l, strings, noun)}
          </button>
        ))}
    </div>
  );
}

function SpreadRow({
  entry,
  selected,
  pageIds,
  snapshots,
  missingLinksByPage,
  overset,
  masters,
  onClick,
  onChipJump,
  onReveal,
}: {
  entry: SpreadEntry;
  selected: boolean;
  pageIds: ReadonlyArray<PageId>;
  snapshots: ReadonlyMap<PageId, string>;
  missingLinksByPage: ReadonlyMap<number, number> | null;
  /** The frames on its pages where an overset story's text runs out. */
  overset: readonly ElementId[];
  /** The masters its pages show where they differ from most pages'
   *  ("" for none). */
  masters: readonly string[];
  onClick: () => void;
  onChipJump: (pageIndices: number[]) => void;
  onReveal: (ids: ElementId[]) => void;
}) {
  const strings = useStrings();
  // REAL — missing links attributed to any page in this spread.
  const missingLinks = entry.pageIndices.reduce(
    (sum, i) => sum + (missingLinksByPage?.get(i) ?? 0),
    0,
  );
  const meta = [
    entry.range,
    ...masters.map((m) =>
      m === "" ? strings.t(M.noMaster) : strings.t(M.masterDiff, { master: m }),
    ),
  ].join(" · ");
  return (
    <div
      data-document-map-spread={entry.key}
      data-selected={selected || undefined}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 8px",
        borderRadius: "var(--radius-md)",
        cursor: "pointer",
        background: selected ? "var(--selected-bg)" : "transparent",
        marginBottom: 2,
      }}
    >
      <div
        style={{
          display: "flex",
          gap: 1.5,
          flexShrink: 0,
          padding: selected ? 1 : 0,
          border: selected
            ? "2px solid var(--pg-primary)"
            : "1px solid var(--pg-border)",
          borderRadius: 1.5,
          background: "var(--pg-bg)",
        }}
      >
        {entry.pageIndices.slice(0, 2).map((i) => {
          const url = snapshots.get(pageIds[i]);
          return url ? (
            <img
              key={i}
              src={url}
              alt=""
              draggable={false}
              style={{
                width: 16,
                height: 22,
                objectFit: "cover",
                display: "block",
              }}
            />
          ) : (
            <div
              key={i}
              style={{ width: 16, height: 22, background: "var(--pg-muted)" }}
            />
          );
        })}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 600,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {entry.name}
        </div>
        <div className="pg-mono-meta" data-spread-meta={entry.key}>
          {meta}
        </div>
        <PageChips
          spreadKey={entry.key}
          pageIndices={entry.pageIndices}
          missingLinks={missingLinks}
          overset={overset}
          onJump={onChipJump}
          onReveal={onReveal}
        />
      </div>
    </div>
  );
}

/** A spread row's problems, each on the row of the page it is on: its
 *  missing links (a click goes to the spread) and the overset stories
 *  whose text runs out on its pages (a click selects those frames and
 *  shows them). A problem with no page is not drawn on any row: the
 *  summary holds it. */
function PageChips({
  spreadKey,
  pageIndices,
  missingLinks,
  overset,
  onJump,
  onReveal,
}: {
  spreadKey: string;
  pageIndices: number[];
  missingLinks: number;
  overset: readonly ElementId[];
  onJump: (pageIndices: number[]) => void;
  onReveal: (ids: ElementId[]) => void;
}) {
  const strings = useStrings();
  if (missingLinks === 0 && overset.length === 0) return null;
  return (
    <div
      data-page-chips={spreadKey}
      style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}
    >
      {missingLinks > 0 && (
        <button
          type="button"
          data-page-chip="missing-links"
          data-page-chip-spread={spreadKey}
          title={strings.t(M.missingLinksTitle, { count: missingLinks })}
          onClick={(e) => {
            e.stopPropagation();
            onJump(pageIndices);
          }}
          style={chipStyle(statusColor("error"))}
        >
          {strings.t(M.missingLinks, { count: missingLinks })}
        </button>
      )}
      {overset.length > 0 && (
        <button
          type="button"
          data-page-chip="overset"
          data-page-chip-spread={spreadKey}
          title={strings.t(M.oversetOnPageTitle)}
          onClick={(e) => {
            e.stopPropagation();
            onReveal([...overset]);
          }}
          style={chipStyle(statusColor("error"))}
        >
          {strings.t(M.oversetOnPage, { count: overset.length })}
        </button>
      )}
    </div>
  );
}

/** A chip's pill. */
function chipStyle(color: string): CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    height: 18,
    padding: "0 7px",
    borderRadius: 999,
    border: `1px solid ${color}`,
    background: "transparent",
    color,
    cursor: "pointer",
    fontSize: 10,
    fontFamily: "var(--font-sans)",
    whiteSpace: "nowrap",
  };
}

/** The publication summary: one line ("Publication summary · 2 issues")
 *  that opens on the document's counts, the print PDF's readiness and the
 *  risks (overset stories, missing links, missing fonts) — the problems
 *  that belong to no page among them, unplaced (Direct Layout 15.04: it
 *  took half the dock as a footer). Low-resolution images and preflight
 *  findings are in Publication health. */
function PublicationSummary({ unplacedOverset }: { unplacedOverset: number }) {
  const strings = useStrings();
  const [open, setOpen] = useState(false);
  const meta = useDocumentMeta();
  const stats = useDocumentStats();
  const links = useCollection<LinkSummary>("links");
  const fonts = useCollection<FontSummary>("fonts");
  const loaded = meta != null && meta.pageCount > 0;

  const rows: Array<[string, string]> = loaded
    ? [
        [String(meta.pageCount), strings.t(M.pages)],
        [stats ? String(stats.stories) : "—", strings.t(M.stories)],
        [stats ? String(stats.frames) : "—", strings.t(M.frames)],
        [
          placedLinksValue(links, (count, embedded) =>
            strings.t(M.placedLinksEmbedded, { count, embedded }),
          ),
          strings.t(M.placedLinks),
        ],
      ]
    : [];

  const overset =
    stats && stats.overset_stories != null ? stats.overset_stories : null;
  const missingLinks = links
    ? links.filter((l) => l.status === "missing").length
    : null;
  const missingFonts = fonts ? fonts.filter((f) => f.isMissing).length : null;
  // The Export Center's own Print PDF pill (ADR 266).
  const print = exportReadiness(
    exportTargetById("pdf-x4"),
    loaded,
    printOutputFacts(meta),
  );
  // The first name is the row's stable id (`data-health-risk`), the
  // second its words.
  const riskRows: Array<[string, string, number | null]> = [
    ["Overset stories", strings.t(M.oversetStories), overset],
    ["Missing links", strings.t(M.missingLinksRisk), missingLinks],
    ["Missing fonts", strings.t(M.missingFonts), missingFonts],
  ];

  const issueCount = riskRows.reduce((n, [, , c]) => n + (c ?? 0), 0);

  return (
    <div
      data-publication-health-footer
      data-open={open || undefined}
      style={{
        borderTop: "1px solid var(--pg-border)",
        padding: "6px 14px",
        background: "var(--chrome-panel-bg)",
      }}
    >
      <button
        type="button"
        data-publication-summary=""
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          width: "100%",
          padding: "2px 0",
          border: "none",
          background: "transparent",
          color: "var(--pg-fg)",
          cursor: "pointer",
          fontFamily: "var(--font-sans)",
          textAlign: "left",
        }}
      >
        <span aria-hidden style={{ fontSize: 10, width: 10 }}>
          {open ? "▾" : "▸"}
        </span>
        <span className="pg-label">{strings.t(M.publicationSummary)}</span>
        {loaded && (
          <span
            className="pg-mono-meta"
            data-publication-summary-count=""
            style={{
              marginLeft: "auto",
              color: issueCount > 0 ? "var(--status-error)" : undefined,
            }}
          >
            {strings.t(M.summaryIssues, { count: issueCount })}
          </span>
        )}
      </button>
      {!open ? null : loaded ? (
        <>
          {rows.map(([n, label]) => (
            <div
              key={label}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "2px 0",
              }}
            >
              <span
                className="pg-value"
                style={{ fontSize: 11, minWidth: 16, textAlign: "right" }}
              >
                {n}
              </span>
              <span className="pg-ui-xs" style={{ whiteSpace: "nowrap" }}>
                {label}
              </span>
            </div>
          ))}
          <div
            style={{
              height: 1,
              background: "var(--pg-border)",
              margin: "7px 0",
            }}
          />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "2px 0",
            }}
          >
            <span className="pg-ui-xs">{strings.t(M.printPdf)}</span>
            <StatusPill
              tone={print.tone}
              testId="map-print-readiness"
              title={print.reason}
            >
              {print.label}
            </StatusPill>
          </div>
          <div
            style={{
              height: 1,
              background: "var(--pg-border)",
              margin: "7px 0",
            }}
          />
          {riskRows.map(([id, label, count]) => (
            <div
              key={id}
              data-health-risk={id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "2px 0",
              }}
            >
              <span
                className="pg-value"
                style={{
                  fontSize: 11,
                  minWidth: 16,
                  textAlign: "right",
                  color: (count ?? 0) > 0 ? "var(--status-error)" : undefined,
                }}
              >
                {count == null ? "—" : count}
              </span>
              <span className="pg-ui-xs" style={{ whiteSpace: "nowrap" }}>
                {label}
              </span>
            </div>
          ))}
          {unplacedOverset > 0 && (
            <div
              data-health-unplaced=""
              className="pg-ui-xs"
              style={{ padding: "2px 0 0 24px", color: "var(--pg-muted-fg)" }}
            >
              {strings.t(M.locationUnknown, { count: unplacedOverset })}
            </div>
          )}
        </>
      ) : (
        <span className="pg-ui-xs">{strings.t(M.openToSeeHealth)}</span>
      )}
    </div>
  );
}
