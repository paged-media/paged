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

// The document facts the Export PDF dialog checks and previews
// (chrome/export-pdf/facts.ts): the page count, the page in view, the name
// and the pages' sizes and bleeds, from the meta and the handle.

import { describe, expect, test } from "bun:test";

import type {
  DocumentHandle,
  DocumentMeta,
  DocumentStats,
  PageSummary,
} from "@paged-media/client";

import { pdfDocumentFacts } from "../../../src/chrome/export-pdf/facts";

const handle = {
  docId: "d",
  pageCount: 3,
  pageIds: ["p1", "p2", "p3"],
} as unknown as DocumentHandle;
const meta = (m: Partial<DocumentMeta>) =>
  ({ pageCount: 3, activePage: null, documentName: "", ...m }) as DocumentMeta;
const none = { pages: null, fonts: null, links: null, stats: null };

describe("pdfDocumentFacts", () => {
  test("no document: nothing loaded, no pages, named document", () => {
    const f = pdfDocumentFacts({ handle: null, meta: null, ...none });
    expect(f).toMatchObject({
      loaded: false,
      pageCount: 0,
      currentPage: 0,
      documentName: "Untitled document",
      pages: null,
      oversetStories: null,
    });
  });

  test("the meta's count and page in view win; the handle stands in for the count", () => {
    expect(
      pdfDocumentFacts({
        handle,
        meta: meta({ pageCount: 5, activePage: "p2" as never }),
        ...none,
      }),
    ).toMatchObject({ loaded: true, pageCount: 5, currentPage: 1 });
    expect(pdfDocumentFacts({ handle, meta: null, ...none })).toMatchObject({
      loaded: true,
      pageCount: 3,
      currentPage: 0,
    });
  });

  test("a page in view the handle does not have reads as the first", () => {
    expect(
      pdfDocumentFacts({
        handle,
        meta: meta({ activePage: "gone" as never }),
        ...none,
      }).currentPage,
    ).toBe(0);
  });

  test("the name, the pages' sizes, bleeds and folios, the overset stories", () => {
    const page = {
      selfId: "p1",
      sizePt: [612, 792],
      bleedTopPt: 9,
      bleedLeftPt: 9,
      bleedBottomPt: 9,
      bleedRightPt: 9,
      name: "1",
    } as unknown as PageSummary;
    const f = pdfDocumentFacts({
      handle,
      meta: meta({ documentName: "Annual" }),
      pages: [page],
      fonts: [],
      links: [],
      stats: { overset_stories: 2 } as DocumentStats,
    });
    expect(f.documentName).toBe("Annual");
    expect(f.pages).toEqual([
      {
        sizePt: [612, 792],
        bleedTopPt: 9,
        bleedLeftPt: 9,
        bleedBottomPt: 9,
        bleedRightPt: 9,
        // The folio a page range names it by ("F–1", "iii").
        label: "1",
      },
    ]);
    expect(f.oversetStories).toBe(2);
    expect(f.fonts).toEqual([]);
  });
});
