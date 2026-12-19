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

// The Pages module (Direct Layout, PN-2; ADR 1248): ONE model of the
// document's pages, sections, spreads and masters (`page-map.ts`), with
// its views: Thumbnails (15.01), List (18.18), Spreads (18.21), Artboards
// (18.04) and Variants (18.10). It replaced the Navigator, Page list,
// Spreads and Outline panels; their ids are aliases of this one
// (`deprecated-ids.json`). The canvas filmstrip is the Thumbnails view's
// strip; in Direct Layout the left dock shows the module itself.
//
// The search finds a page by folio ("F–1"), by position ("+6"), a range
// ("6–9"), a section by its prefix and a heading by its words, and goes
// to the physical page it names.

import { startTransition, Suspense, useState, useLayoutEffect } from "react";

import { LoadFailed } from "@paged-media/panel-kit";
import { lazyPart, useDocument, useEditorScope } from "@paged-media/shell";
import type { Strings } from "@paged-media/strings";

import { ArtboardsPanel, VariantsPanel } from "../../lazy-panels";
import { M } from "./messages";
import { usePageStrings } from "./page-words";
import { rememberFolios } from "./page-folios";
import { pagesNamed, usePageMap, type PageMap } from "./page-map";
import { sectionTitle } from "./sections";
import * as s from "./styles";
import { ThumbnailsView } from "./ThumbnailsView";
import { usePagesModuleState, type PagesModuleState } from "./use-pages-module";

// Thumbnails is the view the Pages tab opens at; the List (with its section
// form) and the Spreads map load the first time someone switches to them.
// The views sit in one boundary that is there from the first paint, and a
// switch is a transition: the current view stays until the next has loaded.
const ListView = lazyPart(() =>
  import("./ListView").then((m) => ({ default: m.ListView })),
);
const SpreadsView = lazyPart(() =>
  import("./SpreadsView").then((m) => ({ default: m.SpreadsView })),
);

export type PagesView =
  "thumbnails" | "list" | "spreads" | "artboards" | "variants";

const VIEWS: readonly PagesView[] = [
  "thumbnails",
  "list",
  "spreads",
  "artboards",
  "variants",
];

export function PagesModule({
  initialView = "thumbnails",
}: {
  initialView?: PagesView;
}) {
  const strings = usePageStrings();
  const { handle } = useDocument();
  const { map, error, retry } = usePageMap();
  const [view, setView] = useState<PagesView>(initialView);

  if (!handle) return <div style={s.empty}>{strings.t(M.noDocument)}</div>;
  if (error && !map)
    return (
      <LoadFailed
        message={strings.t(M.loadFailed)}
        detail={error}
        onRetry={retry}
      />
    );
  return (
    <div data-pages-module data-view={view} style={s.root}>
      <div role="tablist" aria-label={strings.t(M.views)} style={s.tabs}>
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            id={`pages-tab-${v}`}
            aria-selected={view === v}
            tabIndex={view === v ? 0 : -1}
            data-pages-view={v}
            onClick={() => startTransition(() => setView(v))}
            onKeyDown={(e) => {
              const at = VIEWS.indexOf(view);
              const step =
                e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (step === 0) return;
              e.preventDefault();
              const next = VIEWS[(at + step + VIEWS.length) % VIEWS.length]!;
              startTransition(() => setView(next));
              (
                e.currentTarget.parentElement?.querySelector(
                  `[data-pages-view="${next}"]`,
                ) as HTMLElement | null
              )?.focus();
            }}
            style={s.tab(view === v)}
          >
            {strings.t(M[v])}
          </button>
        ))}
      </div>
      {error ? (
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={error}
          onRetry={retry}
        />
      ) : null}
      {map ? (
        <MapViews map={map} view={view} />
      ) : (
        <div style={s.empty}>{strings.t(M.loading)}</div>
      )}
    </div>
  );
}

