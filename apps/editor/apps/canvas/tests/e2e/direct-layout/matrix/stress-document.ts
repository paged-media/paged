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

// The brief's stress cases (§06) in one generated document: names longer
// than any column shows (the file, a style, a swatch, a layer, every
// object), thousands of objects, a font nobody has, and a story that does
// not fit its frames. Deterministic bytes, no corpus.

import { buildFixtureIdml, rect, textFrame } from "@paged-media/test-kit";

/** 96 characters that tell nothing apart before the 60th. */
export const LONG =
  "Feature opening spread with the pull quote and the long standfirst that nobody renamed since May";

export const MISSING_FONT = "Vanished Grotesk";

/** The text frame on every page, and the first page's frame 1 (its top
 *  left object): x, y, width, height in page points. */
export const TEXT_BOX = [36, 400, 540, 70] as const;
export const FIRST_OBJECT = { id: "r0x0", box: [36, 36, 20, 18] as const };

/** 12 pages of 261 objects; a DOM test asks for fewer. */
export function stressDocument({ pageCount = 12, perPage = 260 } = {}) {
  const [x, y, w, h] = TEXT_BOX;
  const pages = Array.from({ length: pageCount }, (_, p) => ({
    id: `sp${p}`,
    items: [
      ...Array.from({ length: perPage }, (_, i) => {
        const left = 36 + (i % 20) * 27;
        const top = 36 + Math.floor(i / 20) * 24;
        return rect(`r${p}x${i}`, [top, left, top + 18, left + 20], {
          fill: "Color/Long",
        }).replace(
          "<Rectangle ",
          `<Rectangle Name="${LONG} ${p + 1}.${i + 1}" ItemLayer="layer-long" `,
        );
      }),
      textFrame(`t${p}`, [y, x, y + h, x + w], `st${p}`).replace(
        "<TextFrame ",
        `<TextFrame Name="${LONG} text ${p + 1}" ItemLayer="layer-long" `,
      ),
    ],
  }));
  const stories = pages.map((_, p) => ({
    id: `st${p}`,
    // Page 1's story is longer than its frame; the others fit.
    paragraphs: Array.from({ length: p === 0 ? 30 : 2 }, (_, i) => ({
      text: `${p + 1}.${i + 1} Paper that folds without cracking takes ink more slowly.`,
      style: "ParagraphStyle/Long",
      ...(p === 1 ? { characterAttrs: `AppliedFont="${MISSING_FONT}"` } : {}),
    })),
  }));
  const bytes = buildFixtureIdml({
    name: LONG,
    pages,
    stories,
    documentItems: [
      `<Layer Self="layer-long" Name="${LONG}" Visible="true" Locked="false"/>`,
    ],
    colors: [
      `<Color Self="Color/Long" Model="Process" Space="CMYK" ColorValue="0 20 40 0" Name="${LONG}"/>`,
    ],
    styles: {
      paragraph: [
        `<ParagraphStyle Self="ParagraphStyle/Long" Name="${LONG}" PointSize="12" Leading="14">` +
          `<Properties><AppliedFont type="string">Inter</AppliedFont></Properties></ParagraphStyle>`,
      ],
    },
  });
  return {
    file: `${LONG}.idml`,
    bytes: Buffer.from(bytes),
    pages: pageCount,
    objects: pageCount * (perPage + 1),
  };
}
