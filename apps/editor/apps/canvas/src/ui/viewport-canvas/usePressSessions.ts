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

// The session of the press that holds the pointer (editor ADR 1210): its
// record, how it is opened, handed on, ended and rolled back, the worker
// gesture a press begins, and what takes the pointer from it or ends it
// from outside: a pinch, Escape, a lost capture, a cancelled pointer.

import { useRef } from "react";

import type { GestureAnchor, GestureHandle } from "@paged-media/client";
import type {
  EndResult,
  GuardToken,
  InteractionPhase,
  InteractionSession,
  SessionSpec,
  TransformIntent,
  useCursorController,
  useInteractionCoordinator,
  useOverlaySignals,
} from "@paged-media/shell";

import {
  measureCommitted,
  measuredGesture,
  sceneItemKeys,
} from "../gesture-intent";
import { pinchCamera, startPinch } from "../pinch";
import type { PressRouteKind } from "../press-route";
import { usePointerReadout } from "./pointer-readout";
import {
  CLICK_DRAG_THRESHOLD_PX,
  gestureFailureReason,
  beginWhenFree,
  refusedAsLocked,
} from "./press-helpers";
import type { PointerSample } from "./pointer-sample";
import type {
  DragState,
  GestureState,
  PointerRecord,
  ViewportCanvasProps,
} from "./types";

