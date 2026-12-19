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

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from "react";

import type { HitResult, PageId, SnapLine } from "@paged-media/client";
import type { HostHandleRouter } from "@paged-media/plugin-api";
import {
  documentState,
  useDocumentScope,
  useDocumentState,
  type StateStore,
} from "./document-state";
import { useEditorScope, type EditorScope } from "./editor-scope";
import { useInteractionCoordinator } from "../interaction/coordinator";
import { debugHandlesEnabled, setDebugHandle } from "./debug-handles";

/**
 * Result of a click hit-test, kept for the overlay's click-marker
 * chrome. `docPoint` is the document-space click location (page-
 * local pt shifted by the page origin); `hit` is the worker's
 * resolved hit — element + optional frame bounds. Lives in shell
 * because the overlay layer that reads it lives in shell.
 */
export interface SelectionState {
  pageId: PageId;
  docPoint: [number, number];
  hit: HitResult;
}

/**
 * Live marquee rect rendered while the user drags. Page-local pt;
 * the overlay shifts by the page origin at draw time.
 */
export interface MarqueeRectPageLocal {
  pageId: PageId;
  /** `[top, left, bottom, right]` in page-local pt (it may leave the page:
   *  a marquee from the pasteboard, or one across pages). */
  rect: [number, number, number, number];
  /** D-01 (editor ADR 1201, amending 235): drawn left to right it takes
   *  what it wholly contains, right to left what it touches. Absent: the
   *  intersecting marquee. */
  mode?: "contain" | "intersect";
}

/**
 * Editor-ops — a polyline tool preview (Line drag, Pencil stroke,
 * Gradient axis). Page-local pt vertices; the overlay shifts by the
 * page origin at draw time, same as the rect variant.
 */
export interface ToolPreviewPolyline {
  pageId: PageId;
  points: ReadonlyArray<[number, number]>;
  /** Draw the closing edge (Pen/Polygon previews). */
  close?: boolean;
}

/**
 * Editor-ops — a gridify tool preview (W2.7): the N×M cell outlines a
 * rectangle/frame drag splits into while arrow keys are held (DR-05).
 * Each `cell` is `[top,left,bottom,right]` page-local pt, already
 * gutter-inset; the overlay shifts by the page origin at draw time and
 * strokes each as a rect, same family as the single rubber-band.
 */
export interface ToolPreviewGrid {
  pageId: PageId;
  cells: ReadonlyArray<[number, number, number, number]>;
}

/**
 * B-07 — a path/cubic tool preview (in-progress pen). Carries the true
 * anchor/handle run so the overlay renders ONE real <path> of `C`
 * commands instead of a flattened polyline (exact at any zoom, no
 * per-pointermove sampling). `anchors` is the engine's `PathAnchorSpec`
 * form — page-local pt, the SAME run `insertPath` commits. Mirrors the
 * plugin-api `ToolPreviewPath` variant; the editor's union must stay a
 * superset of the contract so the handle assigns (plugin-api-compat).
 */
export interface ToolPreviewPath {
  pageId: PageId;
  anchors: ReadonlyArray<{
    anchor: [number, number];
    left: [number, number];
    right: [number, number];
  }>;
  /** Close the contour (draw the cubic from the last anchor back to 0). */
  close?: boolean;
  /** Dashed stroke instead of the default solid (preview vocabulary). */
  dashed?: boolean;
  /** Paint inside the closed contour (Direct Layout 10.09): the face a
   *  click acts on, what a gesture merges or removes, or the paint it
   *  applies. Mirrors the plugin-api `ToolPreviewFill`. */
  fill?: ToolPreviewFill;
  /** Where each further contour starts in `anchors` (a face with a hole:
   *  several closed contours, filled even-odd). Absent: one contour. */
  subpathStarts?: readonly number[];
}

/** A closed preview path's fill: `"region"` (the face a click acts on),
 *  `"merge"` (what the gesture joins), `"remove"` (what it deletes), or the
 *  paint the click applies as `#rrggbb` sRGB (`tool-preview.tsx` draws them). */
export type ToolPreviewFill = "region" | "merge" | "remove" | `#${string}`;

