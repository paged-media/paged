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

// W2.8 — the headless guide-drag controller (GD-01…03).
//
// Mounted once inside the cockpit canvas column. Renders nothing; it
// is the bridge between the ruler hit zones / overlay (which only
// START a drag, into the GuideDrag context) and the engine. While a
// drag is live it owns:
//
//   - window pointermove → convert client px to document pt through
//     the live camera + viewport rect, resolve which page the pointer
//     is over, and publish the preview (the overlay draws it);
//   - window pointerup → settle: ONE insertGuide (create dropped over
//     a page) / moveGuide (existing guide dropped over a page) /
//     deleteGuide (existing guide dropped back over a ruler), or
//     nothing (a create dropped back over the ruler — GD-01 cancel);
//   - Escape → cancel: restore the original position, no mutation
//     (GD-03). We never mutate until release, so a cancel is just
//     dropping the live preview.
//
// It also seeds + maintains the guide mirror. W3.A2: the mirror is now
// engine-truth — `collection("spreads")` carries each spread's live
// `<Guide>` set (`SpreadSummary.guides`: id + orientation + position +
// pageIndex), refreshed on every request, so the controller RE-QUERIES
// the collection on load AND on every Operation push (mutationApplied /
// undoApplied / redoApplied) to rebuild the mirror. This replaces the
// old optimistic-only mirror that `DocumentHandle.rulerGuides`
// (load-time snapshot, no ids) forced: undo/redo now re-sync the
// overlay from the post-mutation model, and a created guide's real
// positional id comes back from the collection. The controller still
// applies an OPTIMISTIC update right after its own mutation for
// instant feedback; the collection re-query confirms / corrects it.
// Single undo per placement/move/delete — one mutation each, on the
// same Operation channel as every other edit. The re-query is skipped
// while a drag is live so it never clobbers an in-flight preview.

import { useEffect, useEffectEvent, useRef } from "react";

import type {
  GuideSummary,
  Mutation,
  PageId,
  SpreadSummary,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";

import {
  useBindingProviderHost,
  useContextWorkspace,
  type ShellGuideEdit,
} from "../../catalog/binding-providers";
import { useCamera } from "../../state/camera-context";
import { pageToBase, snapToGuideStep } from "../../state/context-workspace";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useDocument } from "../../state/document-context";
import {
  useGuideDrag,
  type GuideDragState,
  type OptimisticGuide,
} from "../../state/guide-drag-context";
import { clientToDoc } from "./client-to-doc";
import {
  boxAround,
  layoutPageRects,
  spreadOnCanvas,
  type ShellPageRect,
} from "./page-layout";
import { snapToRuler, useRulerFrame } from "./ruler-frame";
import { useEditorRoot } from "../../state/editor-root";
import { useEscapeHandler } from "../../interaction/escape-arbiter";
import { useInteractionCoordinator } from "../../interaction/coordinator";
import { defineMessages, t } from "@paged-media/strings";

/** What the undo steps of a guide's drag are called. */
const GUIDE_STEPS = defineMessages("shell.guideSteps", { move: "Move guide" });

/** Screen px a press on a placed guide must travel before it moves it — the
 *  canvas's own click/drag threshold. */
const DRAG_THRESHOLD_PX = 4;

/** Whether two positions are the same place (the engine keeps f32s). */
const samePlace = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;

/** Re-derive the positional `Guide/<spread>/<index>` id for every
 *  guide from its per-spread order, matching how the engine addresses
 *  guides (insertGuide appends; deleteGuide re-indexes the rest). */
function reindex(guides: OptimisticGuide[]): OptimisticGuide[] {
  const perSpread = new Map<string, number>();
  return guides.map((g) => {
    const idx = perSpread.get(g.spreadId) ?? 0;
    perSpread.set(g.spreadId, idx + 1);
    return { ...g, id: `Guide/${g.spreadId}/${idx}` };
  });
}

interface PageHit {
  pageId: PageId;
  rect: ShellPageRect;
}

