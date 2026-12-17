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

// Place — "where should this go?", asked with the pointer.
//
// THE GAP. `File ▸ Place…` picked an image and dropped it CENTRED on the
// current page. Every place landed in the same spot, so placing four
// images meant placing four images on top of each other and dragging
// three of them off the pile. The plan called this a missing "loaded
// cursor", which mis-described it: Place has no modal state to escape,
// and the cursor is the symptom. The gap is that the user is never
// asked WHERE.
//
// WHY A BARE PROMISE AND NOT A CONTEXT. The threading cursor solves the
// same shape — arm, then let the next click resolve — with a context, a
// provider and a headless controller component, because threading has
// STATE worth sharing: which frame you dragged from, what the ports
// should draw while loaded, what Esc means. Place has none of that. It
// needs one point, once, inside a function that is already async. A
// promise is the whole feature, and a second copy of the threading
// machinery would be more code that can disagree with itself.
//
// THE CURSOR IS SET WITH `!important` ON THE EDITOR'S ROOT for the reason
// ThreadingController documents at its own call site: the canvas, the
// panels and the menu bar each set their own cursor, so anything less
// specific loses over most of the window and the copy cursor appears
// only in the gaps.

import { scoped, type EditorScope } from "./editor-scope";
import { pressOnCanvas } from "./editor-dom";
import { editorRootOf } from "./editor-root";
import { escapeArbiterOf } from "../interaction/escape-arbiter";
import { interactionCoordinatorOf } from "../interaction/coordinator";
import { holdCursor } from "../tools/cursor";

/** A client-space point the user clicked, or `null` when they cancelled. */
export interface PlacementPoint {
  clientX: number;
  clientY: number;
  /** Where the pointer was released when the press was a DRAG (ED-6):
   *  the user drew the box the placed item should fill. Absent for a
   *  click. */
  to?: { clientX: number; clientY: number };
}

export interface PlacementOptions {
  /** Called while a drag is under way with the press and the pointer now,
   *  and with `null` when it ends — for a live preview of the box. */
  onDrag?: (
    from: { clientX: number; clientY: number },
    to: { clientX: number; clientY: number } | null,
  ) => void;
}

/** Screen px a press must travel before it is a drag — the canvas's own
 *  click/drag threshold. */
const DRAG_THRESHOLD_PX = 4;

/** Marks the armed state for specs and for anything that wants to react
 *  to it. On the editor's root element rather than a React node so it
 *  survives a dock re-layout mid-gesture. */
const ARMED_ATTR = "data-paged-placement";

/** The armed placement's cancel, per editor (null: none armed). */
const ARMED = scoped("pendingPlacement", () => ({
  cancel: null as (() => void) | null,
  listeners: new Set<() => void>(),
}));

/** True while a placement is waiting for its click in `scope`'s editor. */
export function placementArmed(scope: EditorScope): boolean {
  return scope.get(ARMED).cancel !== null;
}

/** Hear a placement being armed or ending (the control bar's
 *  `paged.layout.loaded` context, editor ADR 1252). */
