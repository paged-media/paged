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

// W2.8 — guide creation / drag (GD-01…03).
//
// State store shared between the ruler hit zones (cockpit/canvas-frame/
// Rulers.tsx), the headless GuideDragController, and the
// guide overlay. Holds two things:
//
//   1. A mirror of the document's guides. W3.A2: the engine now
//      surfaces a live, id-keyed READ — `collection("spreads")` carries
//      each spread's `<Guide>` set (`SpreadSummary.guides`: id +
//      orientation + position + pageIndex), refreshed on every request.
//      So the controller RE-QUERIES the collection on load and after
//      every guide mutation / undo / redo to rebuild this mirror from
//      engine truth (it still applies an optimistic update right after
//      its own mutation for instant feedback). See the WIRE NOTE at the
//      bottom of this file.
//
//   2. The LIVE drag (preview line + what a release will do). A drag
//      is either a creation (dragged out of a ruler) or a move of an
//      existing optimistic guide. Both publish a preview the overlay
//      draws and resolve to exactly one mutation (or zero on cancel)
//      on release.
//
// Writers: the ruler strips (beginCreate), the overlay's per-guide
// hit lines (beginMove), and the controller (updateDrag / settle /
// cancel + the mirror sync). Readers: the overlay + the controller.

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";

import type { PageId } from "@paged-media/client";

import {
  documentState,
  useDocumentScope,
  useDocumentState,
} from "./document-state";

export type GuideOrientation = "horizontal" | "vertical";

/**
 * A guide in the optimistic mirror. `id` is the engine's positional
 * address — `Guide/<spreadId>/<index>` — the same string moveGuide /
 * deleteGuide expect. `position` is the page-local coordinate on
 * the perpendicular axis (x for vertical, y for horizontal), in pt,
 * matching the engine's `position` argument. `pageId` is the page
 * the guide is on (the overlay draws it across that page's rect).
 */
export interface OptimisticGuide {
  id: string;
  spreadId: string;
  orientation: GuideOrientation;
  pageId: PageId;
  /** Page-local coordinate on the perpendicular axis, pt. */
  position: number;
  /** The guide is locked (`setGuideLocked`): a move is refused. */
  locked?: boolean;
  /** A guide of the whole spread (engine ADR 1011, amendment 3): drawn
   *  across every page of its spread; `position` stays measured from
   *  `pageId`, and a move keeps it there. */
  spread?: boolean;
}

/** The pointer that took a guide, and where. */
export interface GuidePress {
  pointerId: number;
  client: [number, number];
}

/** The press of a pointer event on a guide or a ruler. */
export const guidePress = (e: {
  pointerId: number;
  clientX: number;
  clientY: number;
}): GuidePress => ({
  pointerId: e.pointerId,
  client: [e.clientX, e.clientY],
});

/**
 * The live drag. `kind: "create"` was dragged out of a ruler and
 * commits an insertGuide on release (unless released back over the
 * ruler — then it's discarded). `kind: "move"` grabbed a placed
 * guide and commits a moveGuide, OR a deleteGuide when released back
 * over the ruler (GD-02). Both track the current preview position in
 * document-space pt so the overlay can draw the line; `previewPageId`
 * + `previewPosition` are page-local-resolved by the controller each
 * update.
 */
export interface GuideDragState {
  kind: "create" | "move";
  /** Whose guide: the spread's (`"page"`, an engine `<Guide>`) or the
   *  active edit context's (`"workspace"`, extensions ADR 340 — a raster
   *  image's guide, sent to its provider's `editGuide`). For a workspace
   *  guide `guide.position` and the preview are still page-local pt. */
  target: "page" | "workspace";
  orientation: GuideOrientation;
  /** For a move: the guide being repositioned (so we can restore it
   *  on Escape and address it for moveGuide / deleteGuide). */
  guide: OptimisticGuide | null;
  /** The press that began it. A placed guide moves only once that press has
   *  travelled as far as any drag (editor ADR 1260), and a click on it does
   *  nothing. */
  press?: GuidePress;
  /** The press has travelled that far. */
  started?: boolean;
  /** Live preview, in DOCUMENT-space pt (the axis the guide moves on).
   *  The overlay spans the relevant page; null before the first move. */
  previewDocCoord: number | null;
  /** Page the preview currently sits over (null = over the pasteboard
   *  / outside any page). Drives which page rect the overlay spans and
   *  which page a created guide lands on. */
  previewPageId: PageId | null;
  /** Page-local coordinate of the preview on the perpendicular axis,
   *  pt — what insertGuide / moveGuide commit. null when off-page. */
  previewPosition: number | null;
  /** true while the pointer is over a ruler strip — a release here
   *  cancels a create or deletes a moved guide (GD-01 / GD-02). */
  overRuler: boolean;
  /** A creation with Cmd (Ctrl) held makes a guide of the whole spread,
   *  as InDesign's does (engine ADR 1011, amendment 3). */
  spread?: boolean;
}

