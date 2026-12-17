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
// W2.7 — per-page STATUS CHIPS on each spread row (matrix gaps 2–4).
// One chip is REAL and one is an honest seam, chosen by what the wire
// can attribute to a page:
//   - MISSING LINKS (real): `LinkSummary.status === "missing"` gives a
//     host FRAME id (`hostSelfId` + `hostKind`); `elementGeometry`
//     resolves that frame to a `pageId`, so a missing link IS
//     attributable per-page. The chip counts the page's missing links;
//     clicking it jumps the camera to that page. See
//     `useMissingLinksByPage`.
//   - OVERSET / MISSING FONTS / APPLIED MASTER (honest seams): none of
//     these can be attributed to a page over the current wire —
//     `StorySummary.overset` is per-story with no story→page map,
//     `FontSummary` carries no host attribution at all, and
//     `PageSummary` exposes no appliedMaster. When the document carries
//     a document-level signal (overset stories / missing fonts), a
//     single SEAM chip marks "somewhere in the document" honestly
//     rather than guessing a page. The missing reads are named in the
//     chip tooltips and become W2.7 core follow-ups.

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import {
  Icon,
  StatusPill,
  groupSpreads,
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
  type PanelProps,
  type SpreadEntry,
} from "@paged-media/shell";
import { lengthIn, useDocumentUnit, type LengthUnit } from "@paged-media/ui";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";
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
  LayersLens,
  lensesFor,
  LensTabs,
  M as LENS,
  matches,
  StructureLens,
  useHasDataBinding,
  type LensActions,
  type LensId,
} from "./page-lenses";
import {
  documentMapLens,
  setDocumentMapLens,
  subscribeDocumentMapLens,
} from "./document-map-lens";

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
  margins: "M {value} {unit}",
  columns: "{count} col",
  missingLinksTitle:
    "{count, plural, one {# missing link} other {# missing links}} on this " +
    "page — go to page",
  missingLinks: "{count, plural, one {# missing link} other {# missing links}}",
  oversetSeamTitle:
    "Overset text cannot be traced to a page yet: it is only known per " +
    "story, not per page. {count, plural, one {# overset story} other " +
    "{# overset stories}} in the document.",
  oversetSeam: "overset: doc-level",
  fontsSeamTitle:
    "Missing fonts cannot be traced to a page yet: they are only known " +
    "for the whole document. {count, plural, one {# missing font} other " +
    "{# missing fonts}} in the document.",
  fontsSeam: "fonts: doc-level",
  pages: "Pages",
  stories: "Stories",
  frames: "Frames",
  placedLinks: "Placed links",
  placedLinksEmbedded: "{count} · {embedded} embedded",
  oversetStories: "Overset stories",
  missingLinksRisk: "Missing links",
  missingFonts: "Missing fonts",
  publicationHealth: "Publication Health",
  printPdf: "Print PDF",
  openToSeeHealth: "Open a document to see its health.",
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
  const fonts = useCollection<FontSummary>("fonts");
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
  const setLens = (next: LensId) => setDocumentMapLens(mapScope, next);
  const lenses = lensesFor(useHasDataBinding());
  const lens = lenses.includes(lensChoice) ? lensChoice : "pages";
  const selection = useSelection();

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

  // Document-level seam signals (gaps 3–4). These CAN'T be attributed
  // to a page over the current wire, so a single SEAM chip per page
  // honestly marks "this risk exists somewhere in the document" when
  // the document-level count is non-zero — it is NOT a per-page claim.
  const oversetStories = stories ? stories.filter((s) => s.overset).length : 0;
  const missingFonts = fonts ? fonts.filter((f) => f.isMissing).length : 0;

  // Margin/column readout per page index, keyed for the spread rows.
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
      void (async () => {
        const applied = await client.setElementSelection(ids, "replace");
        selection.setElementSelection(applied);
        const geometry = await client.elementGeometry(applied);
        selection.setElementGeometry(geometry);
        const pageId = geometry.find((g) => g.pageId != null)?.pageId;
        const index = pageId && handle ? handle.pageIds.indexOf(pageId) : -1;
        if (index >= 0) jumpToIndices([index]);
      })().catch(() => {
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

      <div
        role="tabpanel"
        data-lens-panel={lens}
        style={{ flex: 1, overflowY: "auto", padding: "2px 6px" }}
      >
        {handle && handle.pageCount > 0 && lens === "structure" && (
          <StructureLens query={query} actions={lensActions} />
        )}
        {handle && handle.pageCount > 0 && lens === "layers" && (
          <LayersLens query={query} actions={lensActions} />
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
                pageByIndex={pageByIndex}
                missingLinksByPage={missingLinksByPage}
                oversetStories={oversetStories}
                missingFonts={missingFonts}
                onClick={() => jumpTo(entry)}
                onChipJump={(pageIndices) => {
                  setSelected(entry.key);
                  jumpToIndices(pageIndices);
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

      <HealthFooter />
    </div>
  );
}

/** Compact margin/column readout for a page — only the non-default
 *  bits ("M 36 pt", "2 col") so the row stays terse. */
function pageMetaLabel(
  strings: Strings,
  p: PageSummary | undefined,
  unit: LengthUnit,
): string | null {
  if (!p) return null;
  const parts: string[] = [];
  const margins = [
    p.marginTopPt ?? 0,
    p.marginLeftPt ?? 0,
    p.marginBottomPt ?? 0,
    p.marginRightPt ?? 0,
  ];
  const uniform = margins.every((m) => m === margins[0]);
  if (margins.some((m) => m > 0)) {
    parts.push(
      strings.t(M.margins, {
        value: uniform
          ? String(lengthIn(margins[0], unit))
          : margins.map((m) => lengthIn(m, unit)).join("/"),
        unit,
      }),
    );
  }
  if ((p.columnCount ?? 1) > 1)
    parts.push(strings.t(M.columns, { count: p.columnCount ?? 1 }));
  return parts.length > 0 ? parts.join(" · ") : null;
}

function SpreadRow({
  entry,
  selected,
  pageIds,
  snapshots,
  pageByIndex,
  missingLinksByPage,
  oversetStories,
  missingFonts,
  onClick,
  onChipJump,
}: {
  entry: SpreadEntry;
  selected: boolean;
  pageIds: ReadonlyArray<PageId>;
  snapshots: ReadonlyMap<PageId, string>;
  pageByIndex: ReadonlyMap<number, PageSummary>;
  missingLinksByPage: ReadonlyMap<number, number> | null;
  oversetStories: number;
  missingFonts: number;
  onClick: () => void;
  onChipJump: (pageIndices: number[]) => void;
}) {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const metaLabel = pageMetaLabel(
    strings,
    pageByIndex.get(entry.pageIndices[0]),
    unit,
  );
  // REAL — missing links attributed to any page in this spread.
  const missingLinks = entry.pageIndices.reduce(
    (sum, i) => sum + (missingLinksByPage?.get(i) ?? 0),
    0,
  );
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
          {entry.range}
          {metaLabel ? ` · ${metaLabel}` : ""}
        </div>
        <PageChips
          spreadKey={entry.key}
          pageIndices={entry.pageIndices}
          missingLinks={missingLinks}
          oversetStories={oversetStories}
          missingFonts={missingFonts}
          onJump={onChipJump}
        />
      </div>
    </div>
  );
}

/** Per-page status chips for a spread row (gaps 2–4).
 *
 *  REAL: the MISSING-LINKS chip is shown only when this spread's pages
 *  actually host one (count from `elementGeometry` page attribution);
 *  clicking it jumps to the spread.
 *
 *  HONEST SEAMS: overset / missing-fonts can't be attributed to a page
 *  over the current wire, so a single dashed seam chip surfaces the
 *  document-level signal with a tooltip naming the missing read — it
 *  marks "somewhere in the document", not "on this page". A master
 *  applied per-page read doesn't exist either; it's noted in the
 *  missing-reads but rendered as no chip rather than a fabricated one.
 *  Seam chips render only on the FIRST page of the document so the same
 *  document-level signal isn't repeated on every row. */
function PageChips({
  spreadKey,
  pageIndices,
  missingLinks,
  oversetStories,
  missingFonts,
  onJump,
}: {
  spreadKey: string;
  pageIndices: number[];
  missingLinks: number;
  oversetStories: number;
  missingFonts: number;
  onJump: (pageIndices: number[]) => void;
}) {
  const strings = useStrings();
  const isFirstRow = pageIndices.includes(0);
  const showOversetSeam = isFirstRow && oversetStories > 0;
  const showFontSeam = isFirstRow && missingFonts > 0;
  if (missingLinks === 0 && !showOversetSeam && !showFontSeam) return null;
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
          style={chipStyle(statusColor("error"), false)}
        >
          {strings.t(M.missingLinks, { count: missingLinks })}
        </button>
      )}
      {showOversetSeam && (
        <span
          data-page-chip="overset-seam"
          title={strings.t(M.oversetSeamTitle, { count: oversetStories })}
          style={chipStyle("var(--pg-muted-fg)", true)}
        >
          {strings.t(M.oversetSeam)}
        </span>
      )}
      {showFontSeam && (
        <span
          data-page-chip="fonts-seam"
          title={strings.t(M.fontsSeamTitle, { count: missingFonts })}
          style={chipStyle("var(--pg-muted-fg)", true)}
        >
          {strings.t(M.fontsSeam)}
        </span>
      )}
    </div>
  );
}

