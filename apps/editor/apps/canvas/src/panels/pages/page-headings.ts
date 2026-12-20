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

// The headings of the document, for the views that name a page or a place
// by them.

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
