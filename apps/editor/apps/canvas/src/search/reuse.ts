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

// REUSABLE ELEMENTS (the brief's 16.03; editor ADR 207, amendment of
// 2026-12-18, and ADR 1248 DL-D6). The Components library has no engine
// behind it, so its placeholder panel is registered in development builds
// only and no production menu offers it. A search for components, a
// component library or reusable elements finds instead the live tools for
// each kind of reuse that THIS editor has installed: Draw's symbols and
// graphic styles when the Draw module is there, and the publication's
// master pages and object styles. A destination the editor lacks, or a
// host forbids, is not listed.

import {
  cockpitActionsOf,
  type FeatureId,
  type PanelRegistry,
  type SearchProviderContribution,
  type SearchResult,
} from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import { loadSearchLanguages, searchLanguages } from "./languages";

export const REUSE_SEARCH_PROVIDER = "paged.search.reuse";

const M = defineMessages("app.searchReuse", {
  heading: "Reusable elements",
  keywords: "components, component library, reusable elements, reuse",
  symbols: "Reuse artwork across linked instances",
  graphicStyles: "Reuse fills, strokes and effects",
  masterPages: "Repeat folios and page furniture",
  objectStyles: "Reuse image fitting and frame settings",
  inDraw: "Draw · {detail}",
  inPublication: "This publication · {detail}",
  open: "Open {panel}",
});

/** Each kind of reuse, and the panel that offers it. */
const DESTINATIONS: ReadonlyArray<{
  panel: string;
  detail: string;
  draw: boolean;
}> = [
  { panel: "media.paged.draw.panel.symbols", detail: M.symbols, draw: true },
  {
    panel: "media.paged.draw.panel.graphicStyles",
    detail: M.graphicStyles,
    draw: true,
  },
  { panel: "paged.master-pages", detail: M.masterPages, draw: false },
  { panel: "paged.object-styles", detail: M.objectStyles, draw: false },
];

/** The words a reuse result is found by, in English and every shipped
 *  language whose catalogue is in (./languages.ts). */
function keywords(): string[] {
  const all = searchLanguages();
  return [
    ...new Set(
      all.flatMap((s) =>
        s
          .t(M.keywords)
          .split(",")
          .map((w) => w.trim())
          .filter(Boolean),
      ),
    ),
  ];
}

export function reuseSearchProvider(
  panels: Pick<PanelRegistry, "get">,
): SearchProviderContribution {
  // The shipped languages, asked for when search first runs.
  let languages: Promise<void> | null = null;
  return {
    id: REUSE_SEARCH_PROVIDER,
    order: 60,
    heading: (strings) => strings.t(M.heading),
    results: ({ strings }) => {
      languages ??= loadSearchLanguages();
      const words = keywords();
      const out: SearchResult[] = [];
      for (const d of DESTINATIONS) {
        const panel = panels.get(d.panel);
        if (!panel) continue;
        const detail = strings.t(d.detail);
        out.push({
          id: d.panel,
          title: panel.title,
          detail: strings.t(d.draw ? M.inDraw : M.inPublication, { detail }),
          keywords: [...words, detail],
          icon: panel.icon ?? "ui-component",
          features: [`panel:${d.panel}` as FeatureId],
          primary: {
            id: "open",
            label: strings.t(M.open, { panel: panel.title }),
            run: ({ scope }) => cockpitActionsOf(scope).openPanel?.(d.panel),
          },
        });
      }
      return out;
    },
  };
}
