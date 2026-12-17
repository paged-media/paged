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

// SDK Phase 5 / panel-gallery pass — Pages list panel.
//
// Gallery list shape over `documentCollection:pages`, with the LIVE
// toolbar: New rides `insertPage` (after the selected page or the
// document end), Duplicate rides `duplicatePage`, and both select the
// page they made (the reply's `createdPages`); Delete rides `deletePage`
// against the selected row. The master column waits on per-page master
// reads.
//
// B3 — CLICKING A ROW ALSO NAVIGATES. InDesign's Pages panel is one
// surface that both goes to a page and edits the page list; paged split
// those in half and shipped the halves separately. `paged.pages` (the
// navigator, in Design mode's left dock by default) has thumbnails and
// jumps, and cannot add or delete. This panel could add and delete, is
// in no mode's slots, and its rows only toggled a local `selected`
// flag — so the half a designer can reach cannot edit, and the half
// that edits cannot be reached and did not navigate.
//
// Selection still toggles, because Delete needs a selected row. The
// jump is additive: click a row and the canvas goes there AND the row
// becomes the delete target, which is what the two-in-one panel does.

import { useState } from "react";

import {
  ListRows,
  PanelToolbar,
  ToolbarBtn,
  useCanvasClient,
  useCamera,
  useCollection,
  useDocument,
} from "@paged-media/shell";
import type { PageSummary } from "@paged-media/client";
import { formatLengthPair, useDocumentUnit } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import { invokeCoreCommand } from "../../commands/core-command-dialog";
import { useEditorObjects } from "../../document/object-model";
import { fitCamera, layoutPages } from "../../ui/layout";
import { useAnimatedCamera } from "../../ui/useAnimatedCamera";

const M = defineMessages("app.pagesListPanel", {
  loading: "Loading pages…",
  newPage: "New page",
  deletePage: "Delete page",
  deletePageFirst: "Delete page (select one first)",
  duplicatePage: "Duplicate page",
  duplicatePageFirst: "Duplicate page (select one first)",
  moveEarlier: "Move page earlier",
  moveEarlierFirst: "Move page earlier (select one first)",
  moveLater: "Move page later",
  moveLaterFirst: "Move page later (select one first)",
  empty: "No pages.",
  page: "Page {name}",
});

export function PagesListPanel() {
  const objects = useEditorObjects();
  const strings = useStrings();
  const client = useCanvasClient();
  const items = useCollection<PageSummary>("pages");
  const [selected, setSelected] = useState<string | null>(null);
  const unit = useDocumentUnit();
  const { handle } = useDocument();
  const { camera, setCamera, viewportSize } = useCamera();
  const animateCamera = useAnimatedCamera(camera, setCamera);

  // Page rects come from the same `layoutPages` the navigator and the
  // Home/PageUp shortcuts use, so "go to page 3" means the identical
  // camera wherever it is asked for.
  const jumpTo = (pageId: string) => {
    const [vw, vh] = viewportSize;
    if (vw < 10 || vh < 10 || !handle) return;
    const idx = handle.pageIds.indexOf(pageId);
    if (idx < 0) return;
    const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
    const rect = rects[idx];
    if (rect) animateCamera(fitCamera(vw, vh, rect));
  };

  if (items === null) {
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-pages-list-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }

  const selectedPage = items.find((p) => p.selfId === selected) ?? null;

  // The page New or Duplicate made becomes the selected row, so the next
  // Delete or Duplicate acts on it, as in InDesign's Pages panel. The
  // engine's reply names it; there is no page list to diff.
  const selectCreated = (reply: Awaited<ReturnType<typeof client.mutate>>) => {
    if (reply.kind !== "mutationApplied") return;
    const created = reply.payload.createdPages?.[0];
    if (created) setSelected(created);
  };

  const onNew = () => {
    const after = selectedPage ?? items[items.length - 1] ?? null;
    void client
      .mutate({
        op: "insertPage",
        args: { afterPageId: after?.selfId ?? null, masterId: null },
      })
      .then(selectCreated)
      .catch(() => {});
  };

  // The seam here read "Duplicate page — awaiting engine support" while
  // `duplicatePage` sat in the capability matrix as MEASURED SUPPORTED.
  // A seam that outlives its gap tells the user a shipped feature is
  // missing, which is the same lie as claiming an unbuilt one works —
  // just harder to notice, because it still looks deliberate.
  const onDuplicate = selectedPage
    ? () => {
        void client
          .mutate({ op: "duplicatePage", args: { page: selectedPage.selfId } })
          .then(selectCreated)
          .catch(() => {});
      }
    : undefined;

  const onDelete = selectedPage
    ? () => {
        void client
          .mutate({ op: "deletePage", args: { pageId: selectedPage.selfId } })
          .catch(() => {});
        setSelected(null);
      }
    : undefined;

  // ADR 323 §4 — reorder through the typed core command `core.movePage`
  // (the page lands AFTER `after`; no `after` = first). One invoke = one
  // undo step.
  const at = selectedPage ? items.indexOf(selectedPage) : -1;
  const movePage = (after: PageSummary | null) => {
    if (!selectedPage) return;
    void invokeCoreCommand(objects.registry, "movePage", {
      page: `page:${selectedPage.selfId}`,
      ...(after ? { after: `page:${after.selfId}` } : {}),
    }).catch(() => {});
  };
  const onMoveUp =
    at > 0 ? () => movePage(at >= 2 ? items[at - 2]! : null) : undefined;
  const onMoveDown =
    at >= 0 && at < items.length - 1
      ? () => movePage(items[at + 1]!)
      : undefined;

  return (
    <div data-pages-list-panel="ready">
      <PanelToolbar>
        <ToolbarBtn
          icon="ui-plus"
          label={strings.t(M.newPage)}
          onClick={onNew}
        />
        <ToolbarBtn
          icon="ui-x"
          label={
            selectedPage
              ? strings.t(M.deletePage)
              : strings.t(M.deletePageFirst)
          }
          onClick={onDelete}
        />
        <ToolbarBtn
          icon="ui-component"
          label={
            selectedPage
              ? strings.t(M.duplicatePage)
              : strings.t(M.duplicatePageFirst)
          }
          onClick={onDuplicate}
        />
        <ToolbarBtn
          icon="ui-chevron-left"
          testId="move-page-earlier"
          label={
            onMoveUp ? strings.t(M.moveEarlier) : strings.t(M.moveEarlierFirst)
          }
          onClick={onMoveUp}
        />
        <ToolbarBtn
          icon="ui-chevron-right"
          testId="move-page-later"
          label={
            onMoveDown ? strings.t(M.moveLater) : strings.t(M.moveLaterFirst)
          }
          onClick={onMoveDown}
        />
      </PanelToolbar>
      {items.length === 0 ? (
        <div className="p-3 text-xs text-muted-foreground" data-empty-pages>
          {strings.t(M.empty)}
        </div>
      ) : (
        <div data-page-list>
          <ListRows
            rows={items.map((p) => ({
              key: p.selfId,
              icon: "panel-pages-list",
              primary: strings.t(M.page, { name: p.index }),
              secondary: formatLengthPair(p.sizePt[0], p.sizePt[1], unit),
              selected: p.selfId === selected,
              onClick: () => {
                setSelected((cur) => (cur === p.selfId ? null : p.selfId));
                jumpTo(p.selfId);
              },
            }))}
          />
        </div>
      )}
    </div>
  );
}
