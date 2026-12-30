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
  useContext,
  useMemo,
  useSyncExternalStore,
  type PropsWithChildren,
} from "react";

import {
  IDENTITY_CAMERA,
  type Camera,
  type CanvasClient,
} from "@paged-media/client";

import { interactionCoordinatorOf } from "../interaction/coordinator";
import { useCanvasClient } from "./canvas-client-context";
import {
  createStateStore,
  documentState,
  useDocumentScope,
  useDocumentState,
  type StateStore,
} from "./document-state";
import {
  documentScoped,
  isActiveDocumentScope,
  scoped,
  type EditorScope,
} from "./editor-scope";
import {
  createNavigationHistory,
  type NavigationHistory,
  type NavigationHistoryState,
} from "./navigation-history";
import { clampCamera } from "./zoom-range";

export type ViewportSize = readonly [number, number];

interface CameraContextValue {
  camera: Camera;
  setCamera: (cam: Camera) => void;
  viewportSize: ViewportSize;
  setViewportSize: (size: ViewportSize) => void;
  /** The viewport was resized from `from` to `to` (a dock opened, closed
   *  or was dragged; the window changed): keep the document point at its
   *  centre where it was (UXI-CAM-003, UXI-PNL-007). The canvas's
   *  ResizeObserver calls it. */
  anchorViewportResize: (from: ViewportSize, to: ViewportSize) => void;
  /** The camera last written, at once: a frame of a tween or a wheel
   *  step that React has not rendered yet included. What a navigation
   *  records as the place it left, and where a tween starts from. */
  peekCamera: () => Camera;
  /** The viewport's size as last measured, at once: a resize React has
   *  not rendered yet included. What a fit computed after an await reads,
   *  rather than the size a closure held when it was made. */
  peekViewportSize: () => ViewportSize;
  /** Counts the camera's writes by someone who takes it. A tween compares
   *  it with the count after its own last frame: a write in between was
   *  someone else's (a wheel, a pan, another command), who now owns the
   *  camera, and the tween stops rather than tug the view back
   *  (UXI-CAM-004). A resize anchor does not count: see `anchorShift`. */
  cameraRevision: () => number;
  /** The resize anchors' translations so far, summed. A resize moves the
   *  view, it does not take the camera: a tween in flight moves its whole
   *  path (where it started and where it is going) by the shift since it
   *  began, and carries on (UXI-CAM-003 with UXI-CAM-004). A page jump
   *  that met the chrome coming back used to stop half way, where the
   *  anchor's write found it. */
  anchorShift: () => readonly [number, number];
  /** This document's Back / Forward places (`navigation-history.ts`). */
  navigation: NavigationHistory;
}

/**
 * `cam` for a viewport resized from `from` to `to` with the document point
 * at the viewport's centre kept there: a translation by half the change,
 * the same at any zoom and any view rotation. No fit, no zoom: a dock that
 * opens or a window that narrows never re-fits the document. Unchanged for
 * an unmeasured or collapsed (hidden) size on either side.
 */
export function cameraKeepingCentre(
  cam: Camera,
  from: ViewportSize,
  to: ViewportSize,
): Camera {
  if (!(from[0] > 0 && from[1] > 0 && to[0] > 0 && to[1] > 0)) return cam;
  const dx = (to[0] - from[0]) / 2;
  const dy = (to[1] - from[1]) / 2;
  if (dx === 0 && dy === 0) return cam;
  return { ...cam, tx: cam.tx + dx, ty: cam.ty + dy };
}

/** The measured size of the canvas, per editor: every document is shown in
 *  the one viewport. */
const VIEWPORT = scoped("cameraViewport", () =>
  createStateStore<ViewportSize>([0, 0]),
);

/** One open document's view (editor ADR 1250, rows 20 and 21). */
interface DocumentCamera {
  readonly camera: StateStore<Camera>;
  readonly navigation: NavigationHistory;
  /** Writes by someone who takes the camera, counted. */
  revision: number;
  /** The resize anchors' translations, summed. */
  shift: readonly [number, number];
  /** The viewport this view was last shown in. */
  seen: ViewportSize;
  /** The document the view was fitted for when it opened, so a switch back
   *  to it keeps the view it had. */
  fittedFor: string | null;
  /** The `revision` that fit left; still the current one while nobody has
   *  taken the camera since. */
  openedAt: number | null;
}

const CAMERA_STATE = documentState<Camera>("camera", () => IDENTITY_CAMERA);

const CAMERA = documentScoped("documentCamera", (scope): DocumentCamera => ({
  camera: scope.get(CAMERA_STATE),
  navigation: createNavigationHistory(),
  revision: 0,
  shift: [0, 0],
  seen: [0, 0],
  fittedFor: null,
  openedAt: null,
}));

/** Should the document `docId` of `scope` be fitted as it opens? True the
 *  first time it is asked, never when the view comes back to it. */
export function takeFirstFit(scope: EditorScope, docId: string): boolean {
  const view = scope.get(CAMERA);
  if (view.fittedFor === docId) return false;
  view.fittedFor = docId;
  return true;
}

/** The camera shows the view `scope`'s document opens in: note it. */
export function noteOpeningView(scope: EditorScope): void {
  const view = scope.get(CAMERA);
  view.openedAt = view.revision;
}

