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
// (`lib/export-readiness.ts` derives the checks and the preview from them).

import type {
  DocumentHandle,
  DocumentMeta,
  DocumentStats,
  FontSummary,
  LinkSummary,
  PageSummary,
} from "@paged-media/client";
import { printOutputFacts } from "../../lib/print-output";
import type { PdfDocumentFacts } from "../../lib/export-readiness";
import { documentTitleOf } from "../../state/documents/names";

/** What the dialog reads of the open document. */
export interface PdfDocumentSources {
  handle: DocumentHandle | null;
  meta: DocumentMeta | null;
  pages: readonly PageSummary[] | null;
  fonts: readonly FontSummary[] | null;
  links: readonly LinkSummary[] | null;
  stats: DocumentStats | null;
  /** The opened file's name, for a document that carries none. */
  sourceName?: string | null;
  /** The profiles the engine holds, by name. */
  profiles?: readonly string[];
}

/** The document's facts: its pages, the page in view, its name and the
 *  print-output facts (ADR 266: the Export Center's pill and this dialog's
 *  default standard come from the one derivation). */
export function pdfDocumentFacts({
  handle,
  meta,
  pages,
  fonts,
  links,
  stats,
  sourceName,
  profiles,
}: PdfDocumentSources): PdfDocumentFacts {
  const pageCount = meta?.pageCount ?? handle?.pageCount ?? 0;
  return {
    loaded: handle != null && pageCount > 0,
    pageCount,
    currentPage: Math.max(
      0,
      meta?.activePage && handle ? handle.pageIds.indexOf(meta.activePage) : 0,
    ),
    print: printOutputFacts(meta),
    pages: pages
      ? pages.map((p) => ({
          sizePt: p.sizePt,
          label: p.name ?? null,
          bleedTopPt: p.bleedTopPt,
          bleedLeftPt: p.bleedLeftPt,
          bleedBottomPt: p.bleedBottomPt,
          bleedRightPt: p.bleedRightPt,
        }))
      : null,
    fonts,
    links,
    oversetStories: stats?.overset_stories ?? null,
    hasText: stats ? stats.glyphs > 0 : null,
    documentName: documentTitleOf(meta?.documentName, sourceName),
    profiles: profiles ?? null,
  };
}
