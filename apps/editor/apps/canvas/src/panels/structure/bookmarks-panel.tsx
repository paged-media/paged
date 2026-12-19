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

// Bookmarks (Direct Layout 20.02), a member of the References family.
//
// The document's bookmarks as an outline, each with the page it goes to by
// its folio, so a moved page shows its new number. A bookmark whose page is
// gone, or that goes nowhere, is flagged Missing: the PDF export leaves it
// out, and a bookmark with nothing under it can be pointed at the page on
// screen again in one undo step (delete and re-create in its place: the
// engine has no op that re-aims a bookmark, so one with bookmarks under it
// says so instead). Bookmark this view adds the page on screen, named
// after its first heading (an editable suggestion). The panel says whether
// the PDF export writes the bookmarks as its outline, as the Export PDF
// options are set, and leads there; it does not change them.

import { useState, useSyncExternalStore } from "react";

import {
  ListRows,
  loadPdfForm,
  onExportPdfDialog,
  PAGED_FILE_EXPORT_PDF,
  useCanvasClient,
  useCollectionRead,
  useCurrentPage,
  useDocument,
  useEditorScope,
  useRegistries,
  type EditorScope,
} from "@paged-media/shell";
import type {
  BookmarkSummary,
  Mutation,
  PageSummary,
} from "@paged-media/client";
import { refusalText } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import { M as PANEL_TITLES } from "../panel-titles";

import { pageDoorsOf } from "../../plugins/plugin-pages";
import { FamilyTabs } from "../panel-family";
import { headingsOf } from "../pages/page-headings";
import { REFERENCE_PANELS, REFERENCES_FAMILY } from "./references/family";
import {
  button,
  field,
  line,
  Outcome,
  pageIndex,
  ReadStates,
  Reason,
  section,
} from "./references/shared";

const M = defineMessages("app.bookmarksPanel", {
  loading: "Loading bookmarks…",
  failed: "The bookmarks could not be read.",
  empty: "No bookmarks in this document.",
  page: "Page {name}",
  aTextAnchor: "A text anchor",
  missing: "Missing",
  missingPage: "Its page is gone",
  noDestination: "It goes nowhere",
  thisView: "Bookmark this view",
  name: "Bookmark name",
  pageName: "Page {folio}",
  added: "Bookmarked page {folio}.",
  noPage: "There is no page on screen.",
  goTo: "Go to page {folio}",
  rename: "Rename",
  renamed: "The bookmark was renamed.",
  delete: "Delete",
  deleteWithChildren:
    "{count, plural, one {Delete with the bookmark under it} other {Delete with the # bookmarks under it}}",
  deleted: "The bookmark was deleted.",
  retarget: "Point at page {folio}",
  retargeted: "The bookmark goes to page {folio} now.",
  retargetGated:
    "This bookmark has bookmarks under it. Re-aiming it needs an engine operation this version does not have: bookmark the page again and move them under the new one.",
  missingLeftOut: "The PDF export leaves out a bookmark whose page is gone.",
  pdfIncluded: "The PDF export writes these bookmarks as its outline.",
  pdfHeadings:
    "The PDF export builds its outline from the headings, not from these bookmarks.",
  pdfOff:
    "The PDF export leaves the bookmarks out: Bookmarks is off in its options.",
  pdfOptions: "PDF export options…",
});

/** Where a bookmark goes, in the pages as they are now. */
type Place =
  | { state: "page"; pageId: string; folio: string }
  | { state: "text" }
  | { state: "missing"; why: "page" | "none" };

function placeOf(
  b: BookmarkSummary,
  pages: ReturnType<typeof pageIndex>,
): Place {
  if (b.destinationPage) {
    const page = pages.get(b.destinationPage);
    return page
      ? { state: "page", pageId: b.destinationPage, folio: page.folio }
      : { state: "missing", why: "page" };
  }
  return b.destination ? { state: "text" } : { state: "missing", why: "none" };
}

/** How the next PDF export treats the bookmarks (its stored options). */
type PdfOutline = "bookmarks" | "headings" | "off";

function pdfOutline(scope: EditorScope): PdfOutline {
  const form = loadPdfForm(scope);
  if (form.headingOutline) return "headings";
  return form.bookmarks ? "bookmarks" : "off";
}

/** The options as stored, read again when the Export PDF dialog closes. */
function usePdfOutline(): PdfOutline {
  const scope = useEditorScope();
  return useSyncExternalStore(
    (changed) => onExportPdfDialog(scope, () => changed()),
    () => pdfOutline(scope),
  );
}

async function apply(
  client: ReturnType<typeof useCanvasClient>,
  ops: Mutation[],
): Promise<string | null> {
  const mutation =
    ops.length === 1
      ? ops[0]!
      : ({ op: "batch", args: { ops } } as unknown as Mutation);
  const reply = await client.mutate(mutation);
  return reply.kind === "mutationFailed"
    ? refusalText(reply.payload.error, "Bookmark")
    : null;
}

type Report = (outcome: { ok: boolean; text: string }) => void;