/** The press session's operations, over the canvas's one pointer record. */
export function usePressSessions(
  props: ViewportCanvasProps,
  {
    interactions,
    cursors,
    pointerRef,
    rollBacksRef,
    sessionCursorRef,
    touchesRef,
    setSnapLines,
    setMarqueeRect,
  }: {
    interactions: ReturnType<typeof useInteractionCoordinator>;
    cursors: ReturnType<typeof useCursorController>;
    /** The press that holds the pointer. */
    pointerRef: React.RefObject<PointerRecord | null>;
    /** What undoes each open session, by session id. */
    rollBacksRef: React.RefObject<Map<string, (reason: string) => void>>;
    /** The session whose cursor the session layer shows. */
    sessionCursorRef: React.RefObject<string | null>;
    /** The touch points on the canvas, by pointer id. */
    touchesRef: React.RefObject<Map<number, [number, number]>>;
    setSnapLines: ReturnType<typeof useOverlaySignals>["setSnapLines"];
    setMarqueeRect: ReturnType<typeof useOverlaySignals>["setMarqueeRect"];
  },
) {
  const readout = usePointerReadout();
  /** Where a press on something locked went down, until it is let go. */
  const lockedRef = useRef<[number, number] | null>(null);
  /** The legacy path's drag of the press that holds the pointer. */
  const currentDrag = (): DragState | null => pointerRef.current?.drag ?? null;
  /** The press's drag is over; the record (and its session) may go on. */
  const dropDrag = () => {
    const p = pointerRef.current;
    if (p) p.drag = null;
  };

  /** Another press takes the pointer from one whose release never came: that
   *  one is rolled back, as from a lost capture. */
  const supersede = () => {
    const prev = pointerRef.current;
    if (!prev) return;
    pointerRef.current = null;
    if (prev.session) {
      rollBacksRef.current.delete(prev.session.id);
      interactions.end(prev.session, "abort", "superseded");
    }
    rollBackRecord(prev);
  };

  /** Does `e` come from another pointer than the one the press holds? A pen
   *  beside a mouse neither drives its drag nor ends it. */
  const isOther = (e: { pointerId: number }): boolean => {
    const id = pointerRef.current?.session?.pointerId;
    return id !== undefined && id !== e.pointerId;
  };

  /** Open the session of the press that just began (`UXI-INV-001`: one
   *  owner per pointer sequence) and its record. Ended from outside, the
   *  session rolls the record back (`rollBackRecord`). */
  const openSession = (
    e: PointerSample,
    route: PressRouteKind,
    spec: Omit<SessionSpec, "pointerId" | "pointerType" | "onAbort">,
  ): PointerRecord => {
    supersede();
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    const record: PointerRecord = {
      session: null,
      route,
      tool: null,
      handle: null,
      path: false,
      content: false,
      drag: null,
      pinch: null,
    };
    // The abort finds its roll-back by the session's id (the closure the
    // coordinator keeps holds nothing of the press itself).
    const s = interactions.begin({
      ...spec,
      pointerId,
      pointerType: e.pointerType,
      onAbort: (reason, session) => {
        const undo = rollBacksRef.current.get(session.id);
        rollBacksRef.current.delete(session.id);
        undo?.(reason);
      },
    });
    record.session = s;
    if (s)
      rollBacksRef.current.set(s.id, () =>
        abortHeld(record, target, pointerId),
      );
    pointerRef.current = record;
    return record;
  };

  /** IC9 — show `css` in the cursor's session layer for as long as
   *  `record`'s session is open (the subscription below clears it). */
  const showSessionCursor = (record: PointerRecord, css: string | null) => {
    if (!css || !record.session) return;
    sessionCursorRef.current = record.session.id;
    cursors.set("session", css);
  };

  /** A press's session was ended from outside while it held the pointer:
   *  let the pointer go and roll the press back. */
  const abortHeld = (
    record: PointerRecord,
    target: HTMLDivElement,
    pointerId: number,
  ) => {
    if (pointerRef.current === record) {
      pointerRef.current = null;
      if (target.hasPointerCapture?.(pointerId))
        target.releasePointerCapture(pointerId);
    }
    rollBackRecord(record);
  };

  /** Move the session holding the pointer to `phase`. */
  const sessionTo = (phase: InteractionPhase) => {
    const s = pointerRef.current?.session;
    if (s && s.phase !== phase) interactions.transition(s, phase);
  };

  /** End the session holding the pointer, as its owner decided. */
  const closeSession = (result: EndResult, reason?: string) => {
    const p = pointerRef.current;
    pointerRef.current = null;
    const s = p?.session;
    if (!s) return;
    rollBacksRef.current.delete(s.id);
    interactions.end(s, result, reason);
  };

  /** The pointer was let go and the session's work goes on (a commit in
   *  flight): it stops holding the pointer, and `rollBack` now undoes
   *  that work. Returns the session, for `finishSession`. */
  const releaseSession = (
    rollBack: (reason: string) => void,
  ): InteractionSession | null => {
    const p = pointerRef.current;
    pointerRef.current = null;
    const s = p?.session;
    if (!s) return null;
    if (s.phase !== "previewing") interactions.transition(s, "previewing");
    interactions.transition(s, "committing");
    rollBacksRef.current.set(s.id, rollBack);
    return s;
  };

  /** End a released session once its work is done. */
  const finishSession = (
    s: InteractionSession | null | undefined,
    result: EndResult,
    reason?: string,
    intent?: TransformIntent | null,
  ) => {
    if (!s || s.ended) return;
    rollBacksRef.current.delete(s.id);
    interactions.end(s, result, reason, intent);
  };

  /** A gesture's commit landed: its guides go and an Alt-drag's copies are
   *  selected. Editor ADR 1240, amendment 1 — its session ends with what
   *  it did to the selection when someone observes committed sessions (the
   *  actions recorder), measured from the document; otherwise at once,
   *  with nothing read. */
  const finishCommitted = (
    gs: GestureState,
    session: InteractionSession | null | undefined,
  ) => {
    setSnapLines([]);
    if (gs.spec.kind === "translate" && gs.modifiers.alt)
      props.onDuplicated?.();
    const before = gs.before;
    if (!before || before.length === 0 || !interactions.observesCommits()) {
      finishSession(session, "commit");
      return;
    }
    void measureCommitted(props.client, {
      spec: gs.spec,
      handle: gs.handleName ?? null,
      target: gs.target,
      modifiers: gs.modifiers,
      before,
      sceneBefore: gs.sceneBefore ?? null,
    })
      .catch(() => null)
      .then((intent) => finishSession(session, "commit", undefined, intent));
  };

  /** Observed, a move remembers the scene's items before anything of it
   *  reaches the engine (an Alt move's copies are found against them). */
  const readSceneBefore = (gs: GestureState) => {
    if (
      gs.sceneBefore === undefined &&
      gs.spec.kind === "translate" &&
      interactions.observesCommits()
    )
      gs.sceneBefore = sceneItemKeys(props.client);
  };

  /** IC3 — a late answer is applied only while the epochs it was asked
   *  under hold (`UXI-OWN-008`, `UXI-ASY-002`): no newer press, no other
   *  document, no other context, its session not aborted. */
  const stillCurrent = (token: GuardToken): boolean =>
    interactions.confirm(token);

  /** What a press undoes when its session is ended from outside — a lost
   *  capture, Escape, a blur, a hidden page, a document or tool switch,
   *  unmount, a pinch taking over (INV-8): a tool's drag is cancelled by
   *  its handler, a bundle's handle drag writes nothing, path edit drops
   *  its gesture, a worker gesture is cancelled, a marquee is cleared. A
   *  pan has nothing to roll back; a content gesture just ends (the
   *  context keeps its state). */
  const rollBackRecord = (p: PointerRecord) => {
    readout.hide();
    if (p.tool) {
      // The handler that took the press, even one a held Space suspended
      // since (D-09).
      const dispatch = p.tool.dispatch ?? props.toolGesture;
      p.tool = null;
      dispatch?.onCancel();
    }
    if (p.handle) {
      const router = p.handle.router;
      p.handle = null;
      router.cancel();
    }
    if (p.path) {
      p.path = false;
      props.pathEdit?.cancel();
    }
    p.content = false;
    if (p.route === "pinch") {
      p.pinch = null;
      touchesRef.current.clear();
    }
    const drag = p.drag;
    p.drag = null;
    if (!drag) return;
    if (drag.mode === "gesture" && drag.gestureState) {
      const handle = drag.gestureState.handle;
      if (handle !== null) {
        void props.client
          .cancelGesture(handle)
          .then(() => setSnapLines([]))
          .catch(() => {});
      }
      // handle === null: begin hasn't resolved; the resolver sees the
      // drag gone and cancels the handle itself.
    } else if (drag.mode === "marquee") {
      setMarqueeRect(null);
    }
  };

  // Begin a worker gesture. Fire-and-forget — the handle returns
  // asynchronously; pointer moves that arrive before it does are
  // accumulated into `pendingDelta` and flushed on resolve. A pointer
  // that went up in the meantime (a fast drag) is committed then.
  const beginWorkerGesture = (
    gs: GestureState,
    anchor: GestureAnchor | null,
  ) => {
    // An Alt move copies from its begin: the scene is read before it.
    if (gs.modifiers.alt) readSceneBefore(gs);
    void beginWhenFree(() =>
      props.client.beginGesture(gs.target, gs.spec, anchor, gs.modifiers),
    )
      .then((handle) => adoptHandle(gs, handle))
      .catch((err: unknown) => refusedBegin(gs, err));
  };

  /** The engine began `gs`'s gesture: drive it if its drag is still
   *  live, commit it if the pointer was let go past the threshold, else
   *  cancel it. */
  const adoptHandle = (gs: GestureState, handle: GestureHandle) => {
    {
      {
        const drag = currentDrag();
        const live = drag?.mode === "gesture" && drag.gestureState === gs;
        if (!live && gs.release !== "commit") {
          // A click, Escape or a lost pointer before the worker
          // confirmed; cancel immediately to keep worker state clean.
          void props.client.cancelGesture(handle).catch(() => {});
          return;
        }
        // Editor ADR 1240, amendment 1 — observed (an action is being
        // recorded), the targets are read once before the first update
        // reaches the engine: the moves that come meanwhile wait in
        // `pendingDelta`, as they do for the begin.
        if (
          gs.before === undefined &&
          measuredGesture(gs.spec) !== null &&
          interactions.observesCommits()
        ) {
          gs.before = null;
          readSceneBefore(gs);
          void props.client
            .elementGeometry([...gs.target])
            .then(
              (items) => {
                gs.before = items;
              },
              () => {
                gs.before = [];
              },
            )
            .then(() => adoptHandle(gs, handle));
          return;
        }
        gs.handle = handle;
        const pending = gs.pendingDelta;
        if (gs.release === "commit") {
          const session = gs.session;
          void props.client
            .updateGesture(handle, pending, gs.modifiers, "json")
            .then(() => props.client.commitGesture(handle))
            .then(() => finishCommitted(gs, session))
            .catch(() => finishSession(session, "abort", "commit failed"));
          return;
        }
        if (pending[0] !== 0 || pending[1] !== 0) {
          // Step 5e — SAB mode. The worker drains the SAB on its
          // next tick and posts a `gestureSnapLines` notify; the
          // subscription above routes it into `setSnapLines`.
          void props.client
            .updateGesture(handle, pending, gs.modifiers, "sab")
            .catch(() => {});
        }
      }
    }
  };

  /** The engine refused `gs`'s begin. */
  const refusedBegin = (gs: GestureState, err: unknown) => {
    const drag = currentDrag();
    const holding = drag !== null && drag.gestureState === gs;
    // The engine refused the begin (a locked item, a gesture it still
    // holds, a worker that failed): the drag ends here, with no mutation,
    // and never turns into a pan (`UXI-STATE-002`, the interaction
    // contract's IC2). What follows the press is inert until the pointer is
    // let go.
    const reason = gestureFailureReason(err);
    if (holding) {
      if (refusedAsLocked(err)) lockedRef.current = drag.startPointer;
      dropDrag();
      // The hand did not wait for the answer: the readout may be up.
      readout.hide();
      setSnapLines([]);
      closeSession("abort", reason);
    }
    finishSession(gs.session, "abort", reason);
  };

  /** The rest of a press on something locked: a drag of it says so beside
   *  the pointer (`UXI-TRN-006`). True while there is one. */
  const followLocked = (e: PointerSample): boolean => {
    const from = lockedRef.current;
    if (!from || pointerRef.current) return false;
    const far =
      Math.hypot(e.clientX - from[0], e.clientY - from[1]) >
      CLICK_DRAG_THRESHOLD_PX;
    if (far) {
      const box = e.currentTarget.getBoundingClientRect();
      readout.showLocked(e.clientX - box.left, e.clientY - box.top);
    }
    return true;
  };
  const endLocked = () => {
    lockedRef.current = null;
    readout.hide();
  };

  const touchPoint = (
    e: React.PointerEvent<HTMLDivElement>,
  ): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };

  /** Is the pointer a pinch's (editor ADR 294)? */
  const pinching = (): boolean => pointerRef.current?.route === "pinch";

  /** Editor ADR 294 — a touch pointer's part in a pinch. True when the
   *  pinch took the event. The second finger takes over from whatever the
   *  first began (rolled back, never committed): the camera's claim
   *  preempts (`UXI-CAM-012`). */
  const pinchDown = (e: React.PointerEvent<HTMLDivElement>): boolean => {
    if (e.pointerType !== "touch") return false;
    const touches = touchesRef.current;
    touches.set(e.pointerId, touchPoint(e));
    if (pinching()) return true;
    if (touches.size < 2) return false;
    const first = pointerRef.current?.session;
    if (first) interactions.cancel(first, "pinch");
    else abortActiveDrag();
    const [a, b] = [...touches.values()];
    const record = openSession(e, "pinch", {
      owner: "canvas-camera",
      kind: "pinch",
      preempt: true,
    });
    record.pinch = startPinch(props.camera, a!, b!);
    e.currentTarget.setPointerCapture(e.pointerId);
    return true;
  };

  const pinchMove = (e: React.PointerEvent<HTMLDivElement>): boolean => {
    if (e.pointerType !== "touch") return false;
    const touches = touchesRef.current;
    if (!touches.has(e.pointerId)) return pinching();
    touches.set(e.pointerId, touchPoint(e));
    const pinch = pointerRef.current?.pinch;
    if (pinch && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      props.onCameraChange(pinchCamera(pinch, a!, b!));
    }
    return pinching();
  };

  const pinchUp = (e: React.PointerEvent<HTMLDivElement>): boolean => {
    if (e.pointerType !== "touch") return false;
    const touches = touchesRef.current;
    touches.delete(e.pointerId);
    const p = pointerRef.current;
    if (p?.route !== "pinch") return false;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (touches.size < 2) p.pinch = null;
    if (touches.size === 0) closeSession("commit");
    return true;
  };

  // GSM-07 / INV-8 — abort the in-flight drag WITHOUT committing.
  // Pointer-capture loss (`pointercancel`) and window blur both land
  // here: the plan requires every begin to reach commit OR abort, and
  // an interrupted gesture must roll back (zero mutation), never commit
  // a phantom op. The pointer-UP path commits; this is the abort twin.
  // Covers all three drag owners: a handler-bearing tool drag (the
  // spine — cancelled via its Escape-equivalent), the legacy worker
  // gesture (cancel the handle), and a marquee (drop the rect). A pan
  // has nothing to roll back.
  const abortActiveDrag = () => {
    const p = pointerRef.current;
    if (!p) return;
    pointerRef.current = null;
    if (p.session) {
      rollBacksRef.current.delete(p.session.id);
      interactions.end(p.session, "abort", "aborted");
    }
    rollBackRecord(p);
  };

  // The interaction contract (IC2, §7.2, §12.1 case 3): Escape cancels
  // the canvas's own session that holds the pointer — a move, a handle
  // drag, a marquee or a press still waiting for its hit — and the rest of
  // the drag does nothing: it never turns into a pan. A registered tool's
  // drag is cancelled by its handler (the gesture spine hears the key);
  // the canvas only lets go of it. A pan, a content gesture and path edit
  // keep their own Escape.
  const escapeSession = () => {
    const held = pointerRef.current;
    const s = held?.session;
    if (!held || !s) return;
    if (s.kind === "tool" || s.kind === "type") {
      // The tool's handler cancels its drag (its Escape), and the canvas
      // lets go of the pointer.
      const dispatch = held.tool?.dispatch ?? props.toolGesture;
      held.tool = null;
      dispatch?.onCancel();
      closeSession("cancel", "escape");
      return;
    }
    if (
      s.kind === "press" ||
      s.kind === "marquee" ||
      s.kind === "gesture" ||
      s.kind === "bundle-handle"
    ) {
      interactions.cancel(s, "escape", "cancel");
    }
  };

  // A lost pointer capture ends the session that held it (§7.2,
  // `UXI-INV-014`): an element that took the capture, a browser that
  // dropped it. Not a pinch's: a lifted finger hands the pinch on.
  const onLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = pointerRef.current?.session;
    if (!s || s.kind === "pinch" || s.pointerId !== e.pointerId) return;
    interactions.cancel(s, "capture-lost");
  };

  // GSM-07 / INV-8 — pointer-capture loss (`pointercancel`: capture
  // stolen, touch cancelled, element removed mid-drag). The browser has
  // already released capture, so unlike pointer-up we don't release it
  // here; we just roll the gesture back. Previously this aliased
  // `onPointerUp`, which COMMITTED the interrupted gesture — a phantom
  // mutation. Now it aborts (the plan's pointercancel → abort).
  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pinchUp(e)) return;
    // K-1 — a cancelled content gesture just ends (the context keeps its
    // state; no tool drag to abort).
    const held = pointerRef.current;
    if (held?.content) {
      held.content = false;
      closeSession("abort", "pointercancel");
      return;
    }
    const s = held?.session;
    if (s) interactions.cancel(s, "pointercancel");
    else abortActiveDrag();
  };

  return {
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
  };
}
