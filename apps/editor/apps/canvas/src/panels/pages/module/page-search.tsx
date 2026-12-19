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

// The Pages panel's search: what it names and where each result goes.

import { useState } from "react";

import type { Strings } from "@paged-media/strings";

import { PanelSearch } from "../../../ui/panel-search";
import { M } from "./messages";
import { pagesNamed } from "./page-map";
import { usePageStrings } from "./page-words";
import { sectionTitle } from "./sections";
import * as s from "./styles";
import type { PagesModuleState } from "./use-pages-module";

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

export function PageSearch({
  state,
  onClose,
}: {
  state: PagesModuleState;
  onClose: () => void;
}) {
  const strings = usePageStrings();
  const [query, setQuery] = useState("");
  const hits = searchHits(query, state, strings.t, strings);
  const go = (hit: SearchHit) => {
    state.camera.fit(hit.pages, hit.pages.length > 1 ? "fitSpread" : "fitPage");
  };
  return (
    <PanelSearch
      label={strings.t(M.search)}
      value={query}
      onChange={setQuery}
      onClose={onClose}
      onEnter={() => hits[0] && go(hits[0])}
      data={{ "data-pages-search": "" }}
    >
      {query.trim() !== "" ? (
        hits.length > 0 ? (
          <ul aria-label={strings.t(M.searchResults)} style={s.results}>
            {hits.map((hit) => (
              <li key={hit.key}>
                <button
                  type="button"
                  data-pages-hit={hit.key}
                  onClick={() => go(hit)}
                  className="pg-text-button"
                  style={s.resultButton}
                >
                  {hit.words}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p data-pages-no-results className="pg-panel-note" style={s.note}>
            {strings.t(M.noResults, { query: query.trim() })}
          </p>
        )
      ) : null}
    </PanelSearch>
  );
}