/** Bookmark the page on screen, named after its first heading. */
function BookmarkThisView({
  pages,
  onOutcome,
}: {
  pages: ReturnType<typeof pageIndex>;
  onOutcome: Report;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const current = useCurrentPage();
  const { handle, resolution } = useDocument();
  const [name, setName] = useState("");
  const pageId = current.pageId ? String(current.pageId) : null;
  const folio = pageId ? (pages.get(pageId)?.folio ?? "") : "";
  const pageIds = (handle?.pageIds ?? []).map(String);
  const headingHere = resolution
    ? headingsOf(resolution.numbering, pageIds).find(
        (h) => h.pageIndex === current.index && h.text.trim() !== "",
      )
    : undefined;
  const suggestion =
    headingHere?.text.trim() ?? (folio ? strings.t(M.pageName, { folio }) : "");
  const add = async () => {
    if (!pageId) return;
    const refusal = await apply(client, [
      {
        op: "createBookmark",
        args: { name: name.trim() || suggestion, page: pageId },
      } as Mutation,
    ]);
    onOutcome(
      refusal
        ? { ok: false, text: refusal }
        : { ok: true, text: strings.t(M.added, { folio }) },
    );
    if (!refusal) setName("");
  };
  return (
    <div className="px-3 pt-2 pb-1 flex gap-2" data-bookmark-this-view>
      <input
        className={field}
        style={line}
        aria-label={strings.t(M.name)}
        placeholder={suggestion}
        value={name}
        onChange={(e) => setName(e.target.value)}
        data-bookmark-name
      />
      <button
        type="button"
        className={`${button} whitespace-nowrap`}
        style={line}
        disabled={!pageId}
        title={pageId ? undefined : strings.t(M.noPage)}
        onClick={() => void add()}
        data-add-bookmark
      >
        {strings.t(M.thisView)}
      </button>
    </div>
  );
}

/** The chosen bookmark: go to its page, rename, re-aim a missing one,
 *  delete. */
function BookmarkDetail({
  bookmark,
  all,
  place,
  pages,
  onDeleted,
  onOutcome,
}: {
  bookmark: BookmarkSummary;
  all: readonly BookmarkSummary[];
  place: Place;
  pages: ReturnType<typeof pageIndex>;
  onDeleted: () => void;
  onOutcome: Report;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const current = useCurrentPage();
  const [name, setName] = useState(bookmark.name);
  const under = descendants(bookmark.selfId, all);
  const report = (refusal: string | null, done: string) =>
    onOutcome(
      refusal ? { ok: false, text: refusal } : { ok: true, text: done },
    );
  const here = current.pageId ? String(current.pageId) : null;
  const hereFolio = here ? (pages.get(here)?.folio ?? "") : "";
  const rename = async () => {
    const refusal = await apply(client, [
      {
        op: "renameBookmark",
        args: { bookmarkId: bookmark.selfId, name: name.trim() },
      } as Mutation,
    ]);
    report(refusal, strings.t(M.renamed));
  };
  const remove = async () => {
    const refusal = await apply(client, [
      {
        op: "deleteBookmark",
        args: { bookmarkId: bookmark.selfId },
      } as Mutation,
    ]);
    report(refusal, strings.t(M.deleted));
    if (!refusal) onDeleted();
  };
  // Delete and re-create in its place, one undo step.
  const retarget = async () => {
    if (!here) return;
    const siblings = all.filter((b) => b.parent === bookmark.parent);
    const index = siblings.findIndex((b) => b.selfId === bookmark.selfId);
    const refusal = await apply(client, [
      {
        op: "deleteBookmark",
        args: { bookmarkId: bookmark.selfId },
      } as Mutation,
      {
        op: "createBookmark",
        args: {
          name: bookmark.name,
          page: here,
          ...(bookmark.parent ? { parent: bookmark.parent } : {}),
          index,
        },
      } as Mutation,
    ]);
    report(refusal, strings.t(M.retargeted, { folio: hereFolio }));
    if (!refusal) onDeleted();
  };
  return (
    <div
      className={section}
      style={line}
      data-bookmark-detail={bookmark.selfId}
    >
      <div className="flex gap-2">
        <input
          className={field}
          style={line}
          aria-label={strings.t(M.name)}
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-bookmark-rename-field
        />
        <button
          type="button"
          className={button}
          style={line}
          disabled={name.trim() === "" || name.trim() === bookmark.name}
          onClick={() => void rename()}
          data-rename-bookmark
        >
          {strings.t(M.rename)}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {place.state === "page" && (
          <button
            type="button"
            className={button}
            style={line}
            onClick={() =>
              void pageDoorsOf(scope).pages.goToPage(place.pageId, "page")
            }
            data-go-to-bookmark
          >
            {strings.t(M.goTo, { folio: place.folio })}
          </button>
        )}
        {place.state === "missing" && under === 0 && here && (
          <button
            type="button"
            className={button}
            style={line}
            onClick={() => void retarget()}
            data-retarget-bookmark
          >
            {strings.t(M.retarget, { folio: hereFolio })}
          </button>
        )}
        <button
          type="button"
          className={button}
          style={line}
          onClick={() => void remove()}
          data-delete-bookmark
        >
          {under > 0
            ? strings.t(M.deleteWithChildren, { count: under })
            : strings.t(M.delete)}
        </button>
      </div>
      {place.state === "missing" && under > 0 && (
        <Reason attr="data-retarget-gated">{strings.t(M.retargetGated)}</Reason>
      )}
    </div>
  );
}

/** How many bookmarks sit under `id`, at any depth. */
function descendants(id: string, all: readonly BookmarkSummary[]): number {
  const children = all.filter((b) => b.parent === id);
  return children.reduce((n, c) => n + 1 + descendants(c.selfId, all), 0);
}

/** Each bookmark's depth in the outline (bookmarks come parent first). */
function depths(all: readonly BookmarkSummary[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of all)
    out.set(b.selfId, b.parent ? (out.get(b.parent) ?? 0) + 1 : 0);
  return out;
}

/** What the PDF export does with the bookmarks, and the way to change it. */
function PdfLine({ anyMissing }: { anyMissing: boolean }) {
  const strings = useStrings();
  const registries = useRegistries();
  const outline = usePdfOutline();
  return (
    <div className={section} style={line} data-bookmarks-pdf={outline}>
      <div className="text-xs">
        {strings.t(
          outline === "bookmarks"
            ? M.pdfIncluded
            : outline === "headings"
              ? M.pdfHeadings
              : M.pdfOff,
        )}
      </div>
      {anyMissing && outline === "bookmarks" && (
        <Reason attr="data-missing-left-out">
          {strings.t(M.missingLeftOut)}
        </Reason>
      )}
      <button
        type="button"
        className={`${button} self-start`}
        style={line}
        onClick={() => void registries.commands.invoke(PAGED_FILE_EXPORT_PDF)}
        data-pdf-options
      >
        {strings.t(M.pdfOptions)}
      </button>
    </div>
  );
}

export function BookmarksPanel() {
  const strings = useStrings();
  const read = useCollectionRead<BookmarkSummary>("bookmarks");
  const pagesRead = useCollectionRead<PageSummary>("pages");
  const pages = pageIndex(pagesRead.items);
  const [chosen, setChosen] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  return (
    <div className="flex flex-col">
      <FamilyTabs
        family={REFERENCES_FAMILY}
        current={REFERENCE_PANELS.bookmarks}
      />
      <ReadStates
        read={read}
        panel="data-bookmarks-panel"
        loading={strings.t(M.loading)}
        failed={strings.t(M.failed)}
      >
        {(items) => {
          const depth = depths(items);
          // Until the pages are read, no page reads as gone.
          const places = new Map(
            items.map((b) => [
              b.selfId,
              pagesRead.items === null
                ? ({ state: "text" } as Place)
                : placeOf(b, pages),
            ]),
          );
          const bookmark = items.find((b) => b.selfId === chosen) ?? null;
          const anyMissing = [...places.values()].some(
            (p) => p.state === "missing",
          );
          return (
            <div data-bookmarks-panel="ready">
              <BookmarkThisView pages={pages} onOutcome={setOutcome} />
              {items.length === 0 ? (
                <div
                  className="p-3 text-xs text-muted-foreground"
                  data-empty-bookmarks
                >
                  {strings.t(M.empty)}
                </div>
              ) : (
                <div data-bookmark-list>
                  <ListRows
                    label={strings.t(PANEL_TITLES.bookmarks)}
                    rows={items.map((b) => {
                      const place = places.get(b.selfId)!;
                      return {
                        key: b.selfId,
                        icon: "panel-bookmarks",
                        primary: b.name,
                        indent: depth.get(b.selfId) ?? 0,
                        secondary:
                          place.state === "page"
                            ? `→ ${strings.t(M.page, { name: place.folio })}`
                            : place.state === "text"
                              ? `→ ${strings.t(M.aTextAnchor)}`
                              : strings.t(
                                  place.why === "page"
                                    ? M.missingPage
                                    : M.noDestination,
                                ),
                        badge:
                          place.state === "missing"
                            ? { label: strings.t(M.missing), tone: "warn" }
                            : undefined,
                        selected: b.selfId === chosen,
                        onClick: () =>
                          setChosen(b.selfId === chosen ? null : b.selfId),
                      };
                    })}
                  />
                </div>
              )}
              {bookmark && (
                <BookmarkDetail
                  key={`${bookmark.selfId}:${bookmark.name}`}
                  bookmark={bookmark}
                  all={items}
                  place={places.get(bookmark.selfId)!}
                  pages={pages}
                  onDeleted={() => setChosen(null)}
                  onOutcome={setOutcome}
                />
              )}
              <Outcome text={outcome?.text ?? null} ok={outcome?.ok ?? true} />
              <PdfLine anyMissing={anyMissing} />
            </div>
          );
        }}
      </ReadStates>
    </div>
  );
}
