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

// The viewport canvas's props, and the records its pointer path keeps for
// the press that holds the pointer.

import type {
  Camera,
  CanvasClient,
  ElementGeometryItem,
  ElementId,
  GestureHandle,
  GestureModifiers,
  GesturePressResult,
  GestureType,
  LayoutCacheStats,
  PageId,
  PressTarget,
  ResizeHandle,
  ResolutionResult,
} from "@paged-media/client";
import type { HostHandleRouter } from "@paged-media/plugin-api";
import type {
  CanvasPointerEvent,
  InteractionSession,
  PathEditSession,
  SelectionState,
} from "@paged-media/shell";

import type { Pinch } from "../pinch";
import type { PressRouteKind } from "../press-route";

export interface PointerModifiers {
  /** Shift held → add to selection. */
  shift: boolean;
  /** Cmd (macOS) or Ctrl (other) held → toggle. */
  cmd: boolean;
}

/** The effective tool's gesture dispatch (`ViewportCanvasProps.toolGesture`). */
export interface ToolGestureProp {
  onDown: (e: CanvasPointerEvent) => void;
  onMove: (e: CanvasPointerEvent) => void;
  onUp: (e: CanvasPointerEvent) => void;
  /** Abort the in-flight tool gesture WITHOUT committing — pointer-
   *  capture loss / window blur (INV-8). `onUp` commits; this rolls
   *  back. */
  onCancel: () => void;
  /** D-09 — does the handler in hand suspend its drag losslessly? Asked
   *  at the press (the session's `suspendable`). */
  suspendsLosslessly?: () => boolean;
  /** Per-position cursor refinement from the handler's `cursorAt`. */
  hoverCursor?: (e: CanvasPointerEvent) => string | undefined;
  /** The effective tool's id (the session's owner and trace). */
  toolId?: string;
}

