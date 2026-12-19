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
// THE LOADED CURSOR (Direct Layout 09.25). The promise now carries what
// is held: the files, the next first, and, as the pointer moves over the
// canvas, where a click would put the next one, named with the drop
// zone's own hit test and intent (editor ADR 1205): an empty frame takes
// it, a frame that holds a picture has it REPLACED (the verb changes and
// the click asks first), elsewhere a new frame. The control bar reads it
// (`placementLoad`, the `paged.layout.loaded` context) and the drop's
// ghost label follows the pointer with the same words. The bar's New
// frame is the explicit other answer over an occupied frame. Escape still
// places nothing and changes nothing: the tool and the selection are the
// ones the placement was armed over.
//
// THE CURSOR IS SET WITH `!important` ON THE EDITOR'S ROOT for the reason
// ThreadingController documents at its own call site: the canvas, the
// panels and the menu bar each set their own cursor, so anything less
// specific loses over most of the window and the copy cursor appears
// only in the gaps.

import { documentScoped, type EditorScope } from "./editor-scope";
import { pressOnCanvas } from "./editor-dom";
import { editorRootOf } from "./editor-root";
import type { DropFile } from "./drop-intent";
import type { PagedEditor } from "./paged-editor";
import {
  placementDestinationAt,
  type PlacementDestination,
} from "./placement-destination";
import { escapeArbiterOf } from "../interaction/escape-arbiter";
import { interactionCoordinatorOf } from "../interaction/coordinator";
import { dropIntentDrag } from "../overlays/drop-intent-overlay";
import { holdCursor } from "../tools/cursor";

/** A client-space point the user clicked, or `null` when they cancelled. */
export interface PlacementPoint {
  clientX: number;
  clientY: number;
  /** Where the pointer was released when the press was a DRAG (ED-6):
   *  the user drew the box the placed item should fill. Absent for a
   *  click. */
  to?: { clientX: number; clientY: number };
  /** The bar's explicit choice at the press (Direct Layout 09.25): a new
   *  frame here, even over a frame that holds a picture. */
  newFrame?: boolean;
}

export interface PlacementOptions {
  /** What is held (Direct Layout 09.25), the next to place first: the
   *  control bar and the cursor's label name it. */
  files?: readonly DropFile[];
  /** The editor, to name the destination under the pointer as it moves:
   *  the drop zone's hit test and intent (editor ADR 1205), so the label
   *  says what a click there does. Without it nothing is named. */
  editor?: PagedEditor;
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

/** Pointer travel below which a hover does not hit-test again (the drop
 *  zone's own step). */
const HOVER_PX = 3;

/** Marks the armed state for specs and for anything that wants to react
 *  to it. On the editor's root element rather than a React node so it
 *  survives a dock re-layout mid-gesture. */
const ARMED_ATTR = "data-paged-placement";

/** What an armed placement holds and where a click would put it (Direct
 *  Layout 09.25). Replaced whole on every change, so a snapshot of it is
 *  stable between changes. */
export interface PlacementLoad {
  /** The files held, by name, the next to place first. */
  readonly files: readonly string[];
  /** Where a click at the pointer puts the next file, named as the pointer
   *  moves over the canvas (the last one while it is off the canvas); null
   *  before it has been over it. */
  readonly destination: PlacementDestination | null;
  /** The explicit choice over a frame that holds a picture: a new frame
   *  instead of replacing it. Off until the bar turns it on. */
  readonly newFrame: boolean;
}

/** The armed placement's cancel and load, per editor (null: none armed). */
const ARMED = documentScoped("pendingPlacement", () => ({
  cancel: null as (() => void) | null,
  load: null as PlacementLoad | null,
  listeners: new Set<() => void>(),
}));

/** True while a placement is waiting for its click in `scope`'s editor. */
export function placementArmed(scope: EditorScope): boolean {
  return scope.get(ARMED).cancel !== null;
}

/** What the armed placement in `scope`'s editor holds, or null. */
export function placementLoad(scope: EditorScope): PlacementLoad | null {
  return scope.get(ARMED).load;
}

/** The bar's explicit choice over a frame that holds a picture (09.25): a
 *  click there places a new frame instead of asking to replace. */
export function setPlacementNewFrame(scope: EditorScope, on: boolean): void {
  const armed = scope.get(ARMED);
  if (!armed.load || armed.load.newFrame === on) return;
  armed.load = { ...armed.load, newFrame: on };
  armedChanged(armed);
}

/** Hear a placement being armed or ending (the control bar's
 *  `paged.layout.loaded` context, editor ADR 1254). */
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
    // The cursor's label and the frame it would fill (09.25): the drop
    // zone's ghost (editor ADR 1205), one overlay for both.
    const ghost = dropIntentDrag(scope);
    let ghostShown = false;
    let hoverAt: { clientX: number; clientY: number } | null = null;
    let hoverSeq = 0;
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
      armed.load = null;
      hoverSeq += 1;
      if (ghostShown) ghost.set(null);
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

    /** Name the destination under a hovering pointer (09.25). */
    const hover = (e: PointerEvent) => {
      const editor = options.editor;
      const files = options.files ?? [];
      if (!editor || files.length === 0) return;
      if (!pressOnCanvas(editorRootOf(scope), e.target)) {
        // Off the canvas (on its way to the bar's New frame, say): the
        // label goes, the last destination stays named.
        if (hoverAt === null) return;
        hoverAt = null;
        hoverSeq += 1;
        if (ghostShown) {
          ghostShown = false;
          ghost.set(null);
        }
        return;
      }
      const at = { clientX: e.clientX, clientY: e.clientY };
      if (
        hoverAt &&
        Math.hypot(at.clientX - hoverAt.clientX, at.clientY - hoverAt.clientY) <
          HOVER_PX
      )
        return;
      hoverAt = at;
      const seq = ++hoverSeq;
      void placementDestinationAt(editor, files.slice(0, 1), at).then(
        ({ destination, frame }) => {
          // A newer position, a leave or the end made this answer stale.
          if (settled || seq !== hoverSeq) return;
          setDestination(destination);
          ghostShown = true;
          ghost.set({ intent: destination.intent, ...at, frame });
        },
        () => {},
      );
    };

    const setDestination = (destination: PlacementDestination) => {
      if (!armed.load || armed.load.destination === destination) return;
      armed.load = { ...armed.load, destination };
      armedChanged(armed);
    };

    const onMove = (e: PointerEvent) => {
      if (!pressed) {
        hover(e);
        return;
      }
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
      const newFrame = armed.load?.newFrame === true;
      finish({
        ...pressed,
        ...(dragging ? { to: { clientX: e.clientX, clientY: e.clientY } } : {}),
        ...(newFrame ? { newFrame } : {}),
      });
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
    armed.load = {
      files: (options.files ?? []).map((f) => f.name ?? ""),
      destination: null,
      newFrame: false,
    };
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