/**
 * The overlay TEXT primitive (plugin RFI "overlay carries shapes only")
 * — an on-canvas readout in the tool-preview family (paged.draw's
 * Measure tool HUD; future: Dimension tool, crop HUDs, Ruler markers).
 * `x`/`y` are page-local pt (the text BASELINE anchor); the overlay
 * shifts by the page origin and renders at constant SCREEN size (the
 * page-caption idiom), so `size` is screen px, not document pt.
 * PLAIN TEXT ONLY — the renderer sanitizes (control chars stripped,
 * no markup). Mirrors the plugin-api `ToolPreviewText` variant; the
 * editor's union must stay a superset of the contract so the handle
 * assigns (plugin-api-compat).
 */
export interface ToolPreviewText {
  /** Explicit discriminant (the vocabulary's first — older variants
   *  discriminate structurally). */
  kind: "text";
  pageId: PageId;
  /** Text anchor x, page-local pt. */
  x: number;
  /** Text BASELINE y, page-local pt. */
  y: number;
  /** The label. Plain text; the renderer sanitizes + truncates. */
  text: string;
  /** Font size in screen px (constant under zoom). Default 11. */
  size?: number;
  /** Horizontal anchoring relative to `x` (SVG text-anchor). Default "start". */
  anchor?: "start" | "middle" | "end";
  /** Render a small backing plate behind the label for legibility. */
  background?: boolean;
}

/**
 * Extensions ADR 339 — a HANDLE drawn at a constant screen size (the
 * Free Transform box, a bundle's handle set). Mirrors the plugin-api
 * `ToolPreviewHandle`: centre in page-local pt, `shape` square / round /
 * centre (a reference point) / rotateZone (no paint), `sizePx` the
 * visible size in screen px (default 8), `active` the dragged one.
 */
export interface ToolPreviewHandle {
  kind: "handle";
  pageId: PageId;
  x: number;
  y: number;
  shape: "square" | "round" | "centre" | "rotateZone";
  sizePx?: number;
  active?: boolean;
}

/** What a tool handler can publish as its in-progress preview. */
export type ToolPreviewShape =
  | MarqueeRectPageLocal
  | ToolPreviewPolyline
  | ToolPreviewGrid
  | ToolPreviewPath
  | ToolPreviewText
  | ToolPreviewHandle;

/**
 * K-9 — what the tool-preview SLOT holds: one shape (every built-in
 * tool) or a LIST (a plugin publishing geometry AND a label at once,
 * or a Shape Builder shading every collected face). One slot, two
 * writers — never two stacked overlay layers. Shapes render in array
 * order, first = bottom-most, and each carries its own `pageId`, so a
 * list may span pages.
 */
export type ToolPreviewSlot = ToolPreviewShape | readonly ToolPreviewShape[];

/** W-20 — one retained plugin overlay layer: its host-wide key
 *  (`<plugin id>/<layer id>`) and the shapes it holds now. */
export interface OverlayLayerEntry {
  key: string;
  shapes: readonly ToolPreviewShape[];
}

interface OverlaySignalsValue {
  /** Last click hit-result. Cleared when the user clicks empty space. */
  hitSelection: SelectionState | null;
  setHitSelection: (value: SelectionState | null) => void;
  /** Active drag marquee, or null when no drag is in progress. */
  marqueeRect: MarqueeRectPageLocal | null;
  setMarqueeRect: (value: MarqueeRectPageLocal | null) => void;
  /** Snap guides from the active gesture. Empty when not snapping. */
  snapLines: ReadonlyArray<SnapLine>;
  setSnapLines: (value: ReadonlyArray<SnapLine>) => void;
  /** Concept 1 — the active tool handler's in-progress preview (the
   *  Rectangle rubber-band, the Line/Pencil polyline, …). Writer: the
   *  gesture handler via `paged.overlaySignals`; reader: the
   *  tool-preview overlay contribution. Holds a LIST when the writer
   *  used `setToolPreviews` (K-9). */
  toolPreview: ToolPreviewSlot | null;
  setToolPreview: (value: ToolPreviewShape | null) => void;
  /** K-9 — publish MANY shapes into the SAME slot: the gap that made a
   *  plugin tool choose between showing geometry and showing a label
   *  (paged.draw's Measure swapped one for the other at pointer-up; its
   *  Shape Builder could highlight one face but not shade the collected
   *  set). Replaces whatever the slot holds; `null` or `[]` clears it. */
  setToolPreviews: (value: readonly ToolPreviewShape[] | null) => void;
  /** W-20 — the retained plugin overlay LAYERS (`host.overlay.layer`),
   *  in stack order (bottom-most first). Separate from the tool-preview
   *  slot: a tool's preview never erases a layer, and a layer never
   *  erases the preview. */
  overlayLayers: readonly OverlayLayerEntry[];
  /** Set a layer's shapes. The FIRST call for a key appends it to the
   *  stack; later calls replace its shapes in place (`[]` empties it and
   *  keeps its place). */
  setOverlayLayer: (key: string, shapes: readonly ToolPreviewShape[]) => void;
  /** Drop a layer and its place in the stack. */
  removeOverlayLayer: (key: string) => void;
  /** Extensions ADR 1103 — register (`null`: drop) a bundle's handle
   *  router, which the Selection tools ask before their own hit test.
   *  Not state: registering one re-renders nothing. */
  setHandleRouter: (key: string, router: HostHandleRouter | null) => void;
  /** The registered handle routers, in registration order. */
  handleRouters: () => readonly HostHandleRouter[];
}

