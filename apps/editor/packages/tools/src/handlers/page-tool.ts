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

// Editor-ops — the Page tool's gesture handler.
//
// Engine semantics (protocol v24): `insertPage` creates a NEW
// single-page spread after the reference page; deleting a page
// inside a multi-page spread, or the only page, is rejected
// engine-side. The shell refreshes its page grid from the
// `pageStructureChanged` + `pageSizesPt` fields on the
// `mutationApplied` reply — no document reload.
//
// Interaction grammar:
//   - take the tool up    → it identifies a page: the selection's, else
//                           the one in view (Direct Layout 10.01)
//   - hover a page        → that physical page is highlighted with its
//                           folio and size, before anything changes
//   - Alt over a page     → the insertion edge after it is previewed
//   - click a page        → arm it as the tool's target (the bar's size,
//                           master and Insert after act on it)
//   - Alt+click a page    → insert a new page after it
//   - drag on a page      → resize it (the drag end is the new
//                           bottom-right corner, page-local pt;
//                           live rect preview)
//   - Delete / Backspace  → delete the armed page
//
// Direct Layout 09.04: the bar reads the target from `pageToolOf` and the
// tool writes the folio ("7 of 96") into its readout; while a number for
// the target is being typed in the bar, the target stays highlighted.

import { onDocumentChange, type ElementId } from "@paged-media/client";
import {
  documentUnitStore,
  type CanvasPointerEvent,
  type GestureHandler,
  type PagedEditor,
  type ToolOptionField,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { formatLengthPair, type LengthUnit } from "@paged-media/ui";

import { ARTBOARD_GAP_PT, artboardsOf } from "../artboards/model";
import { PAGE_TOOL } from "../pages/messages";
import {
  insertPageAfterMutation,
  pageFolio,
  pageToolOf,
  resizePageMutation,
  type PageToolSummary,
} from "../pages/page-tool-state";
import {
  beginPageDrag,
  endLocalFor,
  CLICK_DRAG_THRESHOLD_PX,
  pxToPt,
  type PageDrag,
} from "./shared";

export const PAGE_TOOL_ID = "paged.tool.page";

/** Direct Layout 09.04 — the bar's readout: the page the tool acts on, as
 *  "7 of 96". The tool writes it; nobody sets it. */
export const PAGE_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "page",
    get label() {
      return t(PAGE_TOOL.page);
    },
    options: [],
    readout: true,
  },
];

/** Pages can't shrink past this (InDesign's own floor is 1pt; ours
 *  keeps the resize handle grabbable). */
const MIN_PAGE_PT = 72;

type Reply = { kind: string; payload?: unknown };

