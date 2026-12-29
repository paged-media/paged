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

// Check results in words (state/check-results.ts): the pages a job
// covers, its standard and profile, when a check ran and what it found.
// Pure: every surface that states a check (Preflight, Health, the shelf,
// the Prepress and Export bars, the export's result) says it the same way.

import type { ElementId } from "@paged-media/client";
import type { Strings } from "@paged-media/strings";

import { printStandardLabel } from "../../lib/print-output";
import type {
  CheckFinding,
  CheckJobSpec,
  CheckView,
  PageRange,
} from "../../state/check-results";
import { CHECK } from "./messages";

type Words = Pick<Strings, "t">;

/** "All pages", "Page 7", "Pages 6–17" (1-based). */
export function pagesWords(
  strings: Words,
  range: PageRange | null,
  pageCount?: number,
): string {
  if (!range)
    return pageCount
      ? strings.t(CHECK.pagesAllCount, { count: pageCount })
      : strings.t(CHECK.pagesAll);
  return range.from === range.to
    ? strings.t(CHECK.pagesOne, { page: range.from + 1 })
    : strings.t(CHECK.pagesRange, { from: range.from + 1, to: range.to + 1 });
}

/** The name of what a job writes: "PDF/X-4", "PDF 1.4", else as given. */
export function formatWords({
  format,
  version,
}: Pick<CheckJobSpec, "format" | "version">): string {
  return format === "pdfx4" ||
    format === "pdfx1a" ||
    format === "pdfx3" ||
    format === "pdf17"
    ? printStandardLabel(format, version)
    : format;
}

/** "Press edition", else the standard's name. */
export function jobWords(job: CheckJobSpec): string {
  return job.name ?? formatWords(job);
}

/** "14:32". */
export function clockWords(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "just now", "2 minutes ago", "1 hour ago". */
export function agoWords(strings: Words, at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return strings.t(CHECK.justNow);
  if (minutes < 60) return strings.t(CHECK.minutesAgo, { count: minutes });
  return strings.t(CHECK.hoursAgo, { count: Math.floor(minutes / 60) });
}

/** Why the shown result does not hold, in a sentence; null when it does. */
export function changedWords(strings: Words, view: CheckView): string | null {
  if (view.status !== "changed") return null;
  if (view.changedBy === "job" && view.job)
    return strings.t(CHECK.changedByJob, { job: jobWords(view.job) });
  return strings.t(CHECK.changedByEdit, {
    revision: view.now?.revision ?? 0,
  });
}

/** A page item's kind in words: "Text frame", "Rectangle". */
export function kindWords(strings: Words, item: ElementId): string {
  switch (item.kind) {
    case "textFrame":
      return strings.t(CHECK.frameText);
    case "rectangle":
      return strings.t(CHECK.frameRect);
    case "oval":
      return strings.t(CHECK.frameOval);
    case "polygon":
      return strings.t(CHECK.framePolygon);
    case "graphicLine":
      return strings.t(CHECK.frameLine);
    case "group":
      return strings.t(CHECK.frameGroup);
    default:
      return strings.t(CHECK.frameObject);
  }
}

/** Where a finding is, as a person names it: "Final frame, p 7" (the
 *  item's own name when it has one, else its kind), "p 7", or null for a
 *  finding about the document. Never a raw id. */
export function locatorWords(
  strings: Words,
  finding: Pick<CheckFinding, "item" | "pageIndex">,
  names: ReadonlyMap<string, string>,
): string | null {
  const page = finding.pageIndex === null ? null : finding.pageIndex + 1;
  if (finding.item) {
    const object =
      names.get(itemKey(finding.item)) ?? kindWords(strings, finding.item);
    return page === null ? object : strings.t(CHECK.onPage, { object, page });
  }
  return page === null ? null : strings.t(CHECK.page, { page });
}

/** The key `names` holds an item's name under. */
export function itemKey(item: ElementId): string {
  const raw = (item as { id: unknown }).id;
  return `${item.kind}:${typeof raw === "string" ? raw : JSON.stringify(raw)}`;
}