function pageForDoc(
  rects: ReadonlyArray<ShellPageRect>,
  ids: ReadonlyArray<PageId>,
  x: number,
  y: number,
): PageHit | null {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      return { pageId: ids[i], rect: r };
    }
  }
  return null;
}

/** A spread and its pages, in the order a guide's `pageIndex` counts. */
interface SpreadPages {
  id: string;
  pageIds: readonly PageId[];
}

/** The guides mirror rebuilt from each spread's live `guides` set
 *  (`pageIndex` counts the spread's own pages), and the pages of every
 *  spread. Null when the read fails. Outside the component: the React
 *  Compiler does not compile a conditional inside a `try` (ADR 229). */
async function guidesFromSpreads(
  client: ReturnType<typeof useCanvasClient>,
  handle: { pageIds: string[] } | null,
): Promise<{ spreads: SpreadPages[]; mirror: OptimisticGuide[] } | null> {
  try {
    const summaries = await client.collection<SpreadSummary>("spreads");
    const pages = handle?.pageIds ?? [];
    const spreads: SpreadPages[] = [];
    const mirror: OptimisticGuide[] = [];
    let pageOffset = 0;
    for (const sp of summaries) {
      const pageIds = (
        sp.pageIds?.length
          ? sp.pageIds
          : pages.slice(pageOffset, pageOffset + sp.pageCount)
      ) as PageId[];
      spreads.push({ id: sp.selfId, pageIds });
      for (const g of (sp.guides ?? []) as GuideSummary[]) {
        const pageId =
          pageIds[Math.min(g.pageIndex ?? 0, pageIds.length - 1)] ?? pages[0];
        if (!pageId) continue;
        mirror.push({
          id: g.id,
          spreadId: sp.selfId,
          orientation: g.orientation,
          pageId,
          position: g.position,
          locked: g.locked,
          spread: g.spread,
        });
      }
      pageOffset += sp.pageCount;
    }
    return { spreads, mirror };
  } catch {
    return null;
  }
}

/** Is the client point over a ruler strip? Used to cancel a create
 *  / delete a moved guide. */
function overRulerAt(clientX: number, clientY: number): boolean {
  const el = document.elementFromPoint(clientX, clientY);
  return Boolean(el && el.closest("[data-h-ruler], [data-v-ruler]"));
}

