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

// Canvas-backed viewport.
//
// Owns a real `<canvas>` element; on mount calls
// `transferControlToOffscreen()` and hands the OffscreenCanvas to the
// worker via `CanvasClient.attachCanvas`. After that, the worker
// fully owns rendering — this component's only jobs are:
//
//   1. Host the `<canvas>` element + its hosting div.
//   2. Translate pointer + wheel events into camera updates
//      (`CanvasClient.setCamera`).
//   3. Track viewport size via ResizeObserver and forward to worker.
//   4. Render a small developer HUD over the canvas (`?debug=hud`).
//
// Per spec AC-V-7 the main thread does no rendering work here — the
// `<canvas>` is opaque from React's perspective after the
// `transferControlToOffscreen` call.

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import {
  CANVAS_POINTER,
  nearestPage,
  OverlayHost,
  pageToContentPoint,
  resolveCursorCss,
  useContentSelection,
  useEditContextEntry,
  useOptionalEditContextStack,
  useOverlaySignals,
  useSelection,
  setDebugHandle,
  inOpeningView,
  noteOpeningView,
  takeFirstFit,
  useCompactLayout,
  useEditorScope,
  type MarqueeRectPageLocal,
  type SelectionState,
  snapBypassHeld,
  useEscapeArbiter,
  useCursorController,
  ownerOfTool,
  textPlaceOf,
  useInteractionCoordinator,
} from "@paged-media/shell";

import { viewportToDoc } from "@paged-media/client";
import type {
  CanvasPointerEvent,
  ContentPointerEvent,
  PathEditPointer,
} from "@paged-media/shell";
import type {
  ElementId,
  GestureAnchor,
  GestureType,
  PageId,
} from "@paged-media/client";
import {
  openingView,
  fitCamera,
  layoutPages,
  zoomAt,
  type PageRect,
} from "./layout";
import { pointerModifiersOf } from "./pointer-modifiers";
import { routePress } from "./press-route";
import { sceneItemKeys } from "./gesture-intent";
import { TEST_AFFORDANCES } from "../app/build-flags";
import { debugFlag } from "../app/debug-flags";
import { FrameSurfaceHost } from "./FrameSurfaceHost";
import { TextInputSurface } from "./TextInputSurface";
import {
  applyTextGranularity,
  bumpClickRun,
  CLICK_DRAG_THRESHOLD_PX,
  cursorOfElement,
  findContainingPage,
  findSelectedElementUnderPointer,
  gestureFailureReason,
  growDelta,
  isContextClick,
  itemHandleBox,
  marqueeMode,
  NO_PAGE,
  OPPOSITE_HANDLE,
  pointOn,
  pressWhenFree,
  readHandleAttr,
  readHandlePage,
  scaleAnchor,
  unionHandleBox,
  type HandleBox,
} from "./viewport-canvas/press-helpers";
import { canvasStyle, wrapperStyle } from "./viewport-canvas/styles";
import type {
  DragState,
  GestureState,
  HandleScale,
  PointerModifiers,
  PointerRecord,
  PressState,
  Pt,
  ToolDrag,
  ToolGestureProp,
  ViewportCanvasProps,
} from "./viewport-canvas/types";
import { readoutOf } from "./viewport-canvas/pointer-readout";
import type { PointerSample } from "./viewport-canvas/pointer-sample";
import {
  useHeldEffects,
  useHeldPointer,
} from "./viewport-canvas/useHeldPointer";
import { usePasteboardTone } from "./viewport-canvas/usePasteboardTone";
import { usePressSessions } from "./viewport-canvas/usePressSessions";
import { ViewportHud } from "./viewport-canvas/ViewportHud";
import {
  useWheelOwned,
  wheelUnit,
  wheelZoom,
  ZOOM_STEP,
} from "./viewport-canvas/wheel";

// Re-export the (now shell-owned) overlay state types so existing
// imports from this module continue to work.
export type { MarqueeRectPageLocal, SelectionState };

export type {
  PointerModifiers,
  ViewportCanvasProps,
} from "./viewport-canvas/types";

/** A tool drag begun by `e`, its press taken by `dispatch`. */
function newToolDrag(
  e: React.PointerEvent<HTMLDivElement>,
  dispatch: ToolGestureProp | null,
  last: ToolDrag["last"],
): ToolDrag {
  return {
    startPointer: [e.clientX, e.clientY],
    maxDelta: 0,
    dispatch,
    last,
    lastClient: [e.clientX, e.clientY],
    pan: null,
  };
}

