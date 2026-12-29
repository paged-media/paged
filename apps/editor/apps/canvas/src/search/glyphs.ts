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

// THE GLYPHS SEARCH FINDS (Direct Layout MN-2): a character by its name
// ("em dash", "one half", "copyright"), inserted at the caret as the
// Glyphs panel inserts it. Without a caret the row says so.

import {
  cockpitActionsOf,
  type SearchProviderContribution,
  type SearchResult,
} from "@paged-media/shell";
import type { CanvasClient, ContentSelection } from "@paged-media/client";

import { insertAt } from "../ui/text-editing/text-edits";
import { M } from "./messages";

export const GLYPHS_SEARCH_PROVIDER = "paged.search.glyphs";
const GLYPHS_PANEL = "paged.glyphs";

/** The named glyphs search finds, with their Unicode names' words. */
export const SEARCH_GLYPHS: ReadonlyArray<{
  glyph: string;
  name: string;
  words: readonly string[];
}> = [
  { glyph: "–", name: M.enDash, words: ["dash", "range"] },
  { glyph: "—", name: M.emDash, words: ["dash"] },
  { glyph: "…", name: M.ellipsis, words: ["dots", "horizontal ellipsis"] },
  { glyph: "·", name: M.bullet, words: ["interpunct", "dot"] },
  { glyph: "“", name: M.leftDoubleQuote, words: ["quote", "opening"] },
  { glyph: "”", name: M.rightDoubleQuote, words: ["quote", "closing"] },
  { glyph: "‘", name: M.leftSingleQuote, words: ["quote", "opening"] },
  { glyph: "’", name: M.rightSingleQuote, words: ["quote", "apostrophe"] },
  { glyph: "¶", name: M.pilcrow, words: ["paragraph mark"] },
  { glyph: "§", name: M.section, words: ["paragraph"] },
  { glyph: "†", name: M.dagger, words: ["obelisk", "footnote"] },
  { glyph: "‡", name: M.doubleDagger, words: ["footnote"] },
  { glyph: "©", name: M.copyright, words: ["legal"] },
  { glyph: "®", name: M.registered, words: ["legal", "trademark"] },
  { glyph: "™", name: M.trademark, words: ["legal", "tm"] },
  { glyph: "½", name: M.oneHalf, words: ["fraction", "half", "1/2"] },
  { glyph: "¼", name: M.oneQuarter, words: ["fraction", "quarter", "1/4"] },
  { glyph: "¾", name: M.threeQuarters, words: ["fraction", "3/4"] },
  { glyph: "°", name: M.degree, words: ["temperature", "angle"] },
  { glyph: "€", name: M.euro, words: ["currency", "eur"] },
  { glyph: "£", name: M.pound, words: ["currency", "sterling", "gbp"] },
  { glyph: "¥", name: M.yen, words: ["currency", "jpy"] },
];

interface Text {
  contentSelection?: ContentSelection | null;
  setContentSelection?: (s: ContentSelection | null) => void;
}

export function glyphsSearchProvider(
  client: () => CanvasClient | null,
): SearchProviderContribution {
  return {
    id: GLYPHS_SEARCH_PROVIDER,
    order: 40,
    heading: (strings) => strings.t(M.glyphs),
    results: ({ state, strings }) => {
      const text = (state as { contentSelection?: Text } | null)
        ?.contentSelection;
      const caret = text?.contentSelection ?? null;
      return SEARCH_GLYPHS.map((g): SearchResult => ({
        id: g.glyph,
        title: `${g.glyph}  ${strings.t(g.name)}`,
        detail: strings.t(M.insertsAtCaret),
        keywords: [strings.t(g.name), g.glyph, ...g.words],
        reason: caret ? null : strings.t(M.needsCaret),
        primary: {
          id: "insert",
          label: strings.t(M.insertGlyph),
          run: () => {
            const c = client();
            const at = text?.contentSelection ?? caret;
            if (!c || !at || !text?.setContentSelection) return;
            insertAt(c, at, g.glyph, text.setContentSelection);
          },
        },
        secondary: [
          {
            id: "panel",
            label: strings.t(M.openGlyphs),
            features: [`panel:${GLYPHS_PANEL}`],
            run: ({ scope }) =>
              cockpitActionsOf(scope).openPanel?.(GLYPHS_PANEL, {
                activate: true,
              }),
          },
        ],
      }));
    },
  };
}
