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

import type { Mutation, PageSummary } from "@paged-media/client";
import {
  getPageSelection,
  pageRange,
  pageSelectionIn,
  scopeOf,
  setPageSelection,
  type PagedEditor,
} from "@paged-media/shell";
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
import {
  insertPagesAfter,
  namedTarget,
  type VerbOutcome,
} from "../../panels/pages/module/page-verbs";
import { pageFolioOf } from "../../panels/pages/module/page-folios";
import { confirmDeletePages } from "./delete-pages-confirm";

/** B3 — deleting a page had NO menu route at all. `deletePage` was
 *  reachable only from `paged.pages-list`, a panel in no mode's slots,
 *  so a designer using the default layout could add pages and never
 *  remove one.
 *
 *  Layout ▸ Delete pages… (the Direct Layout brief's 08.06) acts on the
 *  pages highlighted in the Pages panel (the page selection), else on the
 *  page the camera is on — the page `Add page` inserts after, so the two
 *  verbs read as a pair. Scrolling or panning never changes which pages
 *  those are: the camera only decides when nothing is highlighted. */
export function deletePagesTarget(paged: PagedEditor): readonly string[] {
  const order = (paged.document.handle?.pageIds ?? []).map(String);
  const picked = pageSelectionIn(getPageSelection(scopeOf(paged)), order);
  if (picked.length > 0) return picked;
  const inView = currentPageTarget(paged)?.pageId ?? null;
  return inView ? [inView] : [];
}

/** Layout ▸ "Delete pages 6–7…": the row names the pages it acts on. */
export function deletePagesLabel(state: unknown): string | null {
  const paged = state as PagedEditor | null;
  if (!paged?.document?.handle) return null;
  const ids = deletePagesTarget(paged);
  if (ids.length === 0) return null;
  const order = paged.document.handle.pageIds.map(String);
  return t(M.deletePagesLabel, {
    count: ids.length,
    range: pageRange(ids, order),
  });
}

/** Delete `pageIds` (default: `deletePagesTarget`) now, in one batch: one
 *  undo step. Refuses on the last page: a document with no pages is not a
 *  state the editor recovers from gracefully, and the engine's own
 *  refusal message would reach the user as jargon. */
export async function deletePages(
  paged: PagedEditor,
  report: InsertReport,
  pageIds: readonly string[] = deletePagesTarget(paged),
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Delete page")) return REFUSED;
  if (pageIds.length === 0) {
    report("error", t(M.deletePageNoPage));
    return REFUSED;
  }
  const pageCount = paged.document.handle?.pageCount ?? 0;
  if (pageCount <= pageIds.length) {
    report(
      "error",
      refused("Delete page", t(pageCount <= 1 ? M.onlyPage : M.keepOnePage)),
    );
    return REFUSED;
  }
  const reply = await paged.client.mutate(
    pageIds.length === 1
      ? { op: "deletePage", args: { pageId: pageIds[0]! } }
      : ({
          op: "batch",
          args: {
            ops: pageIds.map((pageId) => ({
              op: "deletePage",
              args: { pageId },
            })),
          },
        } as Mutation),
  );
  const refusal = refusalOf(reply);
  if (refusal) {
    report("error", refused("Delete page", refusal));
    return REFUSED;
  }
  return outcomeOf(reply);
}

/** The command (`paged.insert.deletePage`): where the editor shows the
 *  confirmation, it opens it for the target pages, pinned with their
 *  numbers ("Delete pages 6–7?"); a headless editor, a script's, deletes
 *  them at once. */
export async function requestDeletePages(
  paged: PagedEditor,
  report: InsertReport,
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Delete page")) return REFUSED;
  const ids = deletePagesTarget(paged);
  const order = (paged.document.handle?.pageIds ?? []).map(String);
  if (
    ids.length > 0 &&
    confirmDeletePages(scopeOf(paged), {
      ids,
      range: pageRange(ids, order),
    })
  )
    return { applied: false, createdId: null };
  return deletePages(paged, report, ids);
}

/** How many pages Insert after and Append make, and which master they
 *  show (the Pages module's Insert options); absent: one page, the
 *  master of the page it follows. */