interface GuideDragContextValue {
  /** The optimistic guide mirror (client-side; see file header). */
  guides: ReadonlyArray<OptimisticGuide>;
  /** Replace the whole mirror (the controller seeds it from the
   *  document handle on load, and rewrites it after each mutation). */
  setGuides: React.Dispatch<React.SetStateAction<OptimisticGuide[]>>;

  /** The live drag, or null when idle. */
  drag: GuideDragState | null;

  /** Start a creation drag out of a ruler. `orientation` is the guide
   *  that ruler produces (HRuler → horizontal, VRuler → vertical). */
  beginCreate(
    orientation: GuideOrientation,
    target?: GuideDragState["target"],
    press?: GuidePress,
  ): void;
  /** Start a move drag on a placed guide, from `press`. */
  beginMove(
    guide: OptimisticGuide,
    target?: GuideDragState["target"],
    press?: GuidePress,
  ): void;
  /** Patch the live drag's preview fields (controller, per pointer
   *  move). No-op when no drag is active. */
  updateDrag(patch: Partial<GuideDragState>): void;
  /** Clear the live drag (the controller calls this after it has
   *  dispatched any mutation, or on cancel). */
  clearDrag(): void;
}

const Context = createContext<GuideDragContextValue | null>(null);

/** Each open document's guides (editor ADR 1250). */
const GUIDES = documentState<OptimisticGuide[]>("guides", () => []);

export function GuideDragProvider({ children }: PropsWithChildren) {
  const scope = useDocumentScope();
  const [guides, setGuides] = useDocumentState(scope, GUIDES);
  const [drag, setDrag] = useState<GuideDragState | null>(null);
  // Mirror the live drag in a ref so the controller's window
  // listeners (registered once per drag) read the freshest state
  // without re-subscribing on every preview tick.
  const dragRef = useRef<GuideDragState | null>(null);
  useLayoutEffect(() => {
    dragRef.current = drag;
  });
  // A drag is of the document on screen: another one taking the screen
  // ends it, nothing written.
  useLayoutEffect(
    () => () => {
      dragRef.current = null;
      setDrag(null);
    },
    [scope],
  );

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const beginCreate = useCallback(
    (
      orientation: GuideOrientation,
      target: GuideDragState["target"] = "page",
      press?: GuidePress,
    ) => {
      const next: GuideDragState = {
        kind: "create",
        target,
        orientation,
        guide: null,
        previewDocCoord: null,
        previewPageId: null,
        previewPosition: null,
        overRuler: true,
        press,
      };
      dragRef.current = next;
      setDrag(next);
    },
    [],
  );

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const beginMove = useCallback(
    (
      guide: OptimisticGuide,
      target: GuideDragState["target"] = "page",
      press?: GuidePress,
    ) => {
      const next: GuideDragState = {
        kind: "move",
        target,
        orientation: guide.orientation,
        guide,
        previewDocCoord: null,
        previewPageId: guide.pageId,
        previewPosition: guide.position,
        overRuler: false,
        press,
      };
      dragRef.current = next;
      setDrag(next);
    },
    [],
  );

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const updateDrag = useCallback((patch: Partial<GuideDragState>) => {
    setDrag((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      dragRef.current = next;
      return next;
    });
  }, []);

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const clearDrag = useCallback(() => {
    dragRef.current = null;
    setDrag(null);
  }, []);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<GuideDragContextValue>(
    () => ({
      guides,
      setGuides,
      drag,
      beginCreate,
      beginMove,
      updateDrag,
      clearDrag,
    }),
    [guides, setGuides, drag, beginCreate, beginMove, updateDrag, clearDrag],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useGuideDrag(): GuideDragContextValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useGuideDrag called outside GuideDragProvider");
  }
  return ctx;
}

/** Optional variant — returns null if no provider is mounted, so the
 *  overlay + rulers degrade gracefully in a host that hasn't wired
 *  the guide feature (e.g. the slim viewer reusing a ruler). */
export function useOptionalGuideDrag(): GuideDragContextValue | null {
  return useContext(Context);
}

// ── WIRE NOTE (W3.A2 — gap closed) ────────────────────────────────
// The engine ops insertGuide / moveGuide / deleteGuide are supported
// (capability-matrix: protocol v28). As of W3.A2 there IS a live,
// id-keyed READ of guides: `collection("spreads")` carries each
// spread's `<Guide>` set (`SpreadSummary.guides`: id + orientation +
// position + pageIndex), refreshed on every request (vs the load-time
// `DocumentHandle.rulerGuides` snapshot, which had no ids and didn't
// pick up mutations). The GuideDragController re-queries that
// collection on load and on every `mutationApplied` / `undoApplied` /
// `redoApplied` push to rebuild this mirror from engine truth — so
// undo/redo re-sync the overlay directly, with no document reload, and
// a created guide's real positional id comes back from the collection.