export interface ViewportCanvasProps {
  client: CanvasClient;
  /** The loaded document's id (`DocumentHandle.docId`). The view fits
   *  the document when this changes — a document was opened — and is
   *  left alone when only its page list changes. */
  docId: string;
  pageIds: ReadonlyArray<PageId>;
  pageSizesPt: ReadonlyArray<readonly [number, number]>;
  /** Engine ADR 1011 — each page's top-left on the canvas, pt (absent:
   *  the pages stack). */
  pageOriginsPt?: ReadonlyArray<readonly [number, number]>;
  camera: Camera;
  onCameraChange: (cam: Camera) => void;
  /** The viewport was resized (`from` → `to`, CSS px): a dock opened,
   *  closed or was dragged, or the window changed. The camera context
   *  keeps the document point at the centre (UXI-CAM-003). */
  onViewportResize?: (
    from: readonly [number, number],
    to: readonly [number, number],
  ) => void;
  /** Called when the user clicks (not drags) on a page, and when a
   *  press-drag on an unselected item selects it before moving it
   *  (F-26). With the Selection tool it resolves to the selection the
   *  hit made (the item, or the group it belongs to), which that drag
   *  then moves. */
  onHit?: (
    selection: SelectionState | null,
    modifiers?: PointerModifiers,
  ) => Promise<ReadonlyArray<ElementId> | null> | void;
  /** IC5 (engine ADR 1303) — a plain Selection-tool press off the
   *  selection asks the engine once: the hit, the selection it makes
   *  (`target`: the outermost group, the leaf, or a member of the entered
   *  group) and the move begun from the press point, in one round trip.
   *  `onSelected` mirrors the selection it made. Absent: the press asks
   *  for its hit, then selects, then begins (`onHit`). */
  pressAt?: {
    target: PressTarget;
    onSelected: (
      result: GesturePressResult,
      pageId: PageId,
      pagePoint: [number, number],
    ) => void;
  } | null;
  /** Phase A — called when the user finishes a marquee drag with the
   * select tool. Payload is page-local `[top, left, bottom, right]`. */
  onMarquee?: (
    pageId: PageId,
    rect: [number, number, number, number],
    modifiers?: PointerModifiers,
    /** D-01 — drawn left to right it contains, right to left it
     *  intersects. */
    mode?: "contain" | "intersect",
  ) => void;
  /** Current selection; used by the overlay to highlight the hit point + page. */
  selection?: SelectionState | null;
  /** Main-thread FPS, sampled via rAF. Shown in the HUD. */
  fps?: number;
  /** Whether the worker successfully initialised WebGPU. `null` while undetermined. */
  gpuActive?: boolean | null;
  /** Tier 3 resolution result — anchor table + per-anchor page numbers. */
  resolution?: ResolutionResult | null;
  /** Phase 4 Step 2 — last rebuild's layout-cache stats; HUD badge. */
  layoutCacheStats?: LayoutCacheStats | null;
  /** Phase A — active tool. Default is `select`; `text` falls back to
   * the existing caret/typing pathway. */
  activeTool?: "select" | "text";
  /** Phase A — currently-selected element ids (worker-mirrored). */
  elementSelection?: ReadonlyArray<ElementId>;
  /** Phase A — geometry per selected id for the overlay chrome. */
  elementGeometry?: ReadonlyArray<ElementGeometryItem>;
  /** An Alt-drag's copies were made: the engine has selected them (engine
   *  ADR 1518), and the caller follows. */
  onDuplicated?: () => void;
  /** Phase H / Track L — called when the user double-clicks a frame
   * whose hit is nested inside a group. `groupId` is the outermost
   * containing group (group_chain[0]); `hitElement` is the leaf the
   * user actually clicked on. Phase H used this to expand the group
   * to its leaves; Track L uses it to ENTER the group (set
   * `activeGroup = groupId`) and select the hit leaf scoped within. */
  onDoubleClickGroup?: (
    groupId: string,
    hitElement: ElementId | null,
    /** The hit's group chain, outermost first (what Escape climbs). */
    groupChain?: readonly string[],
  ) => void;
  /** Phase 2 (Concept 1) — when set, the effective tool carries a
   * gesture handler; ViewportCanvas resolves each pointer event to
   * document coordinates and routes it here, bypassing the
   * select/text / pan / marquee path. Null (the default) for
   * select/text, so the proven legacy path runs untouched. */
  /** Set when the ACTIVE tool declares a `legacyKey` as well as a
   *  gesture — i.e. its click and its drag are different halves of one
   *  tool (the Type tool: click places a caret, drag pulls out a text
   *  frame). Drives the dual dispatch in onPointerDown/onPointerUp. */
  legacyKeyForTool?: string | null;
  toolGesture?: ToolGestureProp | null;
  /** Editor ADR 311 — the tool in hand works on the frame an edit context
   *  was entered on (Free Transform): a press over that frame goes to the
   *  tool, not to the context's content pointer. */
  toolSharedAcrossContexts?: boolean;
  /** Phase 3 — CSS cursor for the active tool. Overrides the default
   * pan affordance when set. */
  cursor?: string;
  /** Path-edit mode's live session, or null outside it. While set,
   * every primary-button press on the canvas is the path's: the session
   * decides what it landed on (an anchor, a handle, a segment, nothing)
   * and what the drag does. Only a CLICK on nothing comes back, to run
   * the ordinary select-what-is-here path. */
  pathEdit?: PathEditSession | null;
  /** Concept 1 — the Hand tool (incl. the Space spring-load): every
   * primary-button drag pans, reusing the proven pan machinery. */
  forcePan?: boolean;
  /** A filler or a viewer (editor ADR 294): a one-finger touch drag pans
   *  the page instead of moving or marqueeing, and a tap still selects. */
  touchPans?: boolean;
  /** Concept 1 — the Zoom tool (incl. Cmd+Space): a click zooms in
   * around the pointer; Alt-click zooms out. */
  zoomClick?: boolean;
}

/** The legacy path's drag: a pan, a marquee, a press waiting for its hit,
 *  or a worker gesture. */
export interface DragState {
  /** `pan` is camera-translate; `marquee` is the element-selection rect
   *  drag; `gesture` is an in-flight worker gesture (translate, resize,
   *  …); `press` waits for its hit test. Click-vs-drag uses `maxDelta`. */
  mode: "pan" | "marquee" | "gesture" | "press";
  startCam: Camera;
  /** Anchor in doc-space pt (already camera-inverted) — used so the
   *  pointer→doc delta survives mid-gesture camera changes. */
  startDoc: [number, number];
  startPointer: [number, number];
  /** Largest pointer-delta seen during this gesture, in CSS px. */
  maxDelta: number;
  /** Modifier state captured at pointerdown. */
  modifiers: PointerModifiers;
  /** The marquee's anchor and page; `null` when the pointer started
   *  outside any page. */
  marqueeAnchor: {
    pageId: PageId;
    pageX: number;
    pageY: number;
  } | null;
  /** Gesture-mode bookkeeping. */
  gestureState?: GestureState;
  /** The press took a resize or rotate handle: let go without a drag, it is
   *  no click on what lies behind it. */
  onHandle?: boolean;
  /** `press` mode: a Selection-tool press off the selection, waiting for
   *  its hit test to say whether the drag moves an item or draws a
   *  marquee. */
  press?: PressState;
  /** A press released before its hit test answered: its session, ended
   *  once the press is finished. */
  pressSession?: InteractionSession | null;
}