export interface InsertPagesOptions {
  count?: number;
  /** The engine's master reference; null: none. */
  master?: string | null;
}

/** The `{ count, master }` payload of Insert after / Append. */
export function insertOptionsOf(payload: unknown): InsertPagesOptions {
  if (typeof payload !== "object" || payload === null) return {};
  const p = payload as { count?: unknown; master?: unknown };
  const out: InsertPagesOptions = {};
  if (typeof p.count === "number" && Number.isInteger(p.count) && p.count > 0)
    out.count = Math.min(p.count, 999);
  if (typeof p.master === "string" || p.master === null) out.master = p.master;
  return out;
}

/** The page Insert after acts on (Direct Layout 15.01, 18.18): the last
 *  page picked in the Pages module, else the page in view. */
export function insertTarget(paged: PagedEditor): string | null {
  const order = (paged.document.handle?.pageIds ?? []).map(String);
  const picked = pageSelectionIn(getPageSelection(scopeOf(paged)), order);
  return namedTarget(picked, currentPageTarget(paged)?.pageId ?? null);
}

/** Layout ▸ "Insert page after N": its label names the page it acts on. */
export function insertAfterLabel(state: unknown): string | null {
  const paged = state as PagedEditor | null;
  if (!paged?.document?.handle) return null;
  const target = insertTarget(paged);
  if (!target) return null;
  return t(M.insertAfter, { page: pageFolioOf(paged, target) });
}

/** The master `page` shows, as the engine references it (null: none). */
async function masterOf(
  paged: PagedEditor,
  page: string | null,
): Promise<string | null> {
  if (!page) return null;
  const pages = await paged.client.collection<PageSummary>("pages");
  return pages.find((p) => p.selfId === page)?.appliedMaster ?? null;
}

async function insertPages(
  paged: PagedEditor,
  report: InsertReport,
  verb: string,
  after: string | null,
  options: InsertPagesOptions,
): Promise<InsertOutcome> {
  const master =
    options.master !== undefined
      ? options.master
      : await masterOf(paged, after);
  const done: VerbOutcome = await insertPagesAfter(
    paged.client,
    after,
    master,
    options.count ?? 1,
  );
  if (!done.ok) {
    report("error", refused(verb, done.refusal));
    return REFUSED;
  }
  // The new pages are what the next verb names: the module reveals them.
  if (done.created.length > 0)
    setPageSelection(scopeOf(paged), done.created, done.order);
  return { applied: true, createdId: null };
}

/** Layout ▸ Add page, the Pages module's Insert after and its key (Direct
 *  Layout 15.01): new pages AFTER the named page, with its master. */
export async function addPage(
  paged: PagedEditor,
  report: InsertReport,
  options: InsertPagesOptions = {},
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Add page")) return REFUSED;
  return insertPages(paged, report, "Add page", insertTarget(paged), options);
}

/** A fresh page after page `pageId`, else after the page Add page acts
 *  on (Direct Layout MN-3: a page's context menu names its page). */
export async function addPageAfter(
  paged: PagedEditor,
  report: InsertReport,
  pageId: string | null,
): Promise<InsertOutcome> {
  if (pageId === null) return addPage(paged, report);
  if (blockedFor(paged, report, "Add page")) return REFUSED;
  return insertPages(paged, report, "Add page", pageId, {});
}

/** Layout ▸ Append page and the Pages module's Append: new pages after
 *  the last page, with its master. */
export async function appendPage(
  paged: PagedEditor,
  report: InsertReport,
  options: InsertPagesOptions = {},
): Promise<InsertOutcome> {
  if (blockedFor(paged, report, "Append page")) return REFUSED;
  const ids = paged.document.handle?.pageIds ?? [];
  const last = ids.length > 0 ? String(ids[ids.length - 1]) : null;
  return insertPages(paged, report, "Append page", last, options);
}

/** Delete page is unavailable in a one-page document: the menu greys it,
 *  as the Pages module does (Direct Layout 18.18). */
export function deletePageApplies(state: unknown): boolean {
  const pages = (
    state as { document?: { handle?: { pageCount?: number } | null } } | null
  )?.document?.handle?.pageCount;
  return (pages ?? 0) > 1;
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