const Context = createContext<OverlaySignalsValue | null>(null);

/**
 * Holds the transient overlay signals that aren't already in a
 * dedicated context (selection, document, content-selection).
 * Writers: ViewportCanvas (pointer + drag handling). Readers:
 * overlay contributions in `packages/shell/src/overlays/`.
 *
 * Keeping this in a context — instead of threading the values
 * through `OverlayHost` props — means a new overlay contribution
 * can subscribe to only the signals it actually needs and skip the
 * render churn for the rest.
 */
const NO_SNAP_LINES: ReadonlyArray<SnapLine> = [];

// What is drawn on a document's pages is that document's (editor ADR 1250):
// the last hit, a tool's preview, the bundles' layers. The marquee and the
// snap lines are one gesture's, which a switch ends.
const HIT = documentState<SelectionState | null>("hitSelection", () => null);
const PREVIEW = documentState<ToolPreviewSlot | null>(
  "toolPreview",
  () => null,
);
const LAYERS = documentState<readonly OverlayLayerEntry[]>(
  "overlayLayers",
  () => [],
);

export function OverlaySignalsProvider({ children }: PropsWithChildren) {
  const documentScope = useDocumentScope();
  const [hitSelection, setHitSelection] = useDocumentState(documentScope, HIT);
  // The OverlayRevisionAdapter (the interaction contract's §24.2, editor
  // ADR 1210, IC4): a transient overlay (the marquee, the snap lines) is
  // written under the session that held the pointer then, and is drawn only
  // while that session is open. A gesture that ended — committed,
  // cancelled, aborted by a blur or a document switch — leaves no marquee
  // and no snap line behind, whoever forgot to clear it (`UXI-GST-006`,
  // `UXI-SNP-006`). A value written with no session open (a tool's preview
  // between two clicks) is the writer's to clear.
  const interactions = useInteractionCoordinator();
  const sessions = useSyncExternalStore(
    interactions.subscribe,
    interactions.snapshot,
    interactions.snapshot,
  );
  const liveUnder = (tag: string | null) =>
    tag === null || sessions.openIds.includes(tag);
  const [marquee, setMarquee] = useState<{
    value: MarqueeRectPageLocal | null;
    tag: string | null;
  }>({ value: null, tag: null });
  const [snap, setSnap] = useState<{
    value: ReadonlyArray<SnapLine>;
    tag: string | null;
  }>({ value: [], tag: null });
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setMarqueeRect = useCallback(
    (value: MarqueeRectPageLocal | null) =>
      setMarquee({
        value,
        tag: value ? (interactions.current()?.id ?? null) : null,
      }),
    [interactions],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setSnapLines = useCallback(
    (value: ReadonlyArray<SnapLine>) =>
      setSnap({
        value,
        tag: value.length > 0 ? (interactions.current()?.id ?? null) : null,
      }),
    [interactions],
  );
  const marqueeRect = liveUnder(marquee.tag) ? marquee.value : null;
  const snapLines = liveUnder(snap.tag) ? snap.value : NO_SNAP_LINES;
  const [toolPreview, setToolPreviewSlot] = useDocumentState(
    documentScope,
    PREVIEW,
  );

  // Both writers land in the ONE slot. Single-shape callers keep the
  // exact signature they always had (every built-in tool handler is
  // untouched); the list writer normalizes an empty list to null so
  // "clear" is one state everywhere.
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setToolPreview = useCallback(
    (value: ToolPreviewShape | null) => setToolPreviewSlot(value),
    [setToolPreviewSlot],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setToolPreviews = useCallback(
    (value: readonly ToolPreviewShape[] | null) =>
      setToolPreviewSlot(value && value.length > 0 ? value : null),
    [setToolPreviewSlot],
  );

  const [overlayLayers, setOverlayLayers] = useDocumentState(
    documentScope,
    LAYERS,
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const { setOverlayLayer, removeOverlayLayer } = useMemo(
    () => layerWriters(setOverlayLayers),
    [setOverlayLayers],
  );

  // ADR 1103 — a ref, not state: the canvas reads the routers on each
  // press, and a bundle (un)registering one must not re-render the shell.
  const routersRef = useRef(new Map<string, HostHandleRouter>());
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const setHandleRouter = useCallback(
    (key: string, router: HostHandleRouter | null) => {
      if (router) routersRef.current.set(key, router);
      else routersRef.current.delete(key);
    },
    [],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const handleRouters = useCallback(() => [...routersRef.current.values()], []);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<OverlaySignalsValue>(
    () => ({
      hitSelection,
      setHitSelection,
      marqueeRect,
      setMarqueeRect,
      snapLines,
      setSnapLines,
      toolPreview,
      setToolPreview,
      setToolPreviews,
      overlayLayers,
      setOverlayLayer,
      removeOverlayLayer,
      setHandleRouter,
      handleRouters,
    }),
    [
      hitSelection,
      setHitSelection,
      marqueeRect,
      setMarqueeRect,
      snapLines,
      setSnapLines,
      toolPreview,
      setToolPreview,
      setToolPreviews,
      overlayLayers,
      setOverlayLayer,
      removeOverlayLayer,
      setHandleRouter,
      handleRouters,
    ],
  );

  // Dev hook. PagedShell builds `__canvas` ABOVE this provider, so it
  // can't reach the overlay signals; tests that drive a preview straight
  // into the overlay (B-07 path/cubic preview spec) read the writer here
  // off `__overlaySignals`, which the page entry publishes from the
  // editor's debug handles. Dev and demo builds only.
  const scope = useEditorScope();
  useEffect(() => {
    if (!debugHandlesEnabled()) return;
    setDebugHandle(scope, "overlaySignals", value);
    return () => setDebugHandle(scope, "overlaySignals", undefined);
  }, [scope, value]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** What writes a list of retained layers: one's shapes in its place, and
 *  one taken out. */
function layerWriters(
  write: StateStore<readonly OverlayLayerEntry[]>["write"],
): Pick<OverlaySignalsValue, "setOverlayLayer" | "removeOverlayLayer"> {
  return {
    setOverlayLayer: (key, shapes) =>
      write((prev) => {
        const i = prev.findIndex((l) => l.key === key);
        if (i < 0) return [...prev, { key, shapes }];
        const next = prev.slice();
        next[i] = { key, shapes };
        return next;
      }),
    removeOverlayLayer: (key) =>
      write((prev) =>
        prev.some((l) => l.key === key)
          ? prev.filter((l) => l.key !== key)
          : prev,
      ),
  };
}

/** `signals` drawn over the document of `scope` in place of the one on
 *  screen's: the tool preview and the retained layers. */
export function overlaySignalsOfDocument(
  scope: EditorScope,
  signals: OverlaySignalsValue,
): OverlaySignalsValue {
  const preview = scope.get(PREVIEW);
  const layers = scope.get(LAYERS);
  return {
    ...signals,
    toolPreview: preview.get(),
    setToolPreview: (value) => preview.write(value),
    setToolPreviews: (value) =>
      preview.write(value && value.length > 0 ? value : null),
    overlayLayers: layers.get(),
    ...layerWriters(layers.write),
  };
}

export function useOverlaySignals(): OverlaySignalsValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useOverlaySignals called outside OverlaySignalsProvider");
  }
  return ctx;
}

/**
 * Optional variant used inside overlay components — returns `null`
 * if no provider is mounted, so an overlay can render gracefully
 * when its host hasn't been wired up yet (during partial migrations).
 */
export function useOptionalOverlaySignals(): OverlaySignalsValue | null {
  return useContext(Context);
}
