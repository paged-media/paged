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

import { useEffect, useRef } from "react";

import {
  useTool,
  HAND_TOOL_ID,
  DIRECT_SELECT_TOOL_ID,
  ZOOM_TOOL_ID,
} from "../state/tool-context";
import { useContentSelection } from "../state/content-selection-context";
import type { ToolId } from "../registries/tool";
import { canvasKeyYields } from "../focus/key-ownership";
import { useEditorKeys } from "../state/editor-root";
import { applicationOf } from "../state/documents/document-kind";
import { useEditorScope } from "../state/editor-scope";
import { useRegistries } from "../state/registries-context";
import { useInteractionCoordinator } from "../interaction/coordinator";

// Concept 1 (T2) — spring-loaded momentary tools. Holding a key pushes
// a transient override onto the active-tool stack; releasing it pops.
// The gesture spine sees `reason: "suspend"` so the suspended
// handler's in-flight gesture is kept, not cancelled (AC 5).
//
//   Space        → momentary Hand (pan)
//   Cmd / Meta   → momentary Direct Selection (not while a tool that
//                  reads Cmd as a gesture modifier is in hand)
//   Cmd + Space  → momentary Zoom (Alt at click time zooms out)
//
// Guards: inert while the focused control owns the key (a field, a
// dialog, an open menu, Space on a focused button — `canvasKeyYields`,
// ADR 234) or while the canvas text caret is active (Space must type a
// space). Window blur clears every override — Cmd+Tab away means the
// key-ups never arrive.
//
// D-09 (editor ADR 1201; the interaction specification's UXI-OWN-011):
// while a document-changing drag holds the pointer (a move, a resize, a
// drawing tool's drag — the interaction coordinator's mutating session),
// the override waits until the drag settles: the drag keeps its tool, and
// the held key takes effect then (or never, if it is let go first). The
// one exception is the Hand over a drag whose handler declares a lossless
// suspension (the session is `suspendable`: the Pencil): Space gives the
// Hand at once, the drag pans the view while it is held, and its release
// hands the same unfinished drag back to the tool (Direct Layout 09.35).
// The Zoom and Direct Selection still wait.

export function useSpringLoadedTools(): void {
  const keys = useEditorKeys();
  const { pushOverride, popOverride, clearOverrides, toolStateRef } = useTool();
  const { tools, features } = useRegistries();
  const application = applicationOf(useEditorScope()) !== null;
  const { contentSelectionRef } = useContentSelection();
  const { keybindings } = useRegistries();

  // Which override each physical key pushed, so its key-up pops
  // exactly that id even if the modifier state changed in between.
  const pushedByKey = useRef(new Map<string, ToolId>());
  // D-09 — overrides held back until the drag in progress settles.
  const deferredByKey = useRef(new Map<string, ToolId>());
  const interactions = useInteractionCoordinator();

  useEffect(() => {
    const keyFor = (e: KeyboardEvent): string | null => {
      if (e.code === "Space" || e.key === " ") return "space";
      if (e.key === "Meta") return "meta";
      return null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = keyFor(e);
      if (!key || e.repeat) return;
      if (pushedByKey.current.has(key) || deferredByKey.current.has(key))
        return;
      if (canvasKeyYields(e)) return;
      // Editor ADR 299 — a scoped binding of the active context owns its
      // key (Cmd+Space clears character formatting in a Word document).
      if (keybindings.claims(e)) return;
      // A live text caret owns Space (it types). Cmd stays allowed —
      // it is a chord modifier everywhere.
      if (key === "space" && contentSelectionRef.current != null) return;

      let id: ToolId;
      if (key === "space") {
        id = e.metaKey ? ZOOM_TOOL_ID : HAND_TOOL_ID;
        // Keep Space from scrolling the page while spring-loaded.
        e.preventDefault();
      } else {
        // A tool that reads Cmd as a gesture modifier keeps it (Free
        // Transform's distort and shear, extensions ADR 339).
        const base = tools.get(toolStateRef.current.base);
        if (!pushedByKey.current.has("space") && base?.cmdIsModifier) return;
        id = pushedByKey.current.has("space")
          ? ZOOM_TOOL_ID
          : DIRECT_SELECT_TOOL_ID;
      }
      // What an application does not offer is not held in it either. Any
      // other editor pans with Space whatever tools its host took away.
      if (application && !features.allows("tool", id)) return;
      const held = interactions.current();
      if (
        held?.mutating === true &&
        !(id === HAND_TOOL_ID && held.suspendable)
      ) {
        // D-09 — the drag keeps its tool; the override comes when it settles.
        deferredByKey.current.set(key, id);
        interactions.deferred("spring-load", "canvas-camera");
        void interactions.whenIdle().then(() => {
          if (deferredByKey.current.get(key) !== id) return;
          deferredByKey.current.delete(key);
          pushedByKey.current.set(key, id);
          pushOverride(id);
        });
        return;
      }
      pushedByKey.current.set(key, id);
      pushOverride(id);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = keyFor(e);
      if (!key) return;
      // Let go before the drag settled: the override never comes.
      if (deferredByKey.current.delete(key)) return;
      const id = pushedByKey.current.get(key);
      if (id === undefined) return;
      pushedByKey.current.delete(key);
      popOverride(id);
    };

    const onBlur = () => {
      deferredByKey.current.clear();
      if (pushedByKey.current.size === 0) return;
      pushedByKey.current.clear();
      clearOverrides();
    };

    // A press is this editor's (its root's keys); a release pops only
    // what this editor pushed, wherever focus went meanwhile.
    const offKeyDown = keys.listen("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      offKeyDown();
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    interactions,
    keys,
    pushOverride,
    popOverride,
    clearOverrides,
    contentSelectionRef,
    application,
    features,
    keybindings,
    toolStateRef,
    tools,
  ]);
}