export function ViewportCanvas(props: ViewportCanvasProps) {
  const scope = useEditorScope();
  const pointerStore = scope.get(CANVAS_POINTER);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** Set once we've transferred to the worker — guards against re-transfer (illegal). */
  const transferredRef = useRef(false);
  // Bumped when the worker asks for a NEW canvas: after a GPU device is
  // lost and none replaces it, the old canvas keeps its WebGPU context
  // and cannot draw 2D, so a fresh element is transferred and the worker
  // draws it on the CPU.
  const [canvasGeneration, setCanvasGeneration] = useState(0);

  // Editor ADR 294 — the touch points on the canvas, by pointer id, in
  // viewport px. Two of them are a pinch: it takes over from whatever the
  // first finger began (rolled back, never committed), and the touch
  // stays the pinch's until every finger has lifted.
  const touchesRef = useRef(new Map<number, [number, number]>());
  // Whether the session CONSUMED the last release. A double-click on an
  // anchor is two of those, and must not also run the canvas's
  // double-click (enter an edit context / a group) underneath it.
  const pathEditConsumedRef = useRef(false);

  // The interaction coordinator (editor ADR 1210): every pointer
  // sequence on the canvas is a SESSION of the editor's coordinator, which
  // ends it on a window blur, a hidden page, a document or tool switch and
  // unmount.
  const interactions = useInteractionCoordinator();
  // IC9 — the canvas's cursor, in layers (editor ADR 1227):
  // the session's, a modifier's, the hover's, the tool's. The controller
  // is the one writer of the host's cursor.
  const cursors = useCursorController();
  /** The session whose cursor the session layer shows. */
  const sessionCursorRef = useRef<string | null>(null);
  // IC4 — the press that holds the pointer, and everything the canvas
  // keeps for it, in ONE record owned by ONE session. It replaces the six
  // refs the canvas kept before (the legacy drag, a tool's drag, a
  // bundle's handle drag, path edit, a content gesture, a pinch), whose
  // precedence was the order of the `if`s in four handlers: the route is
  // decided once, at pointerdown (`routePress`), and the move, the release
  // and the cancel go to it. A gesture released and still committing has
  // left the record (it keeps its own session).
  const pointerRef = useRef<PointerRecord | null>(null);
  // What undoes each open session when something outside ends it, by
  // session id: the drag it holds while it holds the pointer, the commit
  // in flight once it is released.
  const rollBacksRef = useRef(new Map<string, (reason: string) => void>());

  // Phase A / E — marquee + snap guides live on OverlaySignalsContext.
  // ViewportCanvas writes (pointer plumbing); the marquee + snap-lines
  // overlay contributions read.
  const overlaySignals = useOverlaySignals();
  const setMarqueeRect = overlaySignals.setMarqueeRect;
  const setSnapLines = overlaySignals.setSnapLines;
  const marqueeRect = overlaySignals.marqueeRect;

  // W2.11 — text-tool click granularity. The text caret/range is owned
  // by ContentSelectionContext (the round-tripping setter refreshes
  // caret + selection geometry); ViewportCanvas drives it directly for
  // double-/triple-click word/line selection so the granularity logic
  // stays out of the panel wiring (single-click → caret still flows
  // through `onHit` → the panel).
  const { setContentSelection } = useContentSelection();

  // W3.2 — the edit-context entry resolver (B-02/W-03). A double-click
  // consults this BEFORE group descent: a polygon enters the
  // vectorGraphic context, a webFrame enters its source context.
  const { tryEnterOwnedContent, enterByDoubleClick } = useEditContextEntry();
  const { activeGroup } = useSelection();

  // K-1 — the edit-context STACK (optional: the canvas mounts standalone
  // in some specs). While a context is active, a pointer over the active
  // frame is delivered to its contribution in FRAME-CONTENT coordinates
  // (the canvas inverts the frame transform; §8.5 — the plugin never
  // compensates); a pointer OUTSIDE the active frame COMMITS the context.
  const editContextStack = useOptionalEditContextStack();

  // Native `detail` on pointerup is unreliable across browsers for the
  // 3rd click, so we track the click run ourselves: same screen point
  // (within slop) within the multi-click window bumps the count.
  const clickRunRef = useRef<{
    t: number;
    x: number;
    y: number;
    count: number;
  }>({ t: 0, x: 0, y: 0, count: 0 });

  // Document-space layout — only used to compute initial fit-to-document.
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const rects = useMemo(
    () => layoutPages(props.pageSizesPt, props.pageOriginsPt),
    [props.pageSizesPt, props.pageOriginsPt],
  );

  // Mount: transfer the canvas. Cleanup: nothing — once an
  // OffscreenCanvas is transferred, the worker owns it for its
  // entire life. Re-mounting the React component is destructive
  // anyway (camera state resets), and the user flow that triggers
  // it (new document via file drop) also resets the worker model.
  // The initial fit reads the page layout and camera callback as they are
  // when the canvas attaches; later re-fits are driven by the document-id
  // effect below.
  const fitOnAttach = useEffectEvent((width: number, height: number) => {
    if (rects.length > 0 && width > 10 && height > 10) {
      props.onCameraChange(fitCamera(width, height, openingView(rects)));
    }
  });
  useEffect(() => {
    if (transferredRef.current) return;
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) return;
    const { width, height } = wrapper.getBoundingClientRect();
    const dpr = self.devicePixelRatio || 1;
    // The HTMLCanvasElement's CSS size stays driven by the
    // wrapper's flex layout; what we transfer is the *bitmap*
    // dimensions. Match them to the wrapper at attach time.
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const offscreen = canvas.transferControlToOffscreen();
    props.client.attachCanvas(offscreen, dpr, width, height);
    transferredRef.current = true;
    // Trigger initial fit-to-document (a replacement canvas keeps the view).
    if (canvasGeneration === 0) fitOnAttach(width, height);
  }, [props.client, canvasGeneration]);

  // ResizeObserver: post size updates to the worker so the
  // OffscreenCanvas bitmap matches the device-pixel viewport, and size
  // the overlay host with the wrapper (state, not a ref read in render:
  // the overlay follows a resize no other change re-renders for).
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  // The last laid-out size, kept across a hide (an <Activity> unmounts this
  // effect): the canvas shown again anchors from the size it left at.
  const anchorSizeRef = useRef<readonly [number, number]>([0, 0]);
  const compact = useCompactLayout() !== null;
  const showOpeningView = (width: number, height: number) => {
    props.onCameraChange(fitCamera(width, height, openingView(rects)));
    noteOpeningView(scope);
  };
  const onResized = useEffectEvent(
    (from: readonly [number, number], to: readonly [number, number]) => {
      // On a phone the form and the bars around the canvas take their height
      // as the document opens: the page is shown whole again until somebody
      // moves the view.
      if (compact && rects.length > 0 && inOpeningView(scope))
        showOpeningView(to[0], to[1]);
      else props.onViewportResize?.(from, to);
    },
  );
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    let lastW = 0;
    let lastH = 0;
    const ro = new ResizeObserver(() => {
      const width = wrapper.clientWidth;
      const height = wrapper.clientHeight;
      setHostSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height },
      );
      const r = wrapper.getBoundingClientRect();
      if (r.width === lastW && r.height === lastH) return;
      lastW = r.width;
      lastH = r.height;
      // UXI-CAM-003 — a resize keeps the document point at the centre (a
      // hidden canvas measures 0 and anchors nothing).
      if (r.width > 0 && r.height > 0) {
        const from = anchorSizeRef.current;
        anchorSizeRef.current = [r.width, r.height];
        if (from[0] > 0 && from[1] > 0) onResized(from, [r.width, r.height]);
      }
      const dpr = self.devicePixelRatio || 1;
      if (transferredRef.current) {
        props.client.resizeCanvas(dpr, r.width, r.height);
      }
    });
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [props.client]);

  usePasteboardTone(wrapperRef, props.client);
  useWheelOwned(wrapperRef);
  const heldPointer = useHeldPointer(wrapperRef);

  // Re-fit the camera when the DOCUMENT changes, not when its page list
  // does. Keyed on the page-id signature, every inserted or deleted page
  // re-fitted to the whole document: a fifty-record Data Merge left the
  // view at 3%. Adding or removing pages keeps the user's view.
  // Once per document: one shown again keeps the view it was left in
  // (editor ADR 1250).
  useEffect(() => {
    if (!wrapperRef.current || rects.length === 0) return;
    const { width, height } = wrapperRef.current.getBoundingClientRect();
    if (width < 10 || height < 10) return;
    if (!takeFirstFit(scope, props.docId)) return;
    props.onCameraChange(fitCamera(width, height, openingView(rects)));
    noteOpeningView(scope);
  }, [scope, rects, props]);

  /** Where a mouse or pointer event is in the document, pt. */
  const docAt = (
    e: Pick<PointerSample, "currentTarget" | "clientX" | "clientY">,
  ): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    return viewportToDoc(
      props.camera,
      e.clientX - rect.left,
      e.clientY - rect.top,
    );
  };

  // Resolve a DOM pointer event to the document-coordinate
  // CanvasPointerEvent a GestureHandler expects.
  const buildToolPointer = (
    e: PointerSample,
    maxDelta: number,
  ): CanvasPointerEvent => {
    const [docX, docY] = docAt(e);
    const containing = findContainingPage(rects, props.pageIds, docX, docY);
    const near = nearestPage(rects, props.pageIds, docX, docY);
    // B-08 — carry Pointer-Events pressure/tilt/pointerType straight
    // off the DOM event onto the tool pointer so stylus input reaches
    // draw tools (variable-width strokes, §13.12 Tier B). We read the
    // browser's values verbatim to preserve its semantics (mouse:
    // pressure 0 with no button, 0.5 while held; pen: physical
    // pressure). `??` guards only the synthetic-event case where a
    // field is absent — never overrides a real 0. NOTE: these ride
    // the event OBJECT, not the gesture SAB, which is a wasm-coupled
    // fixed-layout contract (see sab/gesture.ts + B-08 closure).
    const pointerType: "mouse" | "pen" | "touch" =
      e.pointerType === "pen" || e.pointerType === "touch"
        ? e.pointerType
        : "mouse";
    const built: CanvasPointerEvent = {
      ...(containing ? pointOn(containing, docX, docY) : NO_PAGE),
      ...(near && !containing ? { nearPage: pointOn(near, docX, docY) } : {}),
      docPoint: [docX, docY],
      modifiers: pointerModifiersOf(e),
      maxDelta,
      button: e.button,
      target: e.target,
      pressure: e.pressure ?? 0.5,
      tiltX: e.tiltX ?? 0,
      tiltY: e.tiltY ?? 0,
      pointerType,
    };
    // Dev/test hook (B-08 spec). Headless Chromium can't synthesize a
    // physical-stylus pressure, so the Playwright spec asserts the
    // PLUMBING: it reads the last tool pointer the canvas built and
    // checks the new fields are present + typed. Dev and e2e builds only; the
    // page entry publishes it as `__canvasPointer`, as it does `__canvas`.
    if (TEST_AFFORDANCES) setDebugHandle(scope, "pointer", built);
    return built;
  };

  // Resolve a DOM pointer event for the path-edit session: page-local
  // pt on the page the PATH sits on — not the page under the pointer,
  // which a drag is free to leave — plus the zoom its pixel tolerances
  // are measured at. Null when the session has no path on a page yet.
  const buildPathEditPointer = (e: PointerSample): PathEditPointer | null => {
    const view = props.pathEdit?.getView();
    if (!view) return null;
    const pageRect = rects[props.pageIds.indexOf(view.pageId)];
    if (!pageRect) return null;
    const [docX, docY] = docAt(e);
    const scale = props.camera.scale;
    return {
      point: [docX - pageRect.x, docY - pageRect.y],
      // Meta and Control apart: the snapping bypass is the platform's
      // primary modifier (editor ADR 1226), Ctrl off the Mac.
      modifiers: pointerModifiersOf(e),
      ptPerPx: 1 / (scale > 0 ? scale : 1),
      timeStamp: e.timeStamp,
    };
  };

  // K-1 — deliver a pointer to the ACTIVE edit context in FRAME-CONTENT
  // coordinates. Returns true when the pointer was over the active frame
  // (consumed); false when there is no active context or the pointer is
  // outside its content box.
  // The active context's frame-content point under a client position, or
  // null when there is no active context or the point is outside its
  // content box. Shared by the pointer and wheel lanes.
  const activeContentPointAt = (
    target: HTMLDivElement,
    clientX: number,
    clientY: number,
  ): { content: [number, number]; elementId: string } | null => {
    const active = editContextStack?.active;
    if (!active) return null;
    const rect = target.getBoundingClientRect();
    const [docX, docY] = viewportToDoc(
      props.camera,
      clientX - rect.left,
      clientY - rect.top,
    );
    const containing = findContainingPage(rects, props.pageIds, docX, docY);
    if (!containing) return null;
    const [pageId, pageRect] = containing;
    const pageLocal: [number, number] = [docX - pageRect.x, docY - pageRect.y];
    // The active frame's geometry (bounds + itemTransform) carries the
    // page→content transform — same geometry the selection chrome reads.
    const rootKey = `${active.scopeRoot.kind}:${active.scopeRoot.id}`;
    const geom = (props.elementGeometry ?? []).find(
      (g) => g.pageId === pageId && `${g.id.kind}:${g.id.id}` === rootKey,
    );
    if (!geom) return null;
    const content = pageToContentPoint(geom, pageLocal);
    if (!content) return null; // outside the content box
    return {
      content,
      // Frame-like ElementIds carry a string `id` (the union also covers
      // story-range / table-cell addresses, which never enter a context).
      elementId:
        typeof active.scopeRoot.id === "string" ? active.scopeRoot.id : "",
    };
  };

  const dispatchContentPointer = (
    e: PointerSample,
    phase: "down" | "move" | "up",
  ): boolean => {
    const contribution = editContextStack?.activeContribution;
    if (!contribution) return false;
    const at = activeContentPointAt(e.currentTarget, e.clientX, e.clientY);
    if (!at) return false;
    const ev: ContentPointerEvent = {
      contentPoint: at.content,
      elementId: at.elementId,
      modifiers: pointerModifiersOf(e),
      button: e.button,
    };
    if (phase === "down") contribution.onContentPointerDown?.(ev);
    else if (phase === "move") contribution.onContentPointerMove?.(ev);
    else contribution.onContentPointerUp?.(ev);
    return true;
  };

  // The session of the press that holds the pointer: its record, its
  // roll-back, the worker gesture it begins, and what takes the pointer
  // from it or ends it from outside (a pinch, Escape, a lost capture).
  const {
    supersede,
    isOther,
    followLocked,
    endLocked,
    currentDrag,
    dropDrag,
    openSession,
    readout,
    showSessionCursor,
    sessionTo,
    closeSession,
    releaseSession,
    finishSession,
    finishCommitted,
    stillCurrent,
    beginWorkerGesture,
    adoptHandle,
    pinchDown,
    pinchMove,
    pinchUp,
    escapeSession,
    onLostPointerCapture,
    onPointerCancel,
  } = usePressSessions(props, {
    interactions,
    cursors,
    pointerRef,
    rollBacksRef,
    sessionCursorRef,
    touchesRef,
    setSnapLines,
    setMarqueeRect,
  });

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (pinchDown(e) || isOther(e) || isContextClick(e)) return;
    supersede();
    endLocked();
    heldPointer.began(e);
    const primary = e.button === 0;
    const tool = props.activeTool ?? "select";
    // K-1 — an edit context that OPTS INTO content pointers (has
    // `onContentPointerDown` — sheet's "sheet" context; NOT draw/web, whose
    // tools must keep working) takes a primary press over its frame, in
    // content coordinates; a press OUTSIDE the frame COMMITS the context
    // and goes on, so the same click can select what was under it. A tool
    // shared across contexts (Free Transform, the Pen, …) keeps its press.
    const contentContext =
      primary &&
      !props.toolSharedAcrossContexts &&
      editContextStack?.active &&
      editContextStack.activeContribution?.onContentPointerDown
        ? editContextStack
        : null;
    const overContent =
      contentContext !== null &&
      activeContentPointAt(e.currentTarget, e.clientX, e.clientY) !== null;
    // One way out of a context (editor ADR 1214): a press outside leaves
    // it; when the leaving asks (a dirty context), the question holds the
    // press.
    if (
      contentContext &&
      !overContent &&
      contentContext.leave("click-outside").outcome === "asking"
    )
      return;
    // The Type tool declares BOTH a gesture and a legacyKey: its DRAG
    // pulls out a text frame (the handler) and its CLICK places a caret
    // (the legacy text path) — two halves of one tool, so both are armed
    // and the release decides (a click falls through to the caret).
    const legacyAlso = Boolean(props.toolGesture && props.legacyKeyForTool);
    const cameraPress =
      e.button === 1 ||
      Boolean(props.forcePan) ||
      Boolean(props.zoomClick) ||
      (Boolean(props.touchPans) && e.pointerType === "touch");
    // Extensions ADR 1103 — a bundle's handle (a preset's adjust handle)
    // under a Selection-tool press: the router that accepts the press owns
    // the drag until the release.
    const handleRouter =
      primary &&
      tool === "select" &&
      !cameraPress &&
      !overContent &&
      !props.toolGesture
        ? (overlaySignals
            .handleRouters()
            .find((r) => r.down(buildToolPointer(e, 0))) ?? null)
        : null;
    // Path-edit mode — a primary Selection-tool press is the path's.
    const pathEditPointer =
      props.pathEdit &&
      primary &&
      tool === "select" &&
      !props.forcePan &&
      !props.zoomClick &&
      !handleRouter
        ? buildPathEditPointer(e)
        : null;
    // IC4 — the one arbitration decision (`UXI-OWN-001`; press-route.ts).
    const route = routePress({
      button: e.button,
      pointerType: e.pointerType,
      secondTouch: false,
      overContent,
      toolGesture: Boolean(props.toolGesture),
      legacyAlso,
      bundleHandle: handleRouter !== null,
      pathEdit: pathEditPointer !== null,
      forcePan: Boolean(props.forcePan),
      zoomClick: Boolean(props.zoomClick),
      touchPans: Boolean(props.touchPans),
      tool,
    });
    if (route.kind === "content") {
      e.currentTarget.setPointerCapture(e.pointerId);
      const record = openSession(e, "content", {
        owner: "frame-content",
        kind: "content",
      });
      record.content = true;
      dispatchContentPointer(e, "down");
      return;
    }
    if (route.kind === "tool" && props.toolGesture) {
      // Phase 2 — a handler-bearing tool (Rectangle, …): the legacy
      // select/text/pan path is skipped.
      e.currentTarget.setPointerCapture(e.pointerId);
      const dispatch = props.toolGesture;
      const toolId = dispatch.toolId;
      const record = openSession(e, "tool", {
        owner: toolId ? ownerOfTool(toolId) : "canvas-draw",
        kind: "tool",
        ...(toolId ? { toolId } : {}),
        mutating: true,
        // D-09 — a handler whose drag suspends losslessly (the Pencil) lets
        // a held Space give the Hand at once.
        ...(dispatch.suspendsLosslessly?.() ? { suspendable: true } : {}),
      });
      const down = buildToolPointer(e, 0);
      record.tool = newToolDrag(e, dispatch, down);
      dispatch.onDown(down);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (route.kind === "bundle-handle" && handleRouter) {
      const record = openSession(e, "bundle-handle", {
        owner: "canvas-transform",
        kind: "bundle-handle",
        mutating: true,
      });
      record.handle = {
        router: handleRouter,
        startPointer: [e.clientX, e.clientY],
        maxDelta: 0,
      };
      return;
    }
    const modifiers: PointerModifiers = {
      shift: e.shiftKey,
      cmd: e.metaKey || e.ctrlKey,
    };
    const [docX, docY] = docAt(e);
    const containing = findContainingPage(rects, props.pageIds, docX, docY);
    // A press on the pasteboard is measured from the nearest page: items lie
    // there too, and a marquee may start there and leave its page (D-01,
    // engine ADR 1011, amendment 1).
    const anchorPage =
      containing ?? nearestPage(rects, props.pageIds, docX, docY);
    // Phase B — middle-button always pans (the convention every
    // creative tool follows). With the select tool: if the pointer
    // landed inside a currently-selected element, start a Translate
    // gesture; otherwise fall through to marquee. Text tool stays
    // pan so the existing typing UX is undisturbed.
    let mode: DragState["mode"] = "pan";
    let press: PressState | undefined;
    let rotatePivot: [number, number] | null = null;
    let onHandle = false;
    let gestureState: GestureState | undefined;
    // Path-edit mode — a primary press is the path's. The session
    // takes it whatever it landed on (an empty press starts its
    // anchor marquee), so none of the element gestures below is even
    // considered: no frame translate, no element marquee, no pan. The
    // drag state is still armed, as a no-op "pan" that never receives
    // a move, because ONE outcome comes back to the code below — a
    // click on nothing falls through to the ordinary hit-test click
    // on release (the Type tool's dual-dispatch rule).
    if (route.kind === "path-edit" && props.pathEdit && pathEditPointer) {
      props.pathEdit.pointerDown(pathEditPointer);
    } else if (route.kind === "camera") {
      // Concept 1 — Hand (or a Space spring-load) pans on any drag;
      // the Zoom tool also pans on drag (its click action is handled
      // in onPointerUp's click branch).
      mode = "pan";
    } else if (tool === "select") {
      // Phase C/D/G — if the pointer landed on a handle (resize
      // handle or the rotation handle), begin the matching gesture
      // for the currently-selected element(s). Single-select uses
      // bounds-resize on corners (Phase C); multi-select corners
      // route to matrix Scale because per-element bounds resize
      // can't compose into a coherent union resize.
      const handleAttr = readHandleAttr(e.target);
      onHandle = handleAttr !== null;
      const selection = props.elementSelection ?? [];
      const geometry = props.elementGeometry ?? [];
      const selectedGeom = geometry.length === 1 ? geometry[0] : null;
      const isMultiSelect = geometry.length > 1;
      // Each item is hit in the space of the page it is drawn on, so a
      // press on the part of it past the page's edge — on the
      // pasteboard, or over the next page down — still lands on it.
      const bodyHit = !handleAttr
        ? findSelectedElementUnderPointer(
            selection,
            geometry,
            (pageId) => {
              const r = rects[props.pageIds.indexOf(pageId)];
              return r ? [docX - r.x, docY - r.y] : null;
            },
            props.camera.scale,
          )
        : null;
      const bodyHitElement = bodyHit?.id ?? null;
      // The page a gesture's anchor speaks in: the one the selection's
      // chrome is drawn on, which is not always the page under the
      // pointer (a handle past the page's edge has none, or the next
      // page's).
      const gesturePage: PageId | null = handleAttr
        ? (readHandlePage(e.target) ??
          selectedGeom?.pageId ??
          geometry.find((g) => g.pageId)?.pageId ??
          null)
        : (bodyHit?.pageId ?? null);
      // Phase F / W2.10 — Cmd-drag on the body of a single-selected
      // image-bearing frame drives the content grabber: plain Cmd
      // translates the placed image, Cmd+Alt scales it, Cmd+Shift
      // rotates it (see the gestureSpec branch below). Plain
      // body-drag stays Translate; Cmd-drag on a resize handle stays
      // Scale (Phase D).
      const bodyHitIsImage =
        !handleAttr &&
        selectedGeom?.id.kind === "rectangle" &&
        selectedGeom?.hasImage === true;
      // Build gestureSpec + target list.
      let gestureSpec: GestureType | null = null;
      let targets: ElementId[] = [];
      let scaleBox: HandleBox | null = null;
      if (handleAttr === "rotate" && (selectedGeom || isMultiSelect)) {
        gestureSpec = { kind: "rotate" };
        targets = selectedGeom ? [selectedGeom.id] : selection.slice();
        // The angle readout turns about the selection's centre (TRN-004).
        const box = selectedGeom
          ? itemHandleBox(selectedGeom)
          : gesturePage
            ? unionHandleBox(geometry.filter((g) => g.pageId === gesturePage))
            : null;
        const pr = gesturePage
          ? rects[props.pageIds.indexOf(gesturePage)]
          : null;
        rotatePivot =
          box && pr ? [pr.x + box.centre[0], pr.y + box.centre[1]] : null;
      } else if (handleAttr && handleAttr !== "rotate") {
        if (isMultiSelect) {
          // Phase G — multi-select handle drag is always matrix
          // Scale (rotated or not). Holding Cmd still does Scale —
          // it's the only sensible per-element op for N>1.
          gestureSpec = { kind: "scale" };
          targets = selection.slice();
          scaleBox = gesturePage
            ? unionHandleBox(geometry.filter((g) => g.pageId === gesturePage))
            : null;
        } else if (selectedGeom) {
          // A group has no bounds of its own to resize: its box is
          // its members' union, so a handle drag scales the members
          // (as InDesign scales a group's contents).
          gestureSpec =
            modifiers.cmd || selectedGeom.id.kind === "group"
              ? { kind: "scale" }
              : { kind: "resize", handle: handleAttr };
          targets = [selectedGeom.id];
          if (gestureSpec.kind === "scale")
            scaleBox = itemHandleBox(selectedGeom);
        }
      } else if (bodyHitElement) {
        // Body drag. For multi-select, move ALL selected items
        // together; for single-select, just the one.
        if (isMultiSelect) {
          gestureSpec = { kind: "translate" };
          targets = selection.slice();
        } else if (modifiers.cmd && bodyHitIsImage) {
          // W2.10 — content-transform gestures ride the SAME content
          // grabber the Phase F TranslateContent uses. Cmd+drag on an
          // image body translates the placed image; layering a
          // modifier promotes it to a rotate/scale of the content,
          // about the frame centroid (the engine's RotateContent /
          // ScaleContent arms, which commit SetProperty{
          // ImageContentTransform} without touching the frame's own
          // bounds or ItemTransform):
          //   Cmd + Alt   → scaleContent
          //   Cmd + Shift → rotateContent (Shift also flows to
          //                 update_gesture, so the rotation snaps to
          //                 15° — the same Shift-constrain the frame
          //                 Rotate uses; an unconstrained content
          //                 rotate is a later affordance).
          // Alt wins over Shift when both are held so the choice is
          // deterministic. Shift stays the live constraint modifier
          // (never consumed here for translate), so plain Cmd+drag is
          // still a free TranslateContent.
          if (e.altKey) {
            gestureSpec = { kind: "scaleContent" };
          } else if (modifiers.shift) {
            gestureSpec = { kind: "rotateContent" };
          } else {
            gestureSpec = { kind: "translateContent" };
          }
          targets = [bodyHitElement];
        } else {
          gestureSpec = { kind: "translate" };
          targets = [bodyHitElement];
        }
      }
      const hit = gestureSpec ? (targets[0] ?? null) : null;
      if (hit && gestureSpec && targets.length > 0) {
        mode = "gesture";
        // Phase D — Rotate / Scale need an anchor (pointer position
        // at gesture start, page-local on the selection's page).
        // Translate / Resize don't need one but we send it anyway
        // for future use.
        const gestureRect = gesturePage
          ? rects[props.pageIds.indexOf(gesturePage)]
          : undefined;
        const anchorAt: [PageId, PageRect] | null =
          gesturePage && gestureRect ? [gesturePage, gestureRect] : containing;
        const anchor: GestureAnchor | null = anchorAt
          ? {
              pageId: anchorAt[0],
              pointInPage: [docX - anchorAt[1].x, docY - anchorAt[1].y],
            }
          : null;
        // The box was measured on `gesturePage`; the pivot is named there.
        const scale: HandleScale | null =
          gesturePage &&
          gestureRect &&
          scaleBox &&
          handleAttr &&
          handleAttr !== "rotate"
            ? {
                pageId: gesturePage,
                grabbed: scaleBox.at(handleAttr),
                opposite: scaleBox.at(OPPOSITE_HANDLE[handleAttr]),
                centre: scaleBox.centre,
                alt: e.altKey,
              }
            : null;
        gestureState = {
          handle: null,
          pendingDelta: [0, 0],
          target: targets,
          spec: gestureSpec,
          modifiers: { shift: e.shiftKey, alt: e.altKey },
          scale: scale ?? undefined,
          ...(rotatePivot ? { pivot: rotatePivot } : {}),
          ...(handleAttr && handleAttr !== "rotate"
            ? { handleName: handleAttr }
            : {}),
        };
        beginWorkerGesture(gestureState, scale ? scaleAnchor(scale) : anchor);
      } else if (anchorPage && props.onHit && !modifiers.cmd) {
        // F-26 — a press OFF the selection: what is under it decides
        // the drag. On an item the drag selects it and moves it in one
        // gesture (InDesign, Illustrator, Figma); on empty space it
        // draws the marquee. Cmd keeps the marquee (a toggle-select).
        mode = "press";
        press = {
          pageId: anchorPage[0],
          pagePoint: [docX - anchorPage[1].x, docY - anchorPage[1].y],
          hit: undefined,
          releaseDoc: null,
          alt: e.altKey,
          atomic: Boolean(props.pressAt) && !modifiers.shift,
        };
      } else {
        mode = "marquee";
      }
    }
    const marqueeAnchor =
      (mode === "marquee" || mode === "press") && anchorPage
        ? {
            pageId: anchorPage[0],
            pageX: docX - anchorPage[1].x,
            pageY: docY - anchorPage[1].y,
          }
        : null;
    const pathEditing = route.kind === "path-edit";
    const record = openSession(
      e,
      route.kind === "type" || pathEditing || route.kind === "camera"
        ? route.kind
        : "legacy",
      {
        owner: pathEditing
          ? "canvas-path"
          : legacyAlso
            ? "canvas-text"
            : mode === "gesture"
              ? "canvas-transform"
              : mode === "pan"
                ? tool === "text" && e.button === 0
                  ? "canvas-text"
                  : "canvas-camera"
                : "canvas-select",
        kind: pathEditing ? "path-edit" : route.kind === "type" ? "type" : mode,
        mutating: mode === "gesture" || pathEditing || legacyAlso,
        phase: mode === "press" ? "pending-hit" : "pressed",
        ...(props.toolGesture?.toolId
          ? { toolId: props.toolGesture.toolId }
          : {}),
      },
    );
    if (route.kind === "type") {
      record.tool = newToolDrag(e, props.toolGesture ?? null, null);
      props.toolGesture?.onDown(buildToolPointer(e, 0));
    }
    record.path = pathEditing;
    const drag: DragState = {
      mode,
      startCam: props.camera,
      startDoc: [docX, docY],
      startPointer: [e.clientX, e.clientY],
      maxDelta: 0,
      modifiers,
      marqueeAnchor,
      gestureState,
      press,
      onHandle,
    };
    record.drag = drag;
    // IC9 — the session's cursor: a handle's for the whole of its drag
    // (the pointer may outrun the handle), the closed hand for a pan.
    showSessionCursor(
      record,
      mode === "gesture"
        ? cursorOfElement(e.target)
        : route.kind === "camera"
          ? "grabbing"
          : null,
    );
    if (press?.atomic) beginPressAt(drag);
    else if (press) resolvePress(drag);
  };

  // IC5 — the press in one call (engine ADR 1303, `UXI-OWN-006`,
  // `UXI-OWN-007`, UXI-T58): the hit, the selection and the move begun
  // from the press point. Moves that come before the answer are kept; the
  // move starts where the pointer went down, never from where it was when
  // the answer came. A click only selects (the move is cancelled); a press
  // on nothing, or on something locked, is a marquee; another refused
  // press is inert.
  const beginPressAt = (drag: DragState) => {
    const press = drag.press;
    const pressAt = props.pressAt;
    if (!press || !pressAt) return;
    const token = interactions.token(
      "press-hit",
      pointerRef.current?.session ?? null,
    );
    const modifiers = { shift: drag.modifiers.shift, alt: press.alt };
    // Observed, an Alt press copies from its begin: the scene is read
    // before it (editor ADR 1240, amendment 1).
    const sceneBefore =
      press.alt && interactions.observesCommits()
        ? sceneItemKeys(props.client)
        : undefined;
    void pressWhenFree(() =>
      props.client.beginGestureAt({
        pageId: press.pageId,
        point: press.pagePoint,
        modifiers,
        select: "replace",
        target: pressAt.target,
      }),
    )
      .then((result) => {
        const cancel = () => {
          if (result.handle !== null)
            void props.client.cancelGesture(result.handle).catch(() => {});
        };
        if (!stillCurrent(token)) {
          // A newer press, another document or an aborted press (a pinch
          // took over): nothing of this one stands — its move is
          // cancelled and the selection it made in the engine is put back.
          cancel();
          if (result.selectionChanged)
            void props.client
              .setElementSelection(
                [...(props.elementSelection ?? [])],
                "replace",
              )
              .catch(() => {});
          finishSession(drag.pressSession, "abort", "stale press-hit");
          return;
        }
        if (!result.outOfScope)
          pressAt.onSelected(result, press.pageId, press.pagePoint);
        const live = currentDrag() === drag;
        if (result.handle === null) {
          // Nothing moves: on nothing the drag is a marquee; a press the
          // engine took but would not move is inert.
          // What was not selected before and is locked (a picture behind
          // the page) is selected by a click; a drag from it is a marquee.
          const marquee = result.marquee || result.refused?.kind === "locked";
          press.hit = marquee ? null : result.hit;
          if (!marquee) {
            if (live) {
              dropDrag();
              closeSession("abort", "begin refused");
            }
            finishSession(drag.pressSession, "abort", "begin refused");
            return;
          }
          if (press.releaseDoc) finishPress(drag);
          else if (live && drag.maxDelta > CLICK_DRAG_THRESHOLD_PX)
            startPressDrag(drag);
          return;
        }
        if (press.clicked || (!live && !press.releaseDoc)) {
          // A click: the press selected; nothing moves.
          cancel();
          return;
        }
        const end = press.releaseDoc ?? press.lastDoc ?? drag.startDoc;
        const gs: GestureState = {
          handle: null,
          pendingDelta: [end[0] - drag.startDoc[0], end[1] - drag.startDoc[1]],
          target: result.selection.slice(),
          spec: { kind: "translate" },
          modifiers,
          session: drag.pressSession ?? null,
          ...(sceneBefore ? { sceneBefore } : {}),
        };
        drag.mode = "gesture";
        drag.gestureState = gs;
        if (press.releaseDoc) gs.release = "commit";
        else sessionTo("previewing");
        adoptHandle(gs, result.handle);
      })
      .catch((err: unknown) => {
        press.hit = null;
        const live = currentDrag() === drag;
        if (live) {
          dropDrag();
          closeSession("abort", gestureFailureReason(err));
        }
        finishSession(drag.pressSession, "abort", gestureFailureReason(err));
      });
  };

  // F-26 — the press's hit test. Fire-and-forget: the answer lands in
  // `press.hit`; a drag already past the threshold starts as soon as it
  // does, and one already released is finished then.
  const resolvePress = (drag: DragState) => {
    const press = drag.press;
    if (!press) return;
    const token = interactions.token(
      "press-hit",
      pointerRef.current?.session ?? null,
    );
    void props.client
      .send({
        kind: "hitTest",
        payload: {
          pageId: press.pageId,
          docPoint: press.pagePoint,
          filter: "any",
        },
      })
      .then((reply) => {
        press.hit =
          reply.kind === "hitResult" && reply.payload.element
            ? reply.payload
            : null;
      })
      .catch(() => {
        press.hit = null;
      })
      .then(() => {
        if (!stillCurrent(token)) {
          // A newer press, another document or an aborted session: this
          // press is over, whatever its hit was.
          finishSession(drag.pressSession, "abort", "stale press-hit");
          return;
        }
        const live = currentDrag() === drag;
        if (press.releaseDoc) finishPress(drag);
        else if (live && drag.maxDelta > CLICK_DRAG_THRESHOLD_PX)
          startPressDrag(drag);
      });
  };

  /** A press drag past the threshold whose hit is known: on an item,
   *  select it and translate the selection; on nothing, a marquee. */
  const startPressDrag = (drag: DragState, docDelta: Pt = [0, 0]) => {
    const press = drag.press;
    if (!press || press.hit === undefined || drag.mode !== "press") return;
    if (currentDrag() === drag) sessionTo("previewing");
    if (!press.hit) {
      drag.mode = "marquee";
      return;
    }
    const gs: GestureState = {
      handle: null,
      pendingDelta: docDelta,
      target: [],
      spec: { kind: "translate" },
      // Engine ADR 193, amendment 1 — the live Alt: an Alt press-drag on an
      // unselected item duplicates it, as one on a selected item does.
      modifiers: { shift: drag.modifiers.shift, alt: press.alt },
      session: drag.pressSession ?? null,
    };
    drag.mode = "gesture";
    drag.gestureState = gs;
    const anchor: GestureAnchor = {
      pageId: press.pageId,
      pointInPage: press.pagePoint,
    };
    void Promise.resolve(
      props.onHit?.(
        { pageId: press.pageId, docPoint: press.pagePoint, hit: press.hit },
        drag.modifiers,
      ),
    ).then((ids) => {
      if (!ids || ids.length === 0) {
        if (currentDrag() === drag) {
          // Nothing was selected to move: the drag ends (no pan fallback).
          dropDrag();
          closeSession("abort", "nothing to move");
        }
        finishSession(drag.pressSession, "commit");
        return;
      }
      gs.target = ids.slice();
      beginWorkerGesture(gs, anchor);
    });
  };

  /** The marquee of `drag` to a document point, measured from its anchor's
   *  page; it may leave the page, across the spread's pages and the
   *  pasteboard (D-01). */
  const marqueeTo = (
    { marqueeAnchor: anchor }: DragState,
    [docX, docY]: readonly [number, number],
  ): MarqueeRectPageLocal | null => {
    const page = anchor && rects[props.pageIds.indexOf(anchor.pageId)];
    if (!page) return null;
    const { pageId, pageX, pageY } = anchor;
    const x = docX - page.x;
    const y = docY - page.y;
    return {
      pageId,
      rect: [
        Math.min(pageY, y),
        Math.min(pageX, x),
        Math.max(pageY, y),
        Math.max(pageX, x),
      ],
      mode: marqueeMode(pageX, x),
    };
  };

  /** A press released past the threshold before its hit test answered:
   *  do now what the drag would have done. */
  const finishPress = (drag: DragState) => {
    const press = drag.press;
    const end = press?.releaseDoc;
    if (!press || !end || press.hit === undefined) return;
    if (press.hit) {
      startPressDrag(drag, [
        end[0] - drag.startDoc[0],
        end[1] - drag.startDoc[1],
      ]);
      if (drag.gestureState) drag.gestureState.release = "commit";
      return;
    }
    // Nothing under the press: the released drag was a marquee.
    finishSession(drag.pressSession, "commit");
    const to = marqueeTo(drag, end);
    if (to) props.onMarquee?.(to.pageId, to.rect, drag.modifiers, to.mode);
  };

  // WP4.5 — publish where the pointer is (the Info panel's cursor X/Y and
  // colour sample). Every move, whatever owns the drag.
  const publishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const [docX, docY] = docAt(e);
    const containing = findContainingPage(rects, props.pageIds, docX, docY);
    pointerStore.set({
      ...(containing ? pointOn(containing, docX, docY) : NO_PAGE),
      docPoint: [docX, docY],
    });
  };
  const onPointerLeave = () => {
    pointerStore.set(null);
    cursors.set("hover", null);
  };

  // D-09 (editor ADR 1201) — a tool drag whose handler declared a lossless
  // suspension (the Pencil) is not the effective tool's while a held Space
  // gives the Hand: its handler is suspended, the drag pans the view, and
  // the handler hears none of it until Space is let go (Direct Layout
  // 09.35).
  const suspendedDrag = (drag: ToolDrag): boolean =>
    drag.dispatch !== null &&
    props.toolGesture?.toolId !== drag.dispatch.toolId;
  // The pan starts from where the handler last heard the pointer, under the
  // camera it heard it with: that document point stays under the pointer,
  // and the drag goes on from it when the tool is back. The closed hand
  // shows while it pans.
  const panSuspended = (
    held: PointerRecord,
    drag: ToolDrag,
    e: PointerSample,
  ) => {
    if (!drag.pan) {
      drag.pan = { startCam: props.camera, startPointer: drag.lastClient };
      showSessionCursor(held, "grabbing");
    }
    drag.lastClient = [e.clientX, e.clientY];
    const { startCam, startPointer } = drag.pan;
    props.onCameraChange({
      scale: startCam.scale,
      tx: startCam.tx + e.clientX - startPointer[0],
      ty: startCam.ty + e.clientY - startPointer[1],
    });
  };
  // Space was let go: the tool has its drag back, and the cursor its own.
  const resumeSuspended = (held: PointerRecord, drag: ToolDrag) => {
    drag.pan = null;
    const id = held.session?.id;
    if (id !== undefined && sessionCursorRef.current === id) {
      sessionCursorRef.current = null;
      cursors.set("session", null);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pinchMove(e) || isOther(e)) return;
    publishPointer(e);
    if (followLocked(e)) return;
    onMove(e);
    if (pointerRef.current) heldPointer.moved(e, scrollsAtEdge());
  };

  /** Does the press's drag scroll the view at the viewport's edge? */
  const scrollsAtEdge = (): boolean => {
    const held = pointerRef.current;
    const tool = held?.tool ?? null;
    if (tool)
      return tool.maxDelta > CLICK_DRAG_THRESHOLD_PX && !suspendedDrag(tool);
    const drag = held?.drag ?? null;
    return (
      (drag?.mode === "gesture" || drag?.mode === "marquee") &&
      drag.maxDelta > CLICK_DRAG_THRESHOLD_PX
    );
  };

  /** A move of the press that holds the pointer, or a hover. */
  const onMove = (e: PointerSample) => {
    // The route the press took owns its moves (IC4): a content gesture
    // (content coords), a tool's drag, a bundle's handle, path edit, then
    // the legacy drag.
    const held = pointerRef.current;
    if (held?.content) {
      dispatchContentPointer(e, "move");
      return;
    }
    // Phase 2 — route to the tool handler that took the press.
    const toolDrag = held?.tool ?? null;
    if (held && toolDrag?.dispatch) {
      growDelta(toolDrag, e.clientX, e.clientY);
      if (toolDrag.maxDelta > CLICK_DRAG_THRESHOLD_PX) sessionTo("previewing");
      if (suspendedDrag(toolDrag)) {
        if (props.forcePan) panSuspended(held, toolDrag, e);
        return;
      }
      if (toolDrag.pan) resumeSuspended(held, toolDrag);
      const pointer = buildToolPointer(e, toolDrag.maxDelta);
      toolDrag.last = pointer;
      toolDrag.lastClient = [e.clientX, e.clientY];
      toolDrag.dispatch.onMove(pointer);
      return;
    }
    // ADR 1103 — a bundle's handle drag.
    const handleDrag = held?.handle ?? null;
    if (handleDrag) {
      growDelta(handleDrag, e.clientX, e.clientY);
      if (handleDrag.maxDelta > CLICK_DRAG_THRESHOLD_PX)
        sessionTo("previewing");
      handleDrag.router.move(buildToolPointer(e, handleDrag.maxDelta));
      return;
    }
    // Path-edit mode — the session owns this drag.
    if (held?.path) {
      const pointer = buildPathEditPointer(e);
      if (pointer) props.pathEdit?.pointerMove(pointer);
      return;
    }
    const drag = held?.drag ?? null;
    if (!drag) {
      // plugin-draw D2 — forward HOVER moves to the active handler
      // too (the Pen's rubber band tracks them between clicks).
      // Every handler guards its drag state, so hover moves are
      // inert for drag-only tools; maxDelta 0 keeps click-vs-drag
      // semantics intact.
      if (props.toolGesture) {
        props.toolGesture.onMove(buildToolPointer(e, 0));
      }
      // Concept 1 (Phase 3) — no drag in flight: let the active
      // handler refine the cursor per pointer position (Pen near an
      // anchor ≠ Pen over empty canvas). Imperative style write so a
      // hover doesn't re-render the canvas.
      // The hover layer of the cursor contract (IC9).
      const hover = props.toolGesture?.hoverCursor;
      if (hover) {
        cursors.set("hover", hover(buildToolPointer(e, 0)) ?? null);
      } else if ((props.activeTool ?? "select") === "select") {
        // ADR 1103 — over a bundle's handle the Selection tool shows the
        // handle's cursor (the pointer is the default).
        const routers = overlaySignals.handleRouters();
        const p = routers.length > 0 ? buildToolPointer(e, 0) : null;
        const over = p
          ? routers
              .map((r) => r.hit(p.pageId, p.pagePoint))
              .find((h) => h !== null)
          : undefined;
        cursors.set(
          "hover",
          over
            ? over.cursor
              ? resolveCursorCss(over.cursor)
              : "pointer"
            : null,
        );
      }
      return;
    }
    const dx = e.clientX - drag.startPointer[0];
    const dy = e.clientY - drag.startPointer[1];
    growDelta(drag, e.clientX, e.clientY);
    if (drag.maxDelta > CLICK_DRAG_THRESHOLD_PX && drag.mode !== "press")
      sessionTo("previewing");
    if (drag.mode === "press" && drag.press) {
      drag.press.alt = e.altKey;
      // The press's answer may be out: keep where the pointer is.
      drag.press.lastDoc = docAt(e);
    }
    if (
      drag.mode === "press" &&
      drag.maxDelta > CLICK_DRAG_THRESHOLD_PX &&
      drag.press?.hit !== undefined
    ) {
      // The hit test has answered: become the move or the marquee.
      const [docX, docY] = docAt(e);
      startPressDrag(drag, [docX - drag.startDoc[0], docY - drag.startDoc[1]]);
    }
    // CameraNavigationAdapter (IC4) — a spring-loaded Hand taken while a
    // press or a marquee is under way (nothing has changed yet: D-09 holds
    // the Hand back only from a document-changing drag) turns the rest of
    // the drag into a pan from here; the selection's session ends.
    if (
      props.forcePan &&
      (drag.mode === "marquee" || drag.mode === "press") &&
      !held?.path
    ) {
      setMarqueeRect(null);
      closeSession("cancel", "spring-load");
      const record = openSession(e, "camera", {
        owner: "canvas-camera",
        kind: "pan",
      });
      record.drag = {
        ...drag,
        mode: "pan",
        startCam: props.camera,
        startPointer: [e.clientX, e.clientY],
        maxDelta: CLICK_DRAG_THRESHOLD_PX + 1,
        marqueeAnchor: null,
        press: undefined,
      };
      return;
    }
    if (drag.mode === "pan") {
      props.onCameraChange({
        scale: drag.startCam.scale,
        tx: drag.startCam.tx + dx,
        ty: drag.startCam.ty + dy,
      });
    } else if (drag.mode === "gesture") {
      if (drag.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      // Re-derive the doc-space delta from the original anchor so
      // the gesture stays correct even if the user panned mid-drag.
      const rect = e.currentTarget.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const [docX, docY] = docAt(e);
      const docDelta: [number, number] = [
        docX - drag.startDoc[0],
        docY - drag.startDoc[1],
      ];
      const gs = drag.gestureState;
      if (!gs) return;
      if (gs.pivot) {
        readout.showAngle(
          gs.pivot,
          drag.startDoc,
          [docX, docY],
          e.shiftKey,
          cx,
          cy,
        );
      } else {
        const shown = readoutOf(gs.spec.kind);
        if (shown) readout.showLive(shown, cx, cy);
      }
      // IC8 — the one snapping bypass: the platform's primary modifier
      // (Cmd on macOS, Ctrl elsewhere), as for the point-placing tools.
      // IC9 — an Alt move duplicates: the copy cursor while Alt is held.
      cursors.set(
        "modifier",
        gs.spec?.kind === "translate" && e.altKey ? "copy" : null,
      );
      gs.modifiers = {
        shift: e.shiftKey,
        alt: e.altKey,
        disableSnap: snapBypassHeld({ cmd: e.metaKey, ctrl: e.ctrlKey }),
      };
      if (gs.scale && gs.handle !== null && e.altKey !== gs.scale.alt) {
        // Alt/Option moves the pivot between the opposite handle and
        // the centre. The engine fixes the pivot when the gesture
        // begins, so the drag is begun again about the other one; the
        // restarted gesture replays the whole delta, as one undo step.
        gs.scale.alt = e.altKey;
        const stale = gs.handle;
        gs.handle = null;
        gs.pendingDelta = docDelta;
        void props.client.cancelGesture(stale).catch(() => {});
        beginWorkerGesture(gs, scaleAnchor(gs.scale));
        return;
      }
      if (gs.handle === null) {
        // Begin hasn't resolved yet — buffer the delta; the
        // resolver flushes it once the handle lands.
        gs.pendingDelta = docDelta;
      } else {
        // Step 5e — SAB hot path. Fire-and-forget; the worker drains
        // the SAB at ~125 Hz and emits `gestureSnapLines` notifies
        // so the overlay still sees active guides. Falls back to
        // JSON automatically when crossOriginIsolated is false.
        void props.client
          .updateGesture(gs.handle, docDelta, gs.modifiers, "sab")
          .catch(() => {});
      }
    } else if (drag.mode === "marquee") {
      if (drag.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      const to = marqueeTo(drag, docAt(e));
      if (to) setMarqueeRect(to);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pinchUp(e) || isOther(e)) return;
    endLocked();
    const held = pointerRef.current;
    // K-1 — end a content gesture: deliver the up to the active context
    // and stop (don't run the tool/click path that would re-select).
    if (held?.content) {
      held.content = false;
      e.currentTarget.releasePointerCapture(e.pointerId);
      dispatchContentPointer(e, "up");
      closeSession("commit");
      return;
    }
    // Phase 2 — commit the gesture of the tool handler that took the press.
    const toolDrag = held?.tool ?? null;
    if (held && toolDrag?.dispatch) {
      held.tool = null;
      const wasClick = toolDrag.maxDelta <= CLICK_DRAG_THRESHOLD_PX;
      const legacyAlso = Boolean(props.legacyKeyForTool);
      // D-09 — let go while the Hand holds the drag: the drag ends where
      // its handler last heard the pointer (the pan kept that point under
      // it), so the release adds nothing the handler did not draw.
      toolDrag.dispatch.onUp(
        suspendedDrag(toolDrag) && toolDrag.last
          ? { ...toolDrag.last, maxDelta: toolDrag.maxDelta }
          : buildToolPointer(e, toolDrag.maxDelta),
      );
      // A dual tool's CLICK belongs to the legacy path (caret, click
      // run, word/line granularity). Its handler has just been told
      // the pointer went up, so it has cancelled itself, and the drag
      // state armed at pointer-down is still there to fall through on.
      if (!(wasClick && legacyAlso)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
        // A dual tool's DRAG belonged to the handler, but pointer-down
        // armed the legacy drag state too (as a "pan", for the click
        // it might have been). Left armed, every later button-less
        // move panned the view until the next press (ED-3).
        dropDrag();
        closeSession("commit");
        return;
      }
    }
    // ADR 1103 — the release of a bundle's handle drag: the bundle
    // writes its change (one undo step); nothing else runs.
    const handleDrag = held?.handle ?? null;
    if (held && handleDrag) {
      held.handle = null;
      e.currentTarget.releasePointerCapture(e.pointerId);
      handleDrag.router.up(buildToolPointer(e, handleDrag.maxDelta));
      closeSession("commit");
      return;
    }
    // Path-edit mode — hand the release to the session. Whatever it
    // did with the gesture (moved anchors, selected some, inserted
    // one) ends here; only a click on NOTHING is not its business,
    // and that one runs the ordinary click below.
    if (held?.path) {
      held.path = false;
      const pointer = buildPathEditPointer(e);
      const release =
        pointer && props.pathEdit
          ? props.pathEdit.pointerUp(pointer)
          : "consumed";
      pathEditConsumedRef.current = release === "consumed";
      if (release === "consumed") {
        if (currentDrag()) {
          e.currentTarget.releasePointerCapture(e.pointerId);
          dropDrag();
        }
        closeSession("commit");
        return;
      }
    } else {
      pathEditConsumedRef.current = false;
    }
    const drag = currentDrag();
    if (!drag) {
      closeSession("commit");
      return;
    }
    e.currentTarget.releasePointerCapture(e.pointerId);
    dropDrag();
    // Modifier state can change between down and up (user lifts
    // Shift before releasing). Take whichever was held at either
    // edge — matches industry convention.
    const modifiers: PointerModifiers = {
      shift: drag.modifiers.shift || e.shiftKey,
      cmd: drag.modifiers.cmd || e.metaKey || e.ctrlKey,
    };
    // Click vs drag: if the pointer barely moved, treat it as a
    // click and route through the worker's hit-tester. If a
    // gesture was started at pointerdown (and never moved past the
    // threshold), cancel it so the worker doesn't hold a stale
    // handle.
    if (drag.maxDelta <= CLICK_DRAG_THRESHOLD_PX) {
      // A click: the press settles; what it selects is answered later.
      if (drag.press) drag.press.clicked = true;
      closeSession("commit");
      setMarqueeRect(null);
      if (drag.mode === "gesture" && drag.gestureState) {
        const stale = drag.gestureState.handle;
        if (stale !== null) {
          void props.client.cancelGesture(stale).catch(() => {});
        }
      }
      // Concept 1 — Zoom tool: a click zooms in around the pointer
      // (Alt-click zooms out) instead of hit-testing.
      if (props.zoomClick) {
        const rect = e.currentTarget.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const factor = e.altKey ? 1 / ZOOM_STEP : ZOOM_STEP;
        // About the clicked point; the same formula at any view rotation.
        // One zoom range for every input (ADR 1211): the camera context's.
        props.onCameraChange(zoomAt(props.camera, cx, cy, factor));
        return;
      }
      // GT-5 — the Hand (and its Space spring-load) only pans: a click
      // with it selects nothing, as in InDesign.
      // A click on a handle keeps the selection it belongs to.
      if (props.forcePan || drag.onHandle || !props.onHit) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      // W2.11 — multi-click granularity (SEL-05). Track the click
      // run so the 2nd consecutive click on the same point selects a
      // word and the 3rd selects the line. Native `detail` is
      // unreliable for the 3rd click, so we count ourselves.
      const clickCount = bumpClickRun(clickRunRef.current, cx, cy, e.timeStamp);
      const isText = (props.activeTool ?? "select") === "text";
      const [docX, docY] = docAt(e);
      const on = findContainingPage(rects, props.pageIds, docX, docY);
      const nearest = on ?? nearestPage(rects, props.pageIds, docX, docY);
      if (nearest) {
        const [pageId, pageRect] = nearest;
        const docPoint: [number, number] = [
          docX - pageRect.x,
          docY - pageRect.y,
        ];
        const filter = isText ? "text" : "any";
        // IC3 — the click's answer applies only if no newer press, document
        // or context came first (UXI-T57, UXI-T59).
        const token = interactions.token("hit-test");
        // A promise chain, not a try: the compiler does not lower
        // conditionals inside a try (ADR 229).
        const resolveHit = async () => {
          const reply = await props.client.send({
            kind: "hitTest",
            payload: { pageId, docPoint, filter },
          });
          if (!stillCurrent(token)) return;
          if (reply.kind !== "hitResult") return;
          const hit = reply.payload;
          // C-4 — owned-content interception: a Type-tool click on
          // a metadata-claimed frame (a lowered sheet table, a web
          // frame) enters the OWNING plugin's modal context instead
          // of raw text editing — manual edits must not corrupt
          // content a plugin compiles. Object-type lane only; an
          // empty objectType registry early-outs, so documents
          // without plugins pay nothing.
          if (isText && hit.element) {
            if (!stillCurrent(token)) return;
            const owned = await tryEnterOwnedContent({
              element: hit.element,
              groupChain: [],
              // W-19 — the click is the entering point.
              pageId,
              pagePoint: docPoint,
            });
            if (owned) return;
          }
          // Text tool, 2nd/3rd click on a story offset → granular
          // selection (word / paragraph) instead of placing a caret, in a
          // table cell in the cell's own text.
          const place = textPlaceOf(hit);
          if (isText && clickCount >= 2 && place) {
            await applyTextGranularity(
              props.client,
              place.storyId,
              place.offset,
              clickCount,
              (sel) => {
                if (stillCurrent(token)) setContentSelection(sel);
              },
              place.cell,
            );
            return;
          }
          if (!stillCurrent(token)) return;
          // The empty pasteboard is no page's.
          const empty = !on && !hit.element && !hit.storyId;
          props.onHit?.(empty ? null : { pageId, docPoint, hit }, modifiers);
        };
        void resolveHit().catch((err: unknown) => {
          console.warn("hitTest failed:", err);
        });
      } else {
        props.onHit?.(null, modifiers);
      }
      return;
    }
    // Drag committed. Pan needs no commit work; marquee hands the
    // final rect to the caller; gesture commits via the worker.
    if (drag.mode === "press" && drag.press) {
      // Released before the press's hit test answered: finish it then.
      drag.press.alt = e.altKey;
      drag.press.releaseDoc = docAt(e);
      drag.pressSession = releaseSession(() => {
        drag.press = undefined;
        const gs = drag.gestureState;
        if (!gs) return;
        gs.release = undefined;
        if (gs.handle !== null) {
          void props.client.cancelGesture(gs.handle).catch(() => {});
        }
      });
      finishPress(drag);
    } else if (drag.mode === "marquee") {
      if (marqueeRect && props.onMarquee) {
        props.onMarquee(
          marqueeRect.pageId,
          marqueeRect.rect,
          modifiers,
          marqueeRect.mode,
        );
      }
      setMarqueeRect(null);
      closeSession("commit");
    } else if (drag.mode === "gesture" && drag.gestureState) {
      const gs = drag.gestureState;
      const handle = gs.handle;
      // The pointer is let go; the commit is still to land. Ended from
      // outside before it does, the gesture is cancelled instead.
      gs.session = releaseSession(() => {
        gs.release = undefined;
        if (gs.handle !== null) {
          void props.client.cancelGesture(gs.handle).catch(() => {});
        }
      });
      if (handle === null) {
        // Begin hasn't resolved (a fast drag, or one Alt re-began):
        // the resolver commits once the handle lands.
        gs.release = "commit";
      } else {
        const session = gs.session;
        void props.client
          .commitGesture(handle)
          .then(() => finishCommitted(gs, session))
          .catch(() => finishSession(session, "abort", "commit failed"));
      }
    } else {
      closeSession("commit");
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    // An active edit context that scrolls its own content (a sheet's
    // in-frame grid window) takes a plain wheel over its frame; the
    // canvas pans only when it declines. Cmd/Ctrl wheel stays zoom.
    const onContentWheel = editContextStack?.activeContribution?.onContentWheel;
    if (onContentWheel && !e.ctrlKey && !e.metaKey) {
      const at = activeContentPointAt(e.currentTarget, e.clientX, e.clientY);
      if (at) {
        const toPx = wheelUnit(e.deltaMode, rect.height);
        const scale = props.camera.scale > 0 ? props.camera.scale : 1;
        const taken = onContentWheel({
          contentPoint: at.content,
          elementId: at.elementId,
          delta: [(e.deltaX * toPx) / scale, (e.deltaY * toPx) / scale],
          modifiers: {
            shift: e.shiftKey,
            alt: e.altKey,
            cmd: e.metaKey,
            ctrl: e.ctrlKey,
          },
        });
        if (taken) return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const factor = wheelZoom(e.deltaY * wheelUnit(e.deltaMode, rect.height));
      props.onCameraChange(zoomAt(props.camera, cx, cy, factor));
    } else {
      // Shift+wheel is the horizontal scroll (F-33): a mouse wheel reports
      // only deltaY, so with Shift held and no deltaX of its own the
      // vertical delta pans sideways. A device that already sends deltaX
      // (a trackpad, macOS's own Shift mapping) keeps its deltas.
      const sideways = e.shiftKey && e.deltaX === 0;
      const dx = sideways ? e.deltaY : e.deltaX;
      const dy = sideways ? 0 : e.deltaY;
      props.onCameraChange({
        scale: props.camera.scale,
        tx: props.camera.tx - dx,
        ty: props.camera.ty - dy,
      });
    }
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Path-edit mode — a double-click whose second click the session
    // took (on an anchor it converts corner ↔ smooth) is not ALSO a
    // request to enter whatever lies under that anchor.
    if (props.pathEdit && pathEditConsumedRef.current) return;
    // Nor is one on a handle.
    if (readHandleAttr(e.target)) return;
    const [docX, docY] = docAt(e);
    const nearest = nearestPage(rects, props.pageIds, docX, docY);
    if (!nearest) return;
    const [pageId, pageRect] = nearest;
    const pagePoint: [number, number] = [docX - pageRect.x, docY - pageRect.y];
    // W2.11 — with the Type tool, double-/triple-click is text
    // granularity (handled in onPointerUp's click branch); skip the
    // group-descent path so the two don't fight over the same click.
    const typeTool = (props.activeTool ?? "select") === "text";
    // IC3 — the chain's answers apply only while no newer press, document
    // or context came first.
    const token = interactions.token("double-click");
    // IC4 — the ContentContextAdapter: the canvas's one double-click path
    // is the shell's (use-edit-context-entry.tsx).
    void enterByDoubleClick({
      pageId,
      pagePoint,
      typeTool,
      activeGroup,
      ...(props.onDoubleClickGroup
        ? { descend: props.onDoubleClickGroup }
        : {}),
      isCurrent: () => stillCurrent(token),
    }).catch((err: unknown) => {
      // Same fail-quiet approach as the click hitTest.
      console.warn("doubleClick hitTest failed:", err);
    });
  };

  // The effects that read the press record come after every handler
  // that changes it (the React Compiler reads the component in order).
  useHeldEffects(heldPointer, {
    camera: props.camera,
    onCameraChange: props.onCameraChange,
    held: () => pointerRef.current !== null,
    scrolls: scrollsAtEdge,
    move: onMove,
  });

  /** Does the press holding the pointer drive a worker gesture? */
  const holdsGesture = useEffectEvent(() =>
    Boolean(pointerRef.current?.drag?.gestureState),
  );

  // Step 5e — subscribe to out-of-band snap-line notifications. The
  // SAB-mode `updateGesture` path doesn't await a reply, so the worker
  // surfaces snap guides via an unsolicited `gestureSnapLines` after
  // each drain. Empty `snapLines` is meaningful (gesture left a
  // previously-snapped axis); the overlay clears stale guides on it.
  useEffect(() => {
    return props.client.subscribe((msg) => {
      if (msg.kind === "gestureSnapLines") {
        // OverlayRevisionAdapter (IC4): snap lines are the gesture's; a late
        // notify after the gesture ended draws nothing (`UXI-SNP-006`).
        const lines = msg.payload.snapLines;
        if (lines.length > 0 && !holdsGesture()) return;
        setSnapLines(lines);
      } else if (
        msg.kind === "warning" &&
        msg.payload.kind === "canvasNeeded"
      ) {
        transferredRef.current = false;
        setCanvasGeneration((g) => g + 1);
      }
    });
  }, [props.client, setSnapLines]);

  // Unmount ends the session the canvas holds (§7.2): its engine gesture
  // is cancelled, not left open for the next canvas to trip over.
  const cancelHeldSession = useEffectEvent(() => {
    const s = pointerRef.current?.session;
    if (s) interactions.cancel(s, "unmount");
  });
  useEffect(() => {
    return () => cancelHeldSession();
  }, []);

  // Escape on the canvas's own gesture is the Escape arbiter's gesture tier
  // (editor ADR 1207, §12.1 case 3): one press, one resolution — it never
  // also climbs a group or clears the selection. A pan, a content gesture
  // and path edit (its own transient handler) are not cancelled here.
  const arbiter = useEscapeArbiter();
  const escapeTakes = useEffectEvent(() => {
    const kind = pointerRef.current?.session?.kind;
    return (
      kind === "tool" ||
      kind === "type" ||
      kind === "press" ||
      kind === "marquee" ||
      kind === "gesture" ||
      kind === "bundle-handle"
    );
  });
  const escapeResolves = useEffectEvent(() => escapeSession());
  useEffect(() => {
    return arbiter.register({
      id: "paged.canvas.gesture",
      tier: "gesture",
      isActive: () => escapeTakes(),
      resolve: () => {
        escapeResolves();
      },
    });
  }, [arbiter]);

  // D-09 — Space let go over a suspended drag: the tool has it back now,
  // not at the next move, and the closed hand goes with the Hand.
  const toolInHand = props.toolGesture?.toolId;
  const resumeIfBack = useEffectEvent(() => {
    const held = pointerRef.current;
    const drag = held?.tool;
    if (held && drag?.pan && !suspendedDrag(drag)) resumeSuspended(held, drag);
  });
  useEffect(() => {
    resumeIfBack();
  }, [toolInHand]);

  // IC9 — the cursor contract: the controller writes the host's cursor;
  // the tool's cursor is its bottom layer (a new tool drops the old one's
  // hover), and the session and modifier layers end with their session.
  useEffect(() => {
    cursors.attach(wrapperRef.current);
    return () => cursors.attach(null);
  }, [cursors]);
  useEffect(() => {
    cursors.set("hover", null);
    cursors.set("tool", props.cursor ?? null);
  }, [cursors, props.cursor]);
  useEffect(
    () =>
      interactions.subscribe(() => {
        const open = interactions.snapshot().openIds;
        const id = sessionCursorRef.current;
        if (id !== null && !open.includes(id)) {
          sessionCursorRef.current = null;
          cursors.set("session", null);
        }
        if (open.length === 0) cursors.set("modifier", null);
      }),
    [interactions, cursors],
  );

  return (
    <div
      ref={wrapperRef}
      // B-08 — the Playwright pressure/tilt plumbing spec targets this
      // host to dispatch a synthetic stylus pointer event and read
      // `__canvasPointer`.
      data-testid="viewport-canvas-host"
      // Phase 3 — the active tool's base cursor overrides the default
      // pan affordance; the gesture handler may refine it per position.
      style={wrapperStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onWheel={onWheel}
      onDoubleClick={onDoubleClick}
    >
      {/* data-paged-canvas: a stable selector for the document canvas (specs use it). */}
      <canvas
        key={canvasGeneration}
        ref={canvasRef}
        style={canvasStyle}
        data-paged-canvas=""
      />
      <OverlayHost
        camera={props.camera}
        pageIds={props.pageIds}
        pageRects={rects}
        width={hostSize.width}
        height={hostSize.height}
      />
      {/* Editor ADR 281 — a bundle's live editing surface over the
          active frame (extensions ADR 334). */}
      <FrameSurfaceHost
        camera={props.camera}
        pageIds={props.pageIds}
        pageRects={rects}
        elementGeometry={props.elementGeometry}
        hostRef={wrapperRef}
        hostSize={hostSize}
        passThrough={props.toolSharedAcrossContexts}
      />
      {readout.element}
      {/* F-36 — where typed and composed text arrives while a caret is
          in a story (ADR 234). */}
      <TextInputSurface
        camera={props.camera}
        pageIds={props.pageIds}
        pageRects={rects}
      />
      {/* F-21 — the developer readout (renderer, fps, cache, camera, frame
          ids) is a diagnostic: `?debug=hud` shows it. Users read zoom and
          page from the shelf and the status bar. */}
      {debugFlag("hud") && (
        <ViewportHud
          camera={props.camera}
          pageCount={props.pageIds.length}
          pageIds={props.pageIds}
          pageRects={rects}
          selection={props.selection ?? null}
          fps={props.fps ?? 0}
          gpuActive={props.gpuActive ?? null}
          anchorCount={
            props.resolution
              ? Object.keys(props.resolution.numbering).length
              : 0
          }
          footnoteCount={props.resolution?.footnoteCount ?? 0}
          runningHeaders={props.resolution?.runningHeaders ?? []}
          layoutCacheStats={props.layoutCacheStats ?? null}
          viewportSize={[hostSize.width, hostSize.height]}
        />
      )}
    </div>
  );
}