/** Shared chip pill style. `seam` chips are dashed + muted to read as
 *  "awaiting a wire read", not a per-page fact. */
function chipStyle(color: string, seam: boolean): CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    height: 18,
    padding: "0 7px",
    borderRadius: 999,
    border: `1px ${seam ? "dashed" : "solid"} ${color}`,
    background: "transparent",
    color,
    cursor: seam ? "default" : "pointer",
    fontSize: 10,
    fontFamily: "var(--font-sans)",
    whiteSpace: "nowrap",
  };
}

/** Kit Health footer — real document metrics + the print PDF's readiness +
 *  the live risk counts (overset stories, missing links, missing
 *  fonts) from the W0.6 wire summaries. Low-res / preflight findings
 *  live in the fuller Publication-health panel. */
function HealthFooter() {
  const strings = useStrings();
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

  return (
    <div
      data-publication-health-footer
      style={{
        borderTop: "1px solid var(--pg-border)",
        padding: "10px 14px",
        background: "var(--chrome-panel-bg)",
      }}
    >
      <div className="pg-label" style={{ marginBottom: 7 }}>
        {strings.t(M.publicationHealth)}
      </div>
      {loaded ? (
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
        </>
      ) : (
        <span className="pg-ui-xs">{strings.t(M.openToSeeHealth)}</span>
      )}
    </div>
  );
}