/** The press that holds the pointer (IC4): its session, the route it took
 *  (`routePress`), and what that route keeps. */
export interface PointerRecord {
  session: InteractionSession | null;
  route: PressRouteKind;
  /** A registered tool's drag (the `tool` route, and the `type` route
   *  until its release). */
  tool: ToolDrag | null;
  /** A bundle's handle drag (extensions ADR 1103). */
  handle: {
    router: HostHandleRouter;
    startPointer: [number, number];
    maxDelta: number;
  } | null;
  /** Path edit owns the press until its release. */
  path: boolean;
  /** The active edit context's content gesture (K-1). */
  content: boolean;
  /** The legacy path's drag (and path edit's inert one). */
  drag: DragState | null;
  /** The pinch (editor ADR 294). */
  pinch: Pinch | null;
}

/** A registered tool's drag, as the canvas keeps it for the press. */
export interface ToolDrag {
  startPointer: [number, number];
  maxDelta: number;
  /** The dispatch that took the press: its moves, its release and its
   *  cancel go there, while its tool is in hand or a spring-load has
   *  suspended it (D-09). Null for a Type-tool press with no handler. */
  dispatch: ToolGestureProp | null;
  /** The last pointer the handler heard, and where it was on screen: a
   *  pan while the handler is suspended keeps that document point under
   *  the pointer, and a release while it is suspended ends the drag
   *  there. */
  last: CanvasPointerEvent | null;
  lastClient: [number, number];
  /** The pan while the handler is suspended under the Hand (D-09): the
   *  camera and the screen point it started from. */
  pan: { startCam: Camera; startPointer: [number, number] } | null;
}

/** A worker gesture in flight (Phase B). `handle` is `null` until the
 *  worker confirms the begin. */
/** F-26 — a Selection-tool press off the selection, in the space of
 *  the page under it. */
export interface PressState {
  pageId: PageId;
  pagePoint: [number, number];
  /** The hit test's answer: `undefined` while it is out, `null` for
   *  nothing (the drag is a marquee), the hit for an item (the drag
   *  selects and moves it). */
  hit: SelectionState["hit"] | null | undefined;
  /** Set when the pointer went up past the threshold before the hit
   *  test answered: the release point, document pt. */
  releaseDoc: [number, number] | null;
  /** Alt (Option) as the pointer last reported it. */
  alt: boolean;
  /** IC5 — the press asked the engine in one call (`pressAt`). */
  atomic?: boolean;
  /** The pointer's last document point while the answer was out. */
  lastDoc?: [number, number];
  /** Let go as a click before the answer: the press only selects. */
  clicked?: boolean;
}

export interface GestureState {
  handle: GestureHandle | null;
  /** The released gesture's session, while its commit is in flight. */
  session?: InteractionSession | null;
  pendingDelta: [number, number];
  target: ElementId[];
  spec: GestureType;
  /** The latest pointer sample's modifiers. */
  modifiers: GestureModifiers;
  /** A handle drag that scales: the points its pivot can be. */
  scale?: HandleScale;
  /** The pointer went up before the begin was confirmed: commit when it is. */
  release?: "commit";
  /** A rotation: the centre it turns about, document pt (the readout). */
  pivot?: [number, number];
  /** A handle drag's handle (a scale names it nowhere else). */
  handleName?: ResizeHandle;
  /** Editor ADR 1240, amendment 1 — the targets' geometry before the
   *  gesture moved anything, read only while committed sessions are
   *  observed: undefined not read, null being read. */
  before?: ElementGeometryItem[] | null;
  /** …and a move's scene items before it began (an Alt copy's). */
  sceneBefore?: Promise<ReadonlySet<string> | null>;
}

export type Pt = [number, number];
export type Affine = readonly [number, number, number, number, number, number];

/**
 * A handle drag that scales (a group, a multi-selection, Cmd on a
 * frame), in the space of the page its box is drawn on. The engine
 * scales each axis by the ratio of the pointer's and the anchor's
 * offsets from the pivot, about a pivot fixed when the gesture begins.
 * The anchor is the grabbed handle itself, so it follows the pointer
 * exactly; the pivot is the opposite handle, which stays put, or the
 * centre with Alt/Option — InDesign's rule. On a side handle the pivot
 * shares the anchor's other coordinate, so that axis scales by 1.
 */
export interface HandleScale {
  pageId: PageId;
  grabbed: Pt;
  opposite: Pt;
  centre: Pt;
  alt: boolean;
}