function MapViews({ map, view }: { map: PageMap; view: PagesView }) {
  const scope = useEditorScope();
  const state = usePagesModuleState(map);
  useLayoutEffect(() => {
    rememberFolios(scope, map.pages);
  }, [scope, map]);
  return (
    <div
      role="tabpanel"
      aria-labelledby={`pages-tab-${view}`}
      style={s.viewColumn}
    >
      {view === "thumbnails" || view === "list" || view === "spreads" ? (
        <PageSearch state={state} />
      ) : null}
      <Suspense fallback={null}>
        {view === "thumbnails" ? <ThumbnailsView state={state} /> : null}
        {view === "list" ? <ListView state={state} /> : null}
        {view === "spreads" ? <SpreadsView state={state} /> : null}
        {view === "artboards" ? <ArtboardsPanel /> : null}
        {view === "variants" ? <VariantsPanel /> : null}
      </Suspense>
    </div>
  );
}

interface SearchHit {
  readonly key: string;
  readonly words: string;
  readonly pages: readonly string[];
}

/** What the search names: pages by folio, position or range (each paired
 *  with its physical page when two share a folio), sections by prefix,
 *  headings by their words. */
function searchHits(
  query: string,
  state: PagesModuleState,
  t: Strings["t"],
  strings: Strings,
): SearchHit[] {
  const q = query.trim();
  if (q === "") return [];
  const { map } = state;
  const hits: SearchHit[] = [];
  const named = pagesNamed(q, map);
  if (named) {
    if (named.length === 1) {
      const p = map.page.get(named[0]!)!;
      const shared = map.pages.filter((o) => o.folio === p.folio).length > 1;
      hits.push({
        key: `page:${p.id}`,
        words: t(shared || /^\+/.test(q) ? M.resultPhysical : M.resultPage, {
          folio: p.folio,
          position: p.position,
        }),
        pages: [p.id],
      });
    } else {
      hits.push({
        key: `range:${q}`,
        words: t(M.sectionRange, { range: q }),
        pages: named,
      });
    }
  }
  const lower = q.toLowerCase();
  map.sections.forEach((sec, i) => {
    if (!sec.id || sec.prefix === "") return;
    if (!sec.prefix.toLowerCase().startsWith(lower.replace(/[-–\s]+$/, "")))
      return;
    const first = map.pages[sec.start];
    if (!first) return;
    hits.push({
      key: `section:${sec.id}`,
      words: t(M.resultSection, {
        name: sectionTitle(strings, map, i).trim(),
        folio: first.folio,
      }),
      pages: [first.id],
    });
  });
  if (q.length >= 2)
    for (const p of map.pages) {
      const title = state.titleOf(p);
      if (title && title.toLowerCase().includes(lower))
        hits.push({
          key: `heading:${p.id}`,
          words: t(M.resultHeading, { text: title, folio: p.folio }),
          pages: [p.id],
        });
    }
  return hits.slice(0, 20);
}

function PageSearch({ state }: { state: PagesModuleState }) {
  const strings = usePageStrings();
  const [query, setQuery] = useState("");
  const hits = searchHits(query, state, strings.t, strings);
  const go = (hit: SearchHit) => {
    state.camera.fit(hit.pages, hit.pages.length > 1 ? "fitSpread" : "fitPage");
  };
  return (
    <div style={s.searchRow}>
      <input
        type="search"
        data-pages-search
        value={query}
        placeholder={strings.t(M.search)}
        aria-label={strings.t(M.search)}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits[0]) {
            e.preventDefault();
            go(hits[0]);
          }
          if (e.key === "Escape" && query !== "") {
            e.preventDefault();
            e.stopPropagation();
            setQuery("");
          }
        }}
        style={s.searchInput}
      />
      {query.trim() !== "" ? (
        hits.length > 0 ? (
          <ul aria-label={strings.t(M.searchResults)} style={s.results}>
            {hits.map((hit) => (
              <li key={hit.key}>
                <button
                  type="button"
                  data-pages-hit={hit.key}
                  onClick={() => go(hit)}
                  style={s.resultButton}
                >
                  {hit.words}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p data-pages-no-results style={s.note}>
            {strings.t(M.noResults, { query: query.trim() })}
          </p>
        )
      ) : null}
    </div>
  );
}
