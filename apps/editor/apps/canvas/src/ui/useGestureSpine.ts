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

import type { ModifierHint } from "@paged-media/plugin-api";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import {
  GestureSpine,
  canvasKeyYields,
  documentSessionsOf,
  setToolWork,
  escapeKeyEvent,
  isEscapeKey,
  reportToolFailure,
  resolveCursorCss,
  startToolOf,
  useChromeRegions,
  useCursorController,
  useEscapeArbiter,
  useEscapeHandler,
  usePaged,
  useRegistryView,
  type CanvasPointerEvent,
  type ToolFailure,
  useEditorKeys,
  useOwnEditorScope,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";

// Concept 1 (Phase 2) — mounts the gesture spine in the canvas app
// and bridges it to ViewportCanvas. Subscribes to the effective tool
// (from the ToolContext stack) and swaps the mounted handler; exposes
// `toolGesture` (the pointer dispatchers + hover cursor) ONLY while
// the effective tool carries a handler — otherwise null, so
// ViewportCanvas runs its proven select/text path untouched.
//
// Also routes keyboard events to the active handler (`onKey` — Enter
// commits a Pen path), skipping DOM editables. Escape is the Escape
// arbiter's (editor ADR 1207): a tool's drag is cancelled by the canvas's
// gesture handler (through `onCancel`), a handler that holds a transient
// state between presses (a Pen path) answers in the transient tier, §12.1
// case 4, and the press a dirty context's sub-edit hands to the tool in
// hand (the arbiter's `context-dirty` deferral: a bundle's transform box,
// ADR 1214), or a context that is the document (its `context` deferral, ADR
// 1268), reaches the handler here.
//
// A tool whose code throws is dropped by the spine; this hook puts the tool
// the editor starts on in its place and says which one failed.

export interface ToolGestureDispatch {
  onDown: (e: CanvasPointerEvent) => void;
  onMove: (e: CanvasPointerEvent) => void;
  /** The press's release, to the handler that took the press, even one a
   *  spring-load suspended since (D-09). */
  onUp: (e: CanvasPointerEvent) => void;
  /** Abort an in-flight tool gesture WITHOUT committing (pointer
   *  capture loss / window blur). The pointer-up path commits; this
   *  one rolls back. Delivered as the handler's Escape, the uniform
   *  zero-mutation cancel every draw handler implements (INV-8), to the
   *  handler that took the press. */
  onCancel: () => void;
  /** Does the handler in hand declare that its drag suspends losslessly
   *  (D-09)? The canvas asks at the press and records it on the session. */
  suspendsLosslessly: () => boolean;
  /** Per-position cursor from the handler's `cursorAt`, resolved to a
   *  CSS string; undefined falls back to the tool's base cursor. */
  hoverCursor?: (e: CanvasPointerEvent) => string | undefined;
  /** The effective tool's id: the canvas's session names it. */
  toolId?: string;
}

export function useGestureSpine(): {
  toolGesture: ToolGestureDispatch | null;
  /** CSS cursor for the effective tool, or undefined to keep the
   *  default canvas cursor. */
  cursor: string | undefined;
  /** The effective ToolId — lets the canvas wire tool-specific
   *  behaviour that ISN'T a gesture handler (Hand → pan, Zoom →
   *  click-zoom) through its proven legacy machinery. */
  effectiveTool: string;
  /** What the modifiers do with the handler in hand (its contract's
   *  `modifierHints`; IC10), or null. */
  modifierHints: readonly ModifierHint[] | null;
} {
  const keys = useEditorKeys();
  const paged = usePaged();
  const cursors = useCursorController();
  const [spine] = useState(() => new GestureSpine());

  // Every render's editor reaches the mounted handler (it holds the
  // spine's live handle, not a snapshot): a handler reads the selection
  // and camera as they are when the pointer moves (GM-2).
  useLayoutEffect(() => {
    spine.setEditor(paged);
  }, [spine, paged]);

  const effectiveTool = paged.tool.effectiveTool;
  const lastReason = paged.tool.lastReason;
  const editorScope = useOwnEditorScope();

  // A tool that threw is no longer in hand. Where the tool stack still
  // names it, the stack lets go of it: a held key's tool is popped, the
  // picked one gives way to the tool the editor starts on. That one is not
  // tried again when it is the one that failed: the canvas then has no tool
  // until the user picks one. The stack moves once the event that failed is
  // over: the canvas is in the middle of it, and a switch ends its session.
  const { offersTool } = useChromeRegions();
  const strings = useStrings();
  const onFailure = useEffectEvent(({ id, error }: ToolFailure) => {
    const { tool, overlaySignals, registries } = paged;
    const { base, overrides } = tool.toolStateRef.current;
    const inStack = base === id || overrides.includes(id);
    const fallback = startToolOf(offersTool);
    reportToolFailure(
      editorScope,
      {
        id,
        title: registries.tools.get(id)?.title ?? id,
        error,
        replaced: inStack && fallback !== id,
      },
      strings.t,
    );
    if (!inStack) return;
    // What it was drawing over the page.
    overlaySignals.setToolPreview(null);
    queueMicrotask(() => {
      tool.popOverride(id);
      if (tool.toolStateRef.current.base === id && fallback !== id)
        tool.setBaseTool(fallback);
    });
  });
  // Before the effect below, which is where most of them throw.
  useEffect(() => spine.onFailure((failure) => onFailure(failure)), [spine]);

  // Activate/deactivate handlers as the effective tool changes. `paged`
  // is read as it is when the swap runs (it carries the registry + client
  // the handler needs); keying on effectiveTool/lastReason keeps the swap
  // aligned with the stack.
  const activate = useEffectEvent(
    (tool: typeof effectiveTool, reason: typeof lastReason) =>
      spine.setEffectiveTool(tool, paged, reason),
  );
  useEffect(() => {
    activate(effectiveTool, lastReason);
  }, [effectiveTool, lastReason]);

  // A tool works in one document (editor ADR 1250). What it was building
  // ends there, before another is shown; then it starts over in that one.
  useEffect(
    () => documentSessionsOf(editorScope).onLeave(() => spine.renew()),
    [editorScope, spine],
  );
  const { client } = paged;
  useEffect(() => spine.renew(), [spine, client]);
  // A save, and whatever takes the document away, has it put in first.
  useEffect(
    () =>
      setToolWork(editorScope, {
        busy: () => spine.holdsWork(),
        finish: () => spine.finish(),
      }),
    [editorScope, spine],
  );

  // Keyboard → active handler (Enter commits a Pen path). Escape is the
  // arbiter's (below), except the press a dirty context defers to the tool
  // in hand: its sub-edit has no key handler of its own (an open transform
  // box is the bundle tool's), and this listener, after the arbiter's
  // capture one, is where that tool hears it.
  const arbiter = useEscapeArbiter();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!spine.hasActive()) return;
      if (isEscapeKey(e)) {
        const r = arbiter.resolutionOf(e);
        if (r?.tier.startsWith("context") && r.outcome === "defer")
          spine.key(e);
        return;
      }
      if (canvasKeyYields(e)) return;
      spine.key(e);
    };
    return keys.listen("keydown", onKeyDown);
  }, [keys, spine, arbiter]);

  // A transient state between presses (a Pen path under construction):
  // Escape cancels its uncommitted part (§12.1 case 4).
  useEscapeHandler({
    id: "paged.tool.transient",
    tier: "transient",
    isActive: () => spine.busy(),
    resolve: (e) => spine.key(e),
  });

  // The handler in hand's modifier hints, as they change with it.
  const modifierHints = useSyncExternalStore(
    spine.subscribe,
    spine.modifierHints,
    spine.modifierHints,
  );

  // Tear the handler down on unmount.
  useEffect(() => () => spine.clear(), [spine]);

  // Resolve from the registry (synchronous + correct on the same render
  // the tool changed, before the effect runs), through a view that
  // changes with the registry (ADR 229): a tool registered after the
  // first render resolves.
  const tools = useRegistryView(paged.registries.tools);
  const contribution = tools.get(effectiveTool);
  const hasHandler = contribution?.gesture != null;
  const hasCursorAt = hasHandler;
  const cursor = contribution?.cursor
    ? resolveCursorCss(contribution.cursor)
    : undefined;

  // eslint-disable-next-line no-restricted-syntax -- not a plain binding (ADR 229)
  return useMemo(() => {
    // The cursor contract's session layer for a tool's own press (editor
    // ADR 1227): a handler whose cursor follows its press (the Pen's
    // states, paged.draw ADR 370) answers `pressCursor` on the press and
    // on every move of its drag; the layer is cleared when the press ends,
    // committed or rolled back. A handler without it leaves the layer to
    // the canvas.
    let pressing = false;
    let held = false;
    const pressCursor = (e: CanvasPointerEvent) => {
      const spec = spine.pressCursor(e);
      if (!spec) return;
      held = true;
      cursors.set("session", resolveCursorCss(spec));
    };
    const endPress = () => {
      pressing = false;
      if (!held) return;
      held = false;
      cursors.set("session", null);
    };
    return {
      toolGesture: hasHandler
        ? {
            onDown: (e: CanvasPointerEvent) => {
              spine.pointerDown(e);
              pressing = true;
              pressCursor(e);
            },
            onMove: (e: CanvasPointerEvent) => {
              spine.pointerMove(e);
              if (pressing) pressCursor(e);
            },
            onUp: (e: CanvasPointerEvent) => {
              spine.pointerUp(e);
              endPress();
            },
            onCancel: () => {
              spine.cancelPress(escapeKeyEvent());
              endPress();
            },
            suspendsLosslessly: () => spine.suspendsLosslessly(),
            hoverCursor: hasCursorAt
              ? (e: CanvasPointerEvent) => {
                  const spec = spine.cursorAt(e);
                  return spec ? resolveCursorCss(spec) : undefined;
                }
              : undefined,
            toolId: effectiveTool,
          }
        : null,
      cursor,
      effectiveTool,
      modifierHints,
    };
  }, [
    hasHandler,
    hasCursorAt,
    cursor,
    effectiveTool,
    spine,
    cursors,
    modifierHints,
  ]);
}