export function createPageHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  let drag: PageDrag | null = null;
  /** Last page the user clicked — the Delete target. */
  let armedPageId: string | null = null;
  /** The pages as last read (folio, size, bounds). */
  let pages: PageToolSummary[] = [];
  /** The page under the pointer, and whether Alt previews an insertion
   *  after it. */
  let hover: { pageId: string; insert: boolean } | null = null;
  /** A highlight is on the canvas (a read redraws it). */
  let showing = false;
  let unsubscribe: Array<() => void> = [];

  const store = () => (paged ? pageToolOf(paged.client) : null);
  const unitOf = (p: PagedEditor): LengthUnit =>
    p.scope ? documentUnitStore(p.scope).get() : "pt";
  const indexOf = (id: string | null) =>
    id ? pages.findIndex((p) => p.selfId === id) : -1;

  const clear = () => {
    paged?.overlaySignals.setToolPreview(null);
    showing = false;
  };

  const cancel = () => {
    clear();
    drag = null;
  };

  /** The bar's readout: the target as "7 of 96". */
  const publish = () => {
    if (!paged) return;
    const at = indexOf(store()?.get().target ?? null);
    if (at < 0) {
      paged.toolSettings.reset(PAGE_TOOL_ID);
      return;
    }
    paged.toolSettings.set(
      PAGE_TOOL_ID,
      "page",
      t(PAGE_TOOL.pageOf, {
        page: pageFolio(pages[at]!, at),
        count: pages.length,
      }),
    );
  };

  /** The physical page the tool would act on, highlighted with its folio
   *  and size; with Alt, the edge a new page would be inserted at. The
   *  page is the hovered one, else the target; while the bar edits the
   *  target, the target. */
  const draw = () => {
    if (!paged || drag) return;
    const state = store()?.get();
    const id = state?.editing
      ? state.target
      : (hover?.pageId ?? state?.target ?? null);
    const at = indexOf(id);
    if (at < 0 || !id) {
      clear();
      return;
    }
    const page = pages[at]!;
    const w = Number(page.sizePt[0]);
    const h = Number(page.sizePt[1]);
    const folio = pageFolio(page, at);
    const label = (y: number, text: string) => ({
      kind: "text",
      pageId: id,
      x: 0,
      y,
      text,
      background: true,
    });
    const shapes: Array<Record<string, unknown>> = [
      { pageId: id, rect: [0, 0, h, w] },
      label(
        -pxToPt(paged, 6),
        t(PAGE_TOOL.pageLabel, {
          page: folio,
          size: formatLengthPair(w, h, unitOf(paged)),
        }),
      ),
    ];
    if (hover?.insert && hover.pageId === id && !state?.editing) {
      // The new page comes next in the page order: in the canvas's stack,
      // in the gap under this one.
      const y = h + ARTBOARD_GAP_PT / 2;
      shapes.push({
        pageId: id,
        points: [
          [0, y],
          [w, y],
        ],
      });
      shapes.push(
        label(y + pxToPt(paged, 16), t(PAGE_TOOL.insertAfter, { page: folio })),
      );
    }
    paged.overlaySignals.setToolPreviews(shapes as never);
    showing = true;
  };

  const read = (): Promise<void> => {
    if (!paged) return Promise.resolve();
    return paged.client
      .collection<PageToolSummary>("pages")
      .then((list) => {
        pages = [...list];
        // A target that is gone (a deleted page) is forgotten.
        const s = store();
        if (s && indexOf(s.get().target) < 0 && s.get().target !== null)
          s.set({ target: null, editing: false });
        publish();
        if (showing) draw();
      })
      .catch(() => undefined);
  };

  /** The page the tool identifies when it is taken up: the selection's,
   *  else the one at the view's centre (the nearest), else the first. */
  const identify = async (p: PagedEditor): Promise<string | null> => {
    const ids = (p.selection?.elementSelection ?? []) as ElementId[];
    if (ids.length > 0) {
      const key = JSON.stringify(ids[0]);
      const known = (p.selection?.elementGeometry ?? []).find(
        (g) => JSON.stringify(g.id) === key && g.pageId,
      );
      if (known?.pageId) return known.pageId;
      const asked = await p.client
        .elementGeometry([ids[0]!])
        .catch(() => [] as Array<{ pageId?: string | null }>);
      const pageId = asked[0]?.pageId;
      if (pageId) return pageId;
    }
    const boards = artboardsOf(pages, String);
    const cam = p.camera?.camera;
    const vp = p.camera?.viewportSize;
    if (!cam || !vp || vp[0] <= 0 || vp[1] <= 0 || cam.scale <= 0)
      return boards[0]?.pageId ?? null;
    const cx = (vp[0] / 2 - cam.tx) / cam.scale;
    const cy = (vp[1] / 2 - cam.ty) / cam.scale;
    let best: string | null = null;
    let bestD = Infinity;
    for (const b of boards) {
      const dx = Math.max(b.x - cx, 0, cx - (b.x + b.w));
      const dy = Math.max(b.y - cy, 0, cy - (b.y + b.h));
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = b.pageId;
      }
    }
    return best;
  };

  const mutate = (mutation: unknown, label: string) => {
    if (!paged) return;
    void paged.client
      .mutate(mutation as never)
      .then((answer) => {
        const reply = answer as Reply;
        if (reply.kind === "mutationFailed") {
          // eslint-disable-next-line no-console
          console.warn(
            `${label} rejected by engine:`,
            JSON.stringify(reply.payload ?? null),
          );
        }
        return read();
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.warn(`${label} failed:`, err);
      });
  };

  const summaryOf = (pageId: string): PageToolSummary =>
    pages.find((p) => p.selfId === pageId) ?? { selfId: pageId, sizePt: [] };

  return {
    onActivate(p) {
      paged = p;
      for (const off of unsubscribe) off();
      const s = pageToolOf(p.client);
      unsubscribe = [
        // A new target or the bar's editing: the readout follows, and the
        // highlight where one shows (a commit clears it until the pointer
        // moves again).
        s.subscribe(() => {
          publish();
          if (showing || s.get().editing) draw();
        }),
      ];
      const client = p.client as { subscribe?: unknown };
      if (typeof client.subscribe === "function")
        unsubscribe.push(onDocumentChange(p.client, () => void read()));
      void read().then(async () => {
        if (paged !== p) return;
        const target = await identify(p);
        if (paged !== p) return;
        s.set({ target, editing: false });
        publish();
        draw();
      });
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      cancel();
      hover = null;
      for (const off of unsubscribe) off();
      unsubscribe = [];
      if (paged) {
        pageToolOf(paged.client).set({ editing: false });
        paged.toolSettings.reset(PAGE_TOOL_ID);
      }
      paged = null;
    },
    onPointerDown(e: CanvasPointerEvent) {
      drag = beginPageDrag(e);
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!paged) return;
      if (!drag) {
        // Before anything changes: the page under the pointer, and with
        // Alt the insertion after it.
        const next = e.pageId
          ? { pageId: e.pageId, insert: e.modifiers.alt }
          : null;
        if (next?.pageId === hover?.pageId && next?.insert === hover?.insert)
          return;
        hover = next;
        draw();
        return;
      }
      if (e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      const end = endLocalFor(drag, e);
      const w = Math.max(MIN_PAGE_PT, end[0]);
      const h = Math.max(MIN_PAGE_PT, end[1]);
      paged.overlaySignals.setToolPreviews([
        { pageId: drag.pageId, rect: [0, 0, h, w] },
        {
          kind: "text",
          pageId: drag.pageId,
          x: 0,
          y: -pxToPt(paged, 6),
          text: formatLengthPair(w, h, unitOf(paged)),
          background: true,
        },
      ] as never);
      showing = true;
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!paged || !drag) {
        cancel();
        return;
      }
      const { pageId } = drag;
      const end = endLocalFor(drag, e);
      const wasDrag = e.maxDelta > CLICK_DRAG_THRESHOLD_PX;
      cancel();
      armedPageId = pageId;
      pageToolOf(paged.client).set({ target: pageId });
      if (wasDrag) {
        mutate(
          resizePageMutation(
            summaryOf(pageId),
            Math.max(MIN_PAGE_PT, end[0]),
            Math.max(MIN_PAGE_PT, end[1]),
          ),
          "resizePage",
        );
        return;
      }
      if (e.modifiers.alt) {
        hover = null;
        mutate(insertPageAfterMutation(pageId), "insertPage");
      }
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (drag) cancel();
        else if (hover?.insert) {
          hover = { ...hover, insert: false };
          draw();
        }
        return;
      }
      if (e.key === "Alt" && hover && !hover.insert && !drag) {
        hover = { ...hover, insert: true };
        draw();
        return;
      }
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        paged &&
        armedPageId
      ) {
        const pageId = armedPageId;
        armedPageId = null;
        mutate({ op: "deletePage", args: { pageId } }, "deletePage");
      }
    },
    modifierHints: [{ keys: ["alt"], label: t(PAGE_TOOL.altInsert) }],
  };
}