/** Is `scope`'s document still in the view it opened in? A phone's form
 *  takes its height from the canvas once it is there; the page is fitted
 *  again then, as long as nobody has moved the view. */
export function inOpeningView(scope: EditorScope): boolean {
  const view = scope.get(CAMERA);
  return view.openedAt !== null && view.openedAt === view.revision;
}

/** Write the camera of `scope`'s document. The buffer the render worker
 *  reads is one for all documents, so only the document on screen writes
 *  it: a tween or a fit that ends after a switch moves its own document's
 *  view, seen when that document is shown again. */
function writeDocumentCamera(
  scope: EditorScope,
  client: Pick<CanvasClient, "setCamera">,
  requested: Camera,
  takesCamera: boolean,
): void {
  const view = scope.get(CAMERA);
  const size = scope.get(VIEWPORT).get();
  // v77 (editor ADR 287) — a camera written without a rotation keeps the
  // view's: a pan or a zoom about a point is the same formula at any
  // rotation, so the writers that never heard of Rotate View stay right.
  const rotation = requested.rotation ?? view.camera.get().rotation ?? 0;
  const cam = { ...clampCamera(requested, size), rotation };
  if (takesCamera) view.revision += 1;
  view.camera.set(cam);
  if (!isActiveDocumentScope(scope)) return;
  view.seen = size;
  client.setCamera(cam);
  interactionCoordinatorOf(scope).cameraChanged();
}

/** Keep the document point at the viewport's centre from a size to another
 *  (a resize anchor: it moves the view, nobody takes the camera). */
function anchorDocumentCamera(
  scope: EditorScope,
  client: Pick<CanvasClient, "setCamera">,
  from: ViewportSize,
  to: ViewportSize,
): void {
  const view = scope.get(CAMERA);
  const cam = view.camera.get();
  const next = cameraKeepingCentre(cam, from, to);
  if (next === cam) return;
  const [sx, sy] = view.shift;
  view.shift = [sx + next.tx - cam.tx, sy + next.ty - cam.ty];
  writeDocumentCamera(scope, client, next, false);
}

/** Show the view `scope`'s document was left in: its camera goes to the
 *  render worker's buffer, kept about the same centre when the viewport
 *  was resized meanwhile. Called as the document becomes the active one. */
export function showDocumentCamera(
  scope: EditorScope,
  client: Pick<CanvasClient, "setCamera">,
): void {
  const view = scope.get(CAMERA);
  const size = scope.get(VIEWPORT).get();
  anchorDocumentCamera(scope, client, view.seen, size);
  view.seen = size;
  client.setCamera(view.camera.get());
  interactionCoordinatorOf(scope).cameraChanged();
}

/** The camera's doors for `scope`'s document, the same functions for as
 *  long as it is on screen. Made outside the component: in one, the React
 *  Compiler keeps `() => view.revision` by the revision it read, and the
 *  doors were new after every write (a running jump took that for another
 *  document and ended). */
function cameraDoors(
  scope: EditorScope,
  client: Pick<CanvasClient, "setCamera">,
) {
  const view = scope.get(CAMERA);
  const viewport = scope.get(VIEWPORT);
  return {
    setCamera: (requested: Camera) =>
      writeDocumentCamera(scope, client, requested, true),
    anchorViewportResize: (from: ViewportSize, to: ViewportSize) =>
      anchorDocumentCamera(scope, client, from, to),
    peekCamera: () => view.camera.get(),
    peekViewportSize: () => viewport.get(),
    cameraRevision: () => view.revision,
    anchorShift: () => view.shift,
    navigation: view.navigation,
  };
}

const Context = createContext<CameraContextValue | null>(null);

/**
 * Draws the viewport camera (scale + translation) of the document on
 * screen and the measured size of its host element. `setCamera` writes
 * through to the client's SAB so the worker sees the new transform on its
 * next frame; the store mirrors the value so the viewport's CSS transform
 * re-renders in the same tick. Every write is held inside the one zoom
 * range (`zoom-range.ts`, ADR 246).
 */
export function CameraProvider({ children }: PropsWithChildren) {
  const client = useCanvasClient();
  const scope = useDocumentScope();
  const [camera] = useDocumentState(scope, CAMERA_STATE);
  const [viewportSize, setViewportSize] = useDocumentState(scope, VIEWPORT);

  // eslint-disable-next-line no-restricted-syntax -- its members are effect dependencies of their consumers (ADR 229)
  const doors = useMemo(() => cameraDoors(scope, client), [scope, client]);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<CameraContextValue>(
    () => ({ camera, viewportSize, setViewportSize, ...doors }),
    [camera, viewportSize, setViewportSize, doors],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The camera, or null outside a CameraProvider (a surface that may
 *  render without a canvas, such as a Settings page in a test). */
export function useOptionalCamera(): CameraContextValue | null {
  return useContext(Context);
}

export function useCamera(): CameraContextValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useCamera called outside CameraProvider");
  }
  return ctx;
}

/** How many places Back and Forward hold in this editor, re-rendering
 *  when it changes (the Back / Forward buttons' enabled state). */
export function useNavigationHistoryState(): NavigationHistoryState {
  const { navigation } = useCamera();
  return useSyncExternalStore(
    navigation.subscribe,
    navigation.state,
    navigation.state,
  );
}