export function GuideDragController() {
  const root = useEditorRoot();
  const client = useCanvasClient();
  const { camera, viewportSize } = useCamera();
  const { handle } = useDocument();
  const { drag, updateDrag, clearDrag, setGuides } = useGuideDrag();
  // Extensions ADR 340 — a guide of the active context's WORKSPACE goes to
  // its provider instead of the spread (one undo step in the context).
  const bindings = useBindingProviderHost();
  const contextWorkspace = useContextWorkspace();

  // The once-per-drag window listeners and the engine subscription read
  // the latest render's values through effect events, without
  // re-subscribing every preview tick.
  const currentDrag = useEffectEvent(() => drag);

  // The document's spreads with their pages. A guide is its spread's and
  // names its page by its index there: one dropped on a right-hand page
  // is the second page's of that spread.
  const spreadsRef = useRef<SpreadPages[]>([]);

  /** Where a guide on page `pageId` belongs. */
  const placeOfPage = (
    pageId: PageId,
  ): { spreadId: string; pageIndex: number } | null => {
    for (const s of spreadsRef.current) {
      const pageIndex = s.pageIds.indexOf(pageId);
      if (pageIndex >= 0) return { spreadId: s.id, pageIndex };
    }
    return null;
  };

  // ── engine-truth re-sync from `collection("spreads")` (W3.A2) ─────
  // Rebuild the mirror from each spread's live `guides` set. The
  // GuideSummary already carries the engine's positional id, so we use
  // it directly (no reindex needed). Skipped while a drag is live so a
  // mid-drag Operation push never clobbers the preview.
  const resyncFromSpreads = useEffectEvent(async () => {
    if (drag) return;
    const read = await guidesFromSpreads(client, handle);
    if (!read) return; // worker reload / disconnect — keep the current mirror
    spreadsRef.current = read.spreads;
    setGuides(read.mirror);
  });

  // Seed on load + re-sync on every Operation push (mutationApplied /
  // undoApplied / redoApplied). Load is detected by a pageIds signature
  // change; the subscription catches our own guide mutations AND
  // undo/redo so the overlay follows engine truth.
  const seededSigRef = useRef<string>("");
  useEffect(() => {
    if (!handle) return;
    const sig = handle.pageIds.join("|");
    if (sig !== seededSigRef.current) {
      seededSigRef.current = sig;
      void resyncFromSpreads();
    }
  }, [handle]);

  useEffect(() => {
    const off = onDocumentChange(client, () => void resyncFromSpreads());
    return off;
  }, [client]);

  const docAt = useEffectEvent((clientX: number, clientY: number) =>
    clientToDoc(root, camera, clientX, clientY),
  );

  // What the rulers count from and in: a guide lands on what they name.
  const rulers = useRulerFrame();

  /** Resolve a client pointer position to the preview fields for a
   *  drag of the given orientation: which page + page-local coordinate
   *  on the perpendicular axis, and whether the pointer is over a
   *  ruler. The line the preview shows is the place the ruler names
   *  nearest to the pointer, which is where a release puts the guide.
   *  Pure read — both the live preview (onMove) and the commit (onUp)
   *  call it, so the release uses the freshest position rather than a
   *  possibly-stale React state snapshot. */
  const resolvePreview = useEffectEvent(
    (
      orientation: "horizontal" | "vertical",
      clientX: number,
      clientY: number,
    ): Pick<
      GuideDragState,
      "overRuler" | "previewDocCoord" | "previewPageId" | "previewPosition"
    > => {
      const overRuler = overRulerAt(clientX, clientY);
      const horizontal = orientation === "horizontal";
      const rects = layoutPageRects(
        handle?.pageSizesPt ?? [],
        handle?.pageOriginsPt,
      );
      const pageIds = handle?.pageIds ?? [];
      const moving = currentDrag();
      const homeAt = moving?.guide ? pageIds.indexOf(moving.guide.pageId) : -1;
      const doc = docAt(clientX, clientY);
      if (!doc) {
        return {
          overRuler,
          previewDocCoord: null,
          previewPageId: null,
          previewPosition: null,
        };
      }
      // The guide keeps its distance to the pointer that took it, so it does
      // not jump to the pointer when the drag begins.
      const grabbed = moving?.press && docAt(...moving.press.client);
      const placed = rects[homeAt];
      if (grabbed && placed && moving.guide) {
        const on = horizontal ? 1 : 0;
        const at = (horizontal ? placed.y : placed.x) + moving.guide.position;
        doc[on] += at - grabbed[on];
      }
      const under = pageForDoc(rects, pageIds, doc[0], doc[1]);
      let at = snapToRuler(
        rulers,
        camera,
        viewportSize,
        horizontal ? "y" : "x",
        horizontal ? doc[1] : doc[0],
      );
      // That place may lie across the spine, on the facing page; past the
      // page's edge with no page there, the guide stays on the edge.
      const hit = under
        ? ((horizontal
            ? pageForDoc(rects, pageIds, doc[0], at)
            : pageForDoc(rects, pageIds, at, doc[1])) ?? under)
        : null;
      // A guide of the spread moves along its spread, within it, and stays
      // measured from its page (engine ADR 1011, amendment 3).
      const home =
        moving?.kind === "move" && moving.guide?.spread
          ? rects[homeAt]
          : undefined;
      if (home && moving?.guide && under) {
        const box = boxAround(
          spreadOnCanvas(rects, homeAt).map((i) => rects[i]!),
        )!;
        const [lo, hi] = horizontal
          ? [box.y, box.y + box.h]
          : [box.x, box.x + box.w];
        const on = Math.min(Math.max(at, lo), hi);
        return {
          overRuler,
          previewDocCoord: on,
          previewPageId: moving.guide.pageId,
          previewPosition: on - (horizontal ? home.y : home.x),
        };
      }
      const from = hit ? (horizontal ? hit.rect.y : hit.rect.x) : 0;
      if (hit) {
        const size = horizontal ? hit.rect.h : hit.rect.w;
        at = Math.min(Math.max(at, from), from + size);
      }
      return {
        overRuler,
        previewDocCoord: at,
        previewPageId: hit?.pageId ?? null,
        previewPosition: hit ? at - from : null,
      };
    },
  );

  /** Fire one guide mutation; resolve true on `mutationApplied`. */
  const dispatch = (mutation: Mutation): Promise<boolean> =>
    client.mutate(mutation).then(
      (reply) => reply.kind === "mutationApplied",
      () => false,
    );

  /** Commit the drag's terminal mutation (or none) + mirror it into
   *  the optimistic store. Exactly one of insertGuide / moveGuide /
   *  deleteGuide, or zero (cancel). */
  const settleWorkspace = useEffectEvent(
    async (d: GuideDragState, onRuler: boolean) => {
      const ws = contextWorkspace?.workspace;
      if (!ws || !bindings?.editGuide) return;
      const axis = d.orientation === "vertical" ? "x" : "y";
      const base = (pagePos: number) =>
        snapToGuideStep(ws, pageToBase(ws, axis, pagePos));
      let edit: ShellGuideEdit | null = null;
      if (d.kind === "create") {
        // Dropped back on the ruler, or off the workspace's page: cancel.
        if (onRuler || d.previewPageId !== ws.pageId) return;
        if (d.previewPosition == null) return;
        edit = {
          kind: "create",
          orientation: d.orientation,
          position: base(d.previewPosition),
        };
      } else if (d.guide) {
        if (onRuler) {
          edit = { kind: "delete", id: d.guide.id };
        } else if (d.previewPosition != null && d.previewPageId === ws.pageId) {
          const position = base(d.previewPosition);
          if (position === base(d.guide.position)) return;
          edit = { kind: "move", id: d.guide.id, position };
        }
      }
      if (edit) await bindings.editGuide(edit).catch(() => null);
    },
  );

  const settle = useEffectEvent(async (d: GuideDragState, onRuler: boolean) => {
    if (d.target === "workspace") {
      await settleWorkspace(d, onRuler);
      return;
    }
    if (d.kind === "create") {
      // GD-01: dropped back over the ruler, or never over a page →
      // cancel (no insert).
      if (onRuler || d.previewPageId == null || d.previewPosition == null) {
        return;
      }
      const pageId = d.previewPageId;
      const place = placeOfPage(pageId);
      if (!place) return;
      const { spreadId } = place;
      const position = d.previewPosition;
      // With Cmd (Ctrl) held, a guide of the whole spread.
      const spread = d.spread === true;
      const ok = await dispatch({
        op: "insertGuide",
        args: {
          ...place,
          orientation: d.orientation,
          position,
          ...(spread ? { spread } : {}),
        },
      });
      if (!ok) return;
      setGuides((prev) =>
        reindex([
          ...prev,
          {
            id: "",
            spreadId,
            orientation: d.orientation,
            pageId,
            position,
            spread,
          },
        ]),
      );
      return;
    }
    // MOVE
    const target = d.guide;
    if (!target) return;
    // GD-02: dropped back over a ruler → delete.
    if (onRuler) {
      const ok = await dispatch({
        op: "deleteGuide",
        args: { guideId: target.id },
      });
      if (!ok) return;
      setGuides((prev) => reindex(prev.filter((g) => g.id !== target.id)));
      return;
    }
    // Over a page → the guide goes there. Off every page (pasteboard)
    // or unchanged → no-op (zero mutation).
    if (d.previewPosition == null || d.previewPageId == null) return;
    const position = d.previewPosition;
    const pageId = d.previewPageId;
    const place =
      pageId === target.pageId || target.spread ? null : placeOfPage(pageId);
    // Onto another page (over the spine, or down to the next spread): a
    // guide belongs to its page, so it is made there and taken away here,
    // in one step. A locked one stays, as moveGuide says.
    if (place && !target.locked) {
      const ok = await dispatch({
        op: "batch",
        args: {
          ops: [
            {
              op: "insertGuide",
              args: { ...place, orientation: target.orientation, position },
            },
            { op: "deleteGuide", args: { guideId: target.id } },
          ],
          label: t(GUIDE_STEPS.move),
        },
      });
      if (!ok) return;
      setGuides((prev) =>
        reindex([
          ...prev.filter((g) => g.id !== target.id),
          { ...target, spreadId: place.spreadId, pageId, position },
        ]),
      );
      return;
    }
    if (samePlace(position, target.position)) return;
    const ok = await dispatch({
      op: "moveGuide",
      args: { guideId: target.id, position },
    });
    if (!ok) return;
    setGuides((prev) =>
      prev.map((g) => (g.id === target.id ? { ...g, position } : g)),
    );
  });

  // ── window listeners, mounted only while a drag is live ──────────
  const dragActive = drag != null;
  const interactions = useInteractionCoordinator();
  useEffect(() => {
    if (!dragActive) return;
    // The guide drag owns the pointer as a session of the interaction
    // coordinator (editor ADR 1210, IC4; `UXI-GDE-001`): a blur, a hidden
    // page, a document or tool switch and unmount end it with nothing
    // written, as Escape does (GD-03).
    let released = false;
    const session = interactions.begin({
      owner: "ruler-guide",
      kind: "guide",
      mutating: true,
      onAbort: () => clearDrag(),
    });

    /** The drag `e` belongs to: another pointer's events are not its, and
     *  a press on a placed guide is none before it has travelled. */
    const dragOf = (e: PointerEvent): GuideDragState | null => {
      const d = currentDrag();
      const press = d?.press;
      if (!d || !press || d.started) return d;
      const [x, y] = press.client;
      const travel = Math.hypot(e.clientX - x, e.clientY - y);
      return travel > DRAG_THRESHOLD_PX ? d : null;
    };
    const mine = (e: PointerEvent) => {
      const id = currentDrag()?.press?.pointerId;
      return id === undefined || id === e.pointerId;
    };

    const onMove = (e: PointerEvent) => {
      const d = mine(e) ? dragOf(e) : null;
      if (!d) return;
      updateDrag({
        ...resolvePreview(d.orientation, e.clientX, e.clientY),
        started: true,
        spread: e.metaKey || e.ctrlKey,
      });
    };

    const onUp = (e: PointerEvent) => {
      if (!mine(e)) return;
      released = true;
      const d = dragOf(e);
      // Recompute the drop from the pointer-up position so the commit
      // never rides a stale preview (the last move may not have
      // re-rendered yet). Carry it into settle.
      const resolved = d && resolvePreview(d.orientation, e.clientX, e.clientY);
      clearDrag();
      if (!d || !resolved) return;
      const spread = e.metaKey || e.ctrlKey;
      void settle({ ...d, ...resolved, spread }, resolved.overRuler);
    };

    // The browser took the pointer (a touch it scrolls with, a pen out of
    // reach): nothing was let go, so nothing is written.
    const onCancel = (e: PointerEvent) => {
      if (mine(e)) clearDrag();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (session && !session.ended)
        interactions.end(session, released ? "commit" : "cancel");
    };
    // Listeners read the live drag / preview-resolver / settle through
    // effect events, so they bind exactly once per drag (mount/unmount on
    // dragActive).
  }, [dragActive, updateDrag, clearDrag, interactions]);

  // GD-03 — Escape cancels: nothing was mutated yet, so just drop the live
  // preview; a move's original guide is untouched. A transient mode of the
  // Escape arbiter (ADR 1207), so the same press does nothing else.
  useEscapeHandler({
    id: "paged.guides.drag",
    tier: "transient",
    isActive: () => dragActive,
    resolve: () => clearDrag(),
  });

  return null;
}
