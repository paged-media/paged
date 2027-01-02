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

// Step 5c — path-edit mode: entry, exit, and the session that edits.
//
// Lives next to the rest of apps/canvas's UI hooks (mirrors
// useKeyboardShortcuts.ts) so it can be mounted by the canvas
// integration component without dragging shell into canvas
// internals. Behaviour:
//
//   Enter (on a single path-bearing selection) → enter path-edit
//                                                mode.
//   Escape (while in path-edit mode)           → cancel the drag in
//                                                flight, else exit.
//   Selection clears or shrinks past a single  → exit.
//   element                                       (so a marquee
//                                                drag doesn't
//                                                leave the
//                                                overlay stuck).
//   Active tool changes                        → exit (text tool
//                                                conflicts with
//                                                path editing).
//
// THE DIRECT SELECTION TOOL is this same mode with the entry step
// removed. With it in hand, the mode follows the selection: a single
// path-bearing element is in path-edit mode the moment it is selected
// (click it, or pick the tool with it already selected), and anything
// else — an oval, a group, two elements, nothing — simply is not. There
// is no second mode and no second pointer path: the tool is the
// Selection tool's click plus this hook.
//
// WHILE THE MODE IS ON a `DirectSelectSession` (@paged-media/tools — the
// shim over paged.draw's Direct Selection machine) is mounted for the
// target and published on the selection context, where the path-edit
// overlay draws it and the canvas routes pointer input to it. This hook
// feeds it the keys:
//
//   Arrow keys          → nudge the selected anchors (Shift ×10)
//   Backspace / Delete  → remove the selected anchors
//
// Those keys are the anchors' once one is chosen, and the object's until
// then (editor ADR 1260): `paged.object.delete` / `.nudge*` yield them
// through their `when` (`objectKeysApply`), and this listener prevents the
// default so the keybinding registry's widget-key guard agrees. A key held
// down stays with what it began on: Backspace that removed the last chosen
// anchor does not go on to remove the object.

import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  DIRECT_SELECT_TOOL_ID,
  canvasKeyYields,
  canvasSurfaceOf,
  elementSupportsPathEdit,
  useCanvasClient,
  useEditContextEntry,
  useEditContextStack,
  useEditorScope,
  useItemPermission,
  useOptionalTool,
  useRegistries,
  useSelection,
  useEditorKeys,
  isEscapeKey,
  useEscapeHandler,
} from "@paged-media/shell";
import {
  DirectSelectSession,
  engineSnapPoint,
  isPathEditKey,
} from "@paged-media/tools";

import { useProblems } from "../panels/review/problems-store";

/** Diagnostics source for path-edit refusals in the Problems panel. */
export const PATH_EDIT_DIAGNOSTIC_SOURCE = "paged.pathEdit";