export function onPlacementArmedChange(
  scope: EditorScope,
  listener: () => void,
): () => void {
  const listeners = scope.get(ARMED).listeners;
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function armedChanged(armed: { listeners: Set<() => void> }): void {
  for (const fn of [...armed.listeners]) fn();
}

/**
 * Arm a placement and resolve with the point the user clicks next — or,
 * when they DRAG, with the press and the release (`to`), the box they
 * drew (ED-6: a drag used to be ignored, the press alone resolved).
 *
 * Resolves `null` when the user presses Escape or right-clicks the
 * canvas — each of which means "no point was chosen", and the caller must
 * place nothing rather than fall back to a guess. A placement that
 * silently landed somewhere after a cancel would be worse than the
 * centred behaviour it replaces, because the user believes they
 * cancelled. A press anywhere else (the Pages panel, the filmstrip, a
 * scrollbar, the host page) is not an answer: it does what it does there,
 * and the placement stays armed (Direct Layout R02).
 */
export function awaitPlacementPoint(
  scope: EditorScope,
  options: PlacementOptions = {},
): Promise<PlacementPoint | null> {
  const armed = scope.get(ARMED);
  return new Promise<PlacementPoint | null>((resolve) => {
    // The editor's root element (the page's <html> for a shell without
    // one): what the editor writes, it writes on itself (plan task E1).
    const root = editorRootOf(scope) ?? document.documentElement;
    // The cursor contract's mode hold (editor ADR 1227): set
    // when armed, below; this puts back what was there.
    let releaseCursor = () => {};

    /** The press inside the canvas, while its release is awaited. */
    let pressed: { clientX: number; clientY: number } | null = null;
    let dragging = false;

    let settled = false;
    // The armed placement is a mode of the interaction coordinator (editor
    // ADR 1210, IC4): a document switch, a tool switch or unmount stands it
    // down, placing nothing; a blur leaves it armed.
    const interactions = interactionCoordinatorOf(scope);
    const session = interactions.begin({
      owner: "drag-drop",
      kind: "placement",
      transient: true,
      onAbort: () => finish(null),
    });
    const finish = (value: PlacementPoint | null) => {
      if (settled) return;
      settled = true;
      if (session && !session.ended)
        interactions.end(session, value ? "commit" : "cancel");
      armed.cancel = null;
      armedChanged(armed);
      root.removeAttribute(ARMED_ATTR);
      releaseCursor();
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      offEscape();
      if (dragging) options.onDrag?.(pressed!, null);
      resolve(value);
    };

    const onDown = (e: PointerEvent) => {
      // A press OUTSIDE the canvas is LET THROUGH, and the placement
      // stays armed (Direct Layout R02).
      //
      // Capturing every pointerdown anywhere was the bug: a press meant
      // for a panel or a menu was eaten, so the surface went dead. Then a
      // press outside cancelled, so paging through the Pages panel or the
      // filmstrip to find the place threw the placement away. Now no
      // preventDefault, no stopPropagation and no cancel: the panel
      // navigates, the menu opens, and the next press on the canvas still
      // places. File ▸ New and Open stand an armed placement down
      // themselves (`cancelPendingPlacement`).
      if (!pressOnCanvas(editorRootOf(scope), e.target)) return;
      // Right/middle click on the canvas is not a placement — treat it as
      // a cancel, an explicit "not here".
      if (e.button !== 0) {
        finish(null);
        return;
      }
      // On the canvas: consume it, or the canvas ALSO starts a
      // marquee/selection under the image being placed. Then wait for the
      // release, which decides between a click and a drawn box.
      e.preventDefault();
      e.stopPropagation();
      if (pressed) return;
      pressed = { clientX: e.clientX, clientY: e.clientY };
    };

    const onMove = (e: PointerEvent) => {
      if (!pressed) return;
      // The canvas never saw the press; keep the drag from it too.
      e.stopPropagation();
      dragging ||=
        Math.hypot(e.clientX - pressed.clientX, e.clientY - pressed.clientY) >
        DRAG_THRESHOLD_PX;
      if (dragging)
        options.onDrag?.(pressed, { clientX: e.clientX, clientY: e.clientY });
    };

    const onUp = (e: PointerEvent) => {
      if (!pressed) return;
      e.preventDefault();
      e.stopPropagation();
      finish(
        dragging
          ? { ...pressed, to: { clientX: e.clientX, clientY: e.clientY } }
          : pressed,
      );
    };

    // Capture stolen mid-press: the press is still the user's answer.
    const onPointerCancel = () => {
      if (pressed) finish(pressed);
    };

    // Escape cancels: a transient mode of the Escape arbiter (ADR 1207),
    // so the same press neither leaves a context nor clears the selection.
    // Registered last here, after `finish` exists.
    const offEscape = escapeArbiterOf(scope).register({
      id: "paged.placement",
      tier: "transient",
      isActive: () => !settled,
      resolve: () => finish(null),
    });

    armed.cancel = () => finish(null);
    armedChanged(armed);
    root.setAttribute(ARMED_ATTR, "armed");
    releaseCursor = holdCursor(root, "copy");
    // Capture phase, so this wins the pointer before ViewportCanvas's
    // own pointerdown handler begins a gesture.
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
  });
}

/** Cancel an armed placement from outside.
 *
 *  `confirmDiscard` (File ▸ New / File ▸ Open) calls this: a placement
 *  armed against the OLD document must not resolve into the new one,
 *  and a press on the menu passes through with the placement still
 *  armed (Direct Layout R02), as does the keyboard route. */
export function cancelPendingPlacement(scope: EditorScope): void {
  // The same `finish(null)` Escape runs, so the teardown lives in one
  // place rather than two that can drift.
  scope.get(ARMED).cancel?.();
}
