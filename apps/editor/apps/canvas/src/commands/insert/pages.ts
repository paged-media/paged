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

// Add page, Delete page and Facing pages.

import type { PagedEditor } from "@paged-media/shell";
import { refusalOf } from "../object";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import { currentPageTarget } from "./geometry";
import {
  type InsertOutcome,
  type InsertReport,
  REFUSED,
  blockedFor,
  outcomeOf,
  refused,
} from "./guards";

/** B3 — deleting a page had NO menu route at all. `deletePage` was
 *  reachable only from `paged.pages-list`, a panel in no mode's slots,
 *  so a designer using the default layout could add pages and never
 *  remove one.
 *
 *  Targets the page the camera is on, which is the same page `Add page`
 *  inserts after — the two verbs then read as a pair rather than one
 *  acting on the view and the other on a hidden selection. Refuses on
 *  the last page: a document with no pages is not a state the editor
 *  recovers from gracefully, and the engine's own refusal message would
 *  reach the user as jargon. */
export async function deleteCurrentPage(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Delete page")) return REFUSED;
  const target = currentPageTarget(paged);
  if (!target) {
    report("error", t(M.deletePageNoPage));
    return REFUSED;
  }
  if ((paged.document.handle?.pageCount ?? 0) <= 1) {
    report("error", refused("Delete page", t(M.onlyPage)));
    return REFUSED;
  }
  const reply = await paged.client.mutate({
    op: "deletePage",
    args: { pageId: target.pageId },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    report("error", refused("Delete page", refusal));
    return REFUSED;
  }
  return outcomeOf(reply);
}

/** Layout ▸ Add page — a fresh page AFTER the current one (the
 *  pages-list panel's `insertPage` shape; no master). */
export async function addPage(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  return addPageAfter(paged, report, null);
}

/** A fresh page after page `pageId`, else after the current one (Direct
 *  Layout MN-3: a page's context menu names its page). */
export async function addPageAfter(
  paged: PagedEditor,
  report: InsertReport,
  pageId: string | null,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Add page")) return REFUSED;
  const after = pageId ?? currentPageTarget(paged)?.pageId ?? null;
  const reply = await paged.client.mutate({
    op: "insertPage",
    args: { afterPageId: after, masterId: null },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    report("error", refused("Add page", refusal));
    return REFUSED;
  }
  return outcomeOf(reply);
}

/** Engine ADR 1312 — lay the pages out as facing spreads (page 1 on the
 *  right, then left/right pairs) or as single pages: one undo step that
 *  keeps every item on its page. `facing` absent toggles what the document
 *  says now. */
export async function setFacingPages(
  paged: PagedEditor,
  report: InsertReport,
  facing?: boolean,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Facing pages")) return REFUSED;
  const next =
    facing ?? !((await paged.client.documentMeta()).facingPages ?? false);
  const reply = await paged.client.mutate({
    op: "setFacingPages",
    args: { facing: next },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    report("error", refused("Facing pages", refusal));
    return REFUSED;
  }
  return outcomeOf(reply);
}

/** The `{ facing }` payload of `paged.insert.facingPages`, or undefined. */
export function facingOf(payload: unknown): boolean | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const v = (payload as { facing?: unknown }).facing;
  return typeof v === "boolean" ? v : undefined;
}