export function usePathEditMode() {
  const keys = useEditorKeys();
  const problemsSink = useProblems();
  const {
    activeTool,
    elementSelection,
    pathEditMode,
    setPathEditMode,
    pathEditSession,
    setPathEditSession,
    setSelectedAnchors,
    setElementGeometry,
  } = useSelection();
  const client = useCanvasClient();
  const scope = useEditorScope();
  // Enter edits a path only where the session may reshape the object: a
  // template's filler has no points to drag (editor ADR 274).
  const reshapes = useItemPermission("item.resize", elementSelection);
  // The tool the user PICKED, not the effective one: holding Cmd
  // spring-loads Direct Selection over every Cmd chord, and that is
  // modifier posture, not a request to edit points.
  const baseTool = useOptionalTool()?.toolState.base ?? null;
  const directSelect = baseTool === DIRECT_SELECT_TOOL_ID;

  // Editor ADR 282 — Enter on content a plugin owns (a sheet frame, a web
  // frame) enters that plugin's edit context, as a double-click does,
  // instead of editing the frame's path. Whether the single selected
  // element is owned is resolved ahead of the key, so the key stays
  // synchronous.
  const { isOwnedContent, tryEnterOwnedContent } = useEditContextEntry();
  const { active: activeContext } = useEditContextStack();
  const single = elementSelection.length === 1 ? elementSelection[0] : null;
  const singleKey = single ? JSON.stringify(single) : null;
  const [ownedKey, setOwnedKey] = useState<string | null>(null);
  // The element is read back from its key: a new array of the same
  // element is the same question, so the effect depends on the key alone.
  useEffect(() => {
    if (!singleKey) return;
    const element = JSON.parse(singleKey) as NonNullable<typeof single>;
    let live = true;
    void isOwnedContent(element)
      .then((owned) => {
        if (live) setOwnedKey(owned ? singleKey : null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [singleKey, isOwnedContent]);

  // A document's module may enter a selected text frame by key (a deck's
  // Enter and F2). On an owned frame the press is the owner's, so it is
  // answered here, before the bindings hear it.
  const { keybindings } = useRegistries();
  const enterOwner = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Enter" && e.key !== "F2") return;
    if (!single || singleKey !== ownedKey) return;
    if (activeContext || pathEditMode) return;
    if (canvasSurfaceOf(e.target) === "text" || !keybindings.claims(e)) return;
    e.preventDefault();
    e.stopPropagation();
    void tryEnterOwnedContent({ element: single, groupChain: [] });
  });
  useEffect(
    () => keys.listen("keydown", (e) => enterOwner(e), { capture: true }),
    [keys],
  );

  const target =
    pathEditMode &&
    elementSelection.length === 1 &&
    elementSupportsPathEdit(elementSelection[0])
      ? elementSelection[0]
      : null;
  const targetKind = target?.kind;
  const targetId = target ? JSON.stringify(target.id) : null;

  // A refusal stays in the Problems panel until the next key the
  // anchors take, so the panel shows the LAST edit's outcome and never
  // a stale one (the `paged.object.*` discipline).
  const reportedRef = useRef(false);
  /** The key the anchors took last, until another press of it. */
  const anchorsKeyRef = useRef<string | null>(null);

  // The session — one per target, for as long as it is the target. The
  // target is read as it is when the session opens and when its path
  // changes (`latestTarget`), not as it was when the effect was created.
  const latestTarget = useEffectEvent(() => target);
  useEffect(() => {
    const element = latestTarget();
    if (!element) return;
    const session = new DirectSelectSession({
      client: {
        pathAnchors: (id) => client.pathAnchors(id),
        mutate: client.mutate.bind(client),
        subscribe: client.subscribe.bind(client),
      },
      target: element,
      scope,
      onSelectionChange: setSelectedAnchors,
      // v67 (RFI C-68) — the engine snaps a dragged anchor to everything
      // on the page; an older engine answers nothing and the session
      // keeps its local snap to this path's own anchors.
      snapEngine: (query) => engineSnapPoint(client.send.bind(client), query),
      // An anchor edit moves the element's bounds; the selection outline
      // is drawn from cached geometry, so it is re-read with the path.
      onPathChanged: () => {
        void client
          .elementGeometry([element])
          .then((items) => {
            if (latestTarget() === element) setElementGeometry(items);
          })
          .catch(() => {
            /* geometry is chrome — its absence never blocks the edit */
          });
      },
      report: (severity, message) => {
        reportedRef.current = true;
        problemsSink.publish(PATH_EDIT_DIAGNOSTIC_SOURCE, "path-edit", [
          { severity, message, source: "path-edit" },
        ]);
      },
    });
    setPathEditSession(session);
    return () => {
      session.dispose();
      setPathEditSession(null);
      // A stale index pointing into a different path's anchor table
      // would mis-address the next edit.
      setSelectedAnchors([]);
    };
    // Keyed on the target's IDENTITY: a re-selection of the same element
    // hands back a new array and must not tear the session down.
  }, [
    client,
    problemsSink,
    scope,
    targetKind,
    targetId,
    setSelectedAnchors,
    setElementGeometry,
    setPathEditSession,
  ]);

  // Escape with Direct Selection in hand leaves the mode for THIS
  // selection only; the same selection array must not re-enter it on
  // the next render. A new selection (even of the same element — a
  // click hands back a new array) is a new request.
  const dismissedRef = useRef<unknown>(null);

  // Enter / Escape and the anchors' keys — skip when the focused control
  // owns the key (ADR 234): a field (the palette, the inspector), a
  // dialog, an open menu (Enter that chose View ▸ Zoom in must not also
  // enter path editing, SH-12), a focused button. And Enter in the text
  // editor's input is a paragraph break, not "edit this path".
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (canvasKeyYields(e)) return;
      if (e.key === "Enter") {
        if (canvasSurfaceOf(e.target) === "text") return;
        if (pathEditMode) return; // already on; let other handlers see Enter
        if (
          !activeContext &&
          single &&
          singleKey !== null &&
          singleKey === ownedKey &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey
        ) {
          e.preventDefault();
          void tryEnterOwnedContent({ element: single, groupChain: [] });
          return;
        }
        if (elementSelection.length !== 1) return;
        if (!elementSupportsPathEdit(elementSelection[0]) || !reshapes) return;
        e.preventDefault();
        setPathEditMode(true);
        return;
      }
      if (!pathEditMode) return;
      // Escape is the arbiter's (below).
      if (isEscapeKey(e)) return;
      // Chords are somebody else's (Cmd+Backspace, Ctrl+Arrow).
      if (e.metaKey || e.ctrlKey || !isPathEditKey(e.key)) return;
      const reported = reportedRef.current;
      reportedRef.current = false;
      if (!pathEditSession?.key(e)) {
        reportedRef.current = reported;
        return;
      }
      e.preventDefault();
      anchorsKeyRef.current = e.key;
      if (reported && !reportedRef.current)
        problemsSink.clear(PATH_EDIT_DIAGNOSTIC_SOURCE);
    };
    return keys.listen("keydown", onKey);
  }, [
    keys,
    pathEditMode,
    pathEditSession,
    elementSelection,
    reshapes,
    activeContext,
    single,
    singleKey,
    ownedKey,
    tryEnterOwnedContent,
    problemsSink,
    setPathEditMode,
  ]);

  // A key still down after it took the last chosen anchor is spent, before
  // the object's keybinding hears its repeat.
  useEffect(() => {
    if (!pathEditSession) return;
    const onRepeat = (e: KeyboardEvent) => {
      if (!e.repeat) anchorsKeyRef.current = null;
      else if (
        e.key === anchorsKeyRef.current &&
        pathEditSession.getView()?.selected.length === 0
      )
        e.preventDefault();
    };
    return keys.listen("keydown", onRepeat, { capture: true });
  }, [keys, pathEditSession]);

  // Escape in path-edit mode (the Escape arbiter's transient tier, editor
  // ADR 1207, §12.1 case 4): mid-gesture the drag is undone and the mode
  // stays; otherwise the mode ends.
  useEscapeHandler({
    id: "paged.pathEdit",
    tier: "transient",
    isActive: () => pathEditMode,
    resolve: (e) => {
      if (pathEditSession?.key(e)) return;
      dismissedRef.current = elementSelection;
      setPathEditMode(false);
    },
  });

  // Auto-exit when the selection isn't a single path-bearing
  // element any more (cleared, or grew to a multi-select).
  useEffect(() => {
    if (!pathEditMode) return;
    if (
      elementSelection.length !== 1 ||
      !elementSupportsPathEdit(elementSelection[0])
    ) {
      setPathEditMode(false);
    }
  }, [pathEditMode, elementSelection, setPathEditMode]);

  // Auto-exit on tool switch.
  useEffect(() => {
    if (pathEditMode && activeTool !== "select") {
      setPathEditMode(false);
    }
  }, [pathEditMode, activeTool, setPathEditMode]);

  // Direct Selection: the mode follows the selection.
  useEffect(() => {
    if (!directSelect || pathEditMode) return;
    if (
      elementSelection.length !== 1 ||
      !elementSupportsPathEdit(elementSelection[0])
    ) {
      return;
    }
    if (dismissedRef.current === elementSelection) return;
    setPathEditMode(true);
  }, [directSelect, pathEditMode, elementSelection, setPathEditMode]);

  // Putting Direct Selection down leaves the mode it holds open. Keyed
  // on the tool alone: this must fire on the CHANGE away from it, not
  // whenever the mode is on under another tool (Selection + Enter).
  const wasDirectSelect = useRef(directSelect);
  useEffect(() => {
    const was = wasDirectSelect.current;
    wasDirectSelect.current = directSelect;
    if (was && !directSelect) setPathEditMode(false);
  }, [directSelect, setPathEditMode]);
}
