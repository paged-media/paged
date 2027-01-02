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

// W3.2 — the edit-context CONTROLLER (closes plugin-draw B-02 /
// plugin-web W-03). The STACK (edit-context-stack.tsx) is pure state;
// THIS side-effect component wires the stack to the shell chrome:
//
//   · Esc leaves one level (a handler of the Escape arbiter, ADR 1207),
//     through the one exit resolver (ADR 1214);
//   · on the ACTIVE frame change → EMPHASIZE the context's panels
//     (the docks' `openPanel` raises each — UNLESS the panel on screen is
//     one this context SERVES, see below); the context starts in
//     INSPECTION (extensions ADR 1116): none of its tools is armed unless
//     it declares `entryMode: "tool"` or the entry asked for one by name;
//   · the place the context was entered from (selection, exact camera,
//     what the docks showed) is kept, and put back on the way out (editor
//     ADR 1256, state/context-entry-state.ts);
//   · selection moved outside the context's scope → LEAVE ALL (a marquee
//     elsewhere leaves no context stuck — mirrors the path-edit
//     auto-exit); another document → the stack is cleared.
//
// Every way out asks `resolveContextExit` (state/context-exit.ts, editor
// ADR 1214): Escape, picking another tool, another selection, the
// breadcrumb and a press outside the frame mean one thing per module, and
// a dirty context whose module says so asks first — the resolve prompt
// this component renders.
//
// Mounted once inside the shell where the docks + tool + selection
// contexts are available.

import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import type { ElementId } from "@paged-media/client";

import { useBindingProviderHost } from "../catalog/binding-providers";
import { panelServedBy } from "../catalog/panel-binding-surface";
import { useEditorScope } from "./editor-scope";
import { useCockpitActions } from "../cockpit/cockpit-state-context";
import { useEditContextStack } from "./edit-context-stack";
import { useSelection } from "./selection-context";
import {
  SELECT_TOOL_ID,
  toolStaysInContext,
  useOptionalTool,
} from "./tool-context";
import type { ToolId } from "../registries/tool";
import { canvasKeyYields, isAppChord } from "../focus/key-ownership";
import { isEscapeKey, useEscapeHandler } from "../interaction/escape-arbiter";
import { useEditorKeys } from "./editor-root";
import { useOptionalRegistries } from "./registries-context";
import { useOptionalCanvasClient } from "./canvas-client-context";
import { useOptionalDocument } from "./document-context";
import { ContextExitPrompt } from "../chrome/ContextExitPrompt";
import { descendOf } from "./frame-content";
import { useOptionalCamera } from "./camera-context";
import {
  entryToRestore,
  restoresTabs,
  restoresView,
  sameCamera,
  sameSelection,
  type ContextEntryState,
} from "./context-entry-state";
import { undoChordOf } from "./undo-chord";
import type { EditContextExit, EditContextFrame } from "./edit-context-store";

const MODIFIER_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "CapsLock",
  "Fn",
  "OS",
]);

export function EditContextController() {
  const keys = useEditorKeys();
  const scope = useEditorScope();
  const cockpitActions = useCockpitActions();
  const {
    active,
    activeContribution,
    commit,
    leave,
    leaveAll,
    checkScope,
    isActiveDirty,
    exitAll,
    stack,
    lastExit,
  } = useEditContextStack();
  const camera = useOptionalCamera();
  const { elementSelection, setElementSelection, setElementGeometry } =
    useSelection();
  const client = useOptionalCanvasClient();
  const tool = useOptionalTool();
  // Editor ADR 301 — a header or footer edited in place inside this
  // context: Escape leaves the header (the caret leaves its story), not
  // the context.
  const registries = useOptionalRegistries();
  const subContexts = registries?.subContexts ?? null;
  // ADR 023 follow-up — held in a ref because the enter effect below is
  // keyed on the frame identity and must NOT re-run because the registry
  // emitted (entering a context emits, by construction).
  const providerHost = useBindingProviderHost();
  const providerHostRef = useRef(providerHost);
  useLayoutEffect(() => {
    providerHostRef.current = providerHost;
  });

  // K-1 — keyboard routing while a context is active (capture phase so the
  // context wins over the palette / path-edit; the editable-target guard
  // keeps Enter/Esc for a focused <input> elsewhere). Policy:
  //   · MID SUB-EDIT (isDirty, e.g. an in-frame cell being typed): the
  //     context's `onContentKey` owns ALL keys — Enter commits the CELL,
  //     Esc cancels the CELL (through the Escape arbiter, below), the
  //     context stays.
  //   · otherwise Esc CANCELS the context (onCancel→onExit, the arbiter's
  //     handler below); Enter COMMITS
  //     it but only when it opts in (onCommit — sheet has none at the
  //     context level, so Enter falls through to start/forward below);
  //   · a printable / editing key (no Cmd/Ctrl) is FORWARDED to
  //     `onContentKey` (e.g. typing begins a cell edit);
  //   · any other key is OFFERED to `onContentKey` and kept from the
  //     host's bindings only when the context claims it (preventDefault).
  const activeRef = useRef(active);
  useLayoutEffect(() => {
    activeRef.current = active;
  });
  const contributionRef = useRef(activeContribution);
  useLayoutEffect(() => {
    contributionRef.current = activeContribution;
  });
  const wantsCommitRef = useRef<boolean>(false);
  useLayoutEffect(() => {
    // One that stays (ADR 1268) has nowhere to go: Enter is the tool's.
    wantsCommitRef.current = !!activeContribution?.onCommit && !active?.stays;
  });
  const isDirtyRef = useRef(isActiveDirty);
  useLayoutEffect(() => {
    isDirtyRef.current = isActiveDirty;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current) return; // no context → don't intercept
      // Escape is the arbiter's (ADR 1207): the handlers below.
      if (isEscapeKey(e)) return;
      // The focused control's keys stay its own (ADR 234): a field, a
      // dialog, an open menu, a toolbar's arrows, Tab on a button.
      if (canvasKeyYields(e)) return;
      const contribution = contributionRef.current;
      const onContentKey = contribution?.onContentKey;

      // Editor ADR 1215 (D-05) — Enter on a picture's content level goes
      // one level in: Edit image. Without this the key reached path
      // editing on the frame below.
      const descend = descendOf(scope, contribution ?? null);
      const frame = activeRef.current;
      if (
        descend &&
        frame &&
        e.key === "Enter" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        e.stopPropagation();
        descend(frame.scopeRoot);
        return;
      }

      // ADR-012 Tier 1 — a context that DECLARES undo ownership gets the
      // un/redo chords routed to ITS op-log; the document stack stays
      // suspended until the modal exit (Tier 2: one batch). Ranked above
      // the dirty branch so Cmd-Z mid-cell-edit reaches the plugin's
      // undo (which may first unwind the in-flight buffer) instead of
      // vanishing into onContentKey. No fall-through on `false` — the
      // boundary IS the modal entry/exit (ADR-012).
      const chord = undoChordOf(e);
      if (contribution?.onUndo && chord) {
        e.preventDefault();
        e.stopPropagation();
        if (chord === "redo") contribution.onRedo?.();
        else contribution.onUndo();
        return;
      }

      // Mid sub-edit → the context owns every key, except a ⌘/Ctrl letter
      // it does not take and that is no text key: ⌘S, ⌘K and ⌘F are the
      // app's there as in any field (editor ADR 1262).
      if (onContentKey && isDirtyRef.current()) {
        if (isAppChord(e)) {
          onContentKey(e);
          if (e.defaultPrevented) e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onContentKey(e);
        return;
      }

      // A sub-edit of a context that takes no keys of its own (a bundle's
      // open transform box, extensions ADR 339): Enter ends the SUB-EDIT
      // through the tool in hand, not the context.
      if (!onContentKey && isDirtyRef.current() && e.key === "Enter") return;
      if (e.key === "Enter" && wantsCommitRef.current) {
        e.preventDefault();
        e.stopPropagation();
        commit();
        return;
      }
      if (!onContentKey) return;
      // Forward a printable / editing key (no modifier combo) to the
      // context — e.g. typing into a selected cell begins an edit.
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete")
      ) {
        e.preventDefault();
        e.stopPropagation();
        onContentKey(e);
        return;
      }
      // Every other key is OFFERED (plugin-api: "every other key forwards
      // here") — arrows, Tab, Enter, F2, Home, PageUp/Down, Cmd chords.
      // The context claims it with preventDefault; only a claimed key is
      // kept from the host's keybindings. Without the offer a sheet could
      // not move its cell cursor, and Tab / Cmd+D reached the chrome
      // toggle and Place instead of the grid. Modifier-only presses are
      // never a command, so they are not offered.
      if (MODIFIER_KEYS.has(e.key)) return;
      onContentKey(e);
      if (e.defaultPrevented) e.stopPropagation();
    };
    // Capture so we win these keys while a context is active (this
    // editor's keys only).
    return keys.listen("keydown", onKey, true);
  }, [commit, keys, scope]);

  // Escape (ADR 1207, §12.1 cases 5 and 6). Mid sub-edit (a cell being
  // typed) the context resolves the sub-edit through its `onContentKey`
  // and stays; a context that takes no keys of its own leaves its
  // sub-edit (a bundle's open transform box, extensions ADR 339) to the
  // tool in hand. A clean context pops one level, unless a header or
  // footer is edited in place inside it (ADR 301): then the text's
  // handler takes the caret out of the header.
  useEscapeHandler({
    id: "paged.editContext.subEdit",
    tier: "context-dirty",
    isActive: () => !!active && isActiveDirty(),
    resolve: (e) => {
      const onContentKey = activeContribution?.onContentKey;
      if (!onContentKey) return "defer";
      onContentKey(e);
    },
  });
  useEscapeHandler({
    id: "paged.editContext",
    tier: "context",
    isActive: () => !!active && !subContexts?.current(),
    resolve: () => {
      // One that stays (ADR 1268) has nothing to leave: the tool hears it.
      if (active?.stays) return "defer";
      leave("escape");
    },
  });

  // On the active frame ENTER → emphasize panels + focus the first tool.
  // Keyed by the frame identity (type + scope root) so re-running only
  // fires on a genuine enter, not on every render.
  const enteredKey = active
    ? `${active.type}:${JSON.stringify(active.scopeRoot)}`
    : null;
  const lastEnteredRef = useRef<string | null>(null);
  /** Each entered frame's place it was entered from, by frame id (editor
   *  ADR 1256). */
  const entryStatesRef = useRef(new Map<string, ContextEntryState>());
  /** The live selection, for the entry snapshot (the entry effect is keyed
   *  on the frame, not the selection). */
  const selectionRef = useRef(elementSelection);
  useLayoutEffect(() => {
    selectionRef.current = elementSelection;
  });
  /** The tool in hand as this entry began — see the leave-by-tool rule. */
  const toolAtEntryRef = useRef<string | null>(null);
  /** The live tool, readable from the entry effect without making that
   *  effect depend on it (it is keyed on the frame, not the tool). */
  const activeToolRef = useRef<string | null>(null);
  /** The primary this entry ASKED FOR, until the tool store reports it
   *  in hand. While it is pending the leave-by-tool rule must not act:
   *  `setBaseTool` is a state update, so for at least one render the
   *  tool still in hand is the OUTGOING one — which is outside the
   *  context's set by construction, and would read as "the user reached
   *  for another tool" on the very entry that requested the swap. */
  const pendingPrimaryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active) {
      // FORGET the last entry when the stack empties. Without this the
      // guard also suppresses a genuine RE-entry: leave a context with Esc
      // and double-click the SAME element again and the key is unchanged,
      // so neither the panel emphasis nor the tool focus ever ran a second
      // time. Found while testing the ADR 023 non-displacement rule; the
      // defect predates it.
      lastEnteredRef.current = null;
      return;
    }
    if (enteredKey === lastEnteredRef.current) return;
    lastEnteredRef.current = enteredKey;
    // Editor ADR 1256 — the place this context was entered from, before it
    // opens anything: put back when the user goes back out.
    if (!entryStatesRef.current.has(active.id)) {
      entryStatesRef.current.set(active.id, {
        selection: selectionRef.current,
        camera: camera?.peekCamera() ?? null,
        tabs: cockpitActions.tabSnapshot?.() ?? null,
      });
    }
    // Panel emphasis — raise each declared panel (the docks own
    // placement; openPanel is a no-op while no workspace is mounted).
    //
    // ADR 023 follow-up — EXCEPT when raising would displace a panel this
    // context SERVES. `panelIds` was written when every panel belonged to
    // one owner, so "raise mine" and "keep the shared one visible" could
    // not conflict; with a host panel that retargets they do, and the
    // dock shows one panel at a time — so the shared panel would go off
    // screen at the exact moment it retargets, which is the one moment
    // the whole design exists to produce.
    //
    // The answer is NOT a second declaration beside `panelIds` (that
    // would put host panel ids in plugin code and could drift from
    // `provides`). It is inferred from what the context's own providers
    // ALREADY declare, intersected with what the panel on screen actually
    // asks the seam about — see catalog/panel-binding-surface.tsx. The
    // authority is purely NEGATIVE: it can only withhold the raise, never
    // open or close anything on the plugin's behalf.
    const onScreen = cockpitActions.activeTab?.() ?? null;
    const host = providerHostRef.current;
    const serving =
      onScreen !== null &&
      host !== null &&
      panelServedBy(
        scope,
        onScreen,
        host
          .activeProviders()
          .filter((p) => p.contextType === active.type)
          .map((p) => p.provides),
      );
    // The context's own panels, and the panels that declare they serve its
    // type (`PanelContribution.contexts`, extensions ADR 1116), opened in
    // ascending priority, so the one with the highest is raised last and
    // shows. Where the user already has a panel it is shown there (one tab
    // per panel); otherwise it joins as a temporary tab, closed again on the
    // way out unless the user pins it.
    for (const panelId of contextPanels(
      active,
      registries?.panels.list() ?? [],
    )) {
      // Still OPENED either way — the context's own surface reaches the
      // tab strip and is one click away; only the raise is withheld.
      cockpitActions.openPanel?.(panelId, { activate: !serving });
    }
    // Inspect first (extensions ADR 1116, Direct Layout 09.37 and 09.47):
    // entering arms none of the context's tools, so the first click
    // inspects (selects a path, the image) and changes nothing. A context
    // declaring `entryMode: "tool"` arms its first tool (a Word story's
    // Type tool), and an entry that asked for a tool by name ("paint on
    // this image") arms that one. A declared-empty list has no primary and
    // must not fall back to the host's — the context said no tool applies.
    const primary =
      active.entryTool ??
      (active.entryMode === "tool" ? active.toolIds?.[0] : undefined);
    if (primary && tool) {
      tool.setBaseTool(primary as ToolId);
      // Latched only when a swap was actually REQUESTED. With no tool
      // store there is nothing to wait for, and latching would disable
      // the rule for the whole context.
      pendingPrimaryRef.current = primary;
    } else {
      pendingPrimaryRef.current = null;
    }
    // The tool this entry STARTS from. The leave-by-tool rule below
    // fires on a CHANGE away from it, never on the tool that was
    // already in hand — otherwise a context declaring `toolIds: []`
    // would exit itself the instant it opened, since every tool is
    // outside an empty set including the one the user already held.
    toolAtEntryRef.current = primary ?? activeToolRef.current ?? null;
  }, [active, camera, cockpitActions, enteredKey, registries, scope, tool]);

  // ADR 024 — LEAVING BY TOOL, derived rather than wired per entry point.
  //
  // Picking a tool the context does not own means "I am done in here",
  // and the ToolRail already implemented exactly that: commit the
  // context, then activate. The problem was that it was the ONLY caller
  // to do so — `Tools: <name>` from the palette, the tool's keyboard
  // shortcut, and the old toolbar's pills all called `setBaseTool`
  // straight, leaving the user inside a context whose declared tool set
  // no longer matched the active tool. Four surfaces for one action,
  // one of them right.
  //
  // Watching the RESULT instead of patching each caller covers all of
  // them, plus the ones that do not exist yet — a plugin command, a
  // script. The rail's own commit becomes redundant and stays harmless.
  //
  // Ordering: the enter effect above arms the context's tool, when it arms
  // one, which is in the set by construction, and otherwise keeps the tool
  // in hand as the entry's (inspection), so entry can never trip this.
  // The `enteredKey` guard is shared for the same reason it exists
  // there — a re-entry on the same element must not be suppressed.
  //
  // BASE, not effective: a spring-loaded hold (Space → hand, and the
  // bare Meta keydown of every Cmd chord → direct-select) pushes a
  // momentary OVERRIDE onto the tool state. That is modifier posture,
  // not the user reaching for another tool — but `effectiveTool`
  // reflects it, and for a context declaring `toolIds: []` this rule
  // read the Meta-down of Cmd-Z as "left by tool" and committed the
  // session before the `z` arrived. The undo then hit the DOCUMENT
  // stack: sheet-modal AC-K1-2/3 + the sheet journey, deterministic,
  // CPU and GPU (audit 17082026). Watching the deliberate base tool
  // keeps the rule's intent exactly: it fires when the user PICKS a
  // tool outside the context's set, never mid-chord or mid-pan.
  const activeTool = tool?.toolState.base;
  useLayoutEffect(() => {
    activeToolRef.current = activeTool ?? null;
  });
  useEffect(() => {
    if (!active || !active.toolIds || !activeTool) return;
    // The enter effect owns the first tool and has not run yet.
    if (enteredKey !== lastEnteredRef.current) return;
    // THE ENTRY'S SWAP IS STILL IN FLIGHT. Caught by the e2e suite
    // after this rule first shipped: `setBaseTool` is a state update,
    // so on the render right after entry the tool in hand is the
    // OUTGOING one — outside the set by construction — and the rule
    // exited the very context it was entering. The breadcrumb never
    // appeared and four layers-retarget tests plus the sheet modal
    // session went red.
    //
    // So wait for the requested primary to actually land before this
    // rule may act at all.
    if (pendingPrimaryRef.current !== null) {
      if (activeTool !== pendingPrimaryRef.current) return;
      pendingPrimaryRef.current = null;
    }
    // Unchanged since entry — the user has not reached for anything.
    if (activeTool === toolAtEntryRef.current) return;
    // The context's own tools stay, and so do Hand and Zoom: they are
    // how you LOOK at what you are editing, and picking one is not
    // reaching for another editing tool (leaving here sent the user out
    // of the raster frame for zooming into its pixels). Free Transform
    // works on the frame being edited (ADR 311).
    if (toolStaysInContext(activeTool, active.toolIds)) return;
    // The exit resolver (ADR 1214): the user reached for another tool,
    // they did not press Esc, so the work is kept — or, for a dirty
    // context whose module asks to be asked, the user decides. Kept
    // (Cancel in the prompt): the context's tool comes back.
    const back = toolAtEntryRef.current;
    void leave("tool-pick").done.then((left) => {
      if (!left && back && tool) tool.setBaseTool(back as ToolId);
    });
  }, [active, activeTool, leave, enteredKey, tool]);

  // PUT THE CONTEXT'S TOOL DOWN on the way out. Entry swaps in the
  // context's primary tool (a raster brush, an anchor tool); leaving by
  // Esc, the breadcrumb or a click elsewhere left it armed on the page,
  // where it means nothing. When the stack empties with one of the
  // context's own tools in hand, the tool held before entry comes back —
  // or Selection. Leaving by picking another tool is untouched: that
  // tool is outside the context's set by definition.
  const toolBeforeEntryRef = useRef<string | null>(null);
  const lastToolIdsRef = useRef<readonly string[] | null>(null);
  const wasActiveRef = useRef(false);
  useEffect(() => {
    if (active) {
      if (!wasActiveRef.current) {
        // `activeToolRef` still reads the tool of the render before the
        // entry swap landed: the one the user held.
        toolBeforeEntryRef.current = activeToolRef.current;
      }
      wasActiveRef.current = true;
      lastToolIdsRef.current = active.toolIds;
      return;
    }
    if (!wasActiveRef.current) return;
    wasActiveRef.current = false;
    const left = lastToolIdsRef.current;
    const inHand = tool?.toolState.base ?? null;
    if (tool && inHand && left?.includes(inHand)) {
      const back = toolBeforeEntryRef.current;
      tool.setBaseTool(
        (back && !left.includes(back) ? back : SELECT_TOOL_ID) as ToolId,
      );
    }
    toolBeforeEntryRef.current = null;
    lastToolIdsRef.current = null;
  }, [active, tool]);

  // Editor ADR 1256 — PUT THE PLACE BACK on the way out. The frames that
  // left are the ones the stack no longer holds; the place to return to is
  // the outermost one's entry (leaving two levels at once returns to the
  // layout, leaving the inner one returns into the outer). The docks go
  // back on every way out but a document's going; the camera and the
  // selection only when the user went back (Escape, the breadcrumb, the
  // module's own exit), never when they went elsewhere.
  const lastStackRef = useRef<readonly EditContextFrame[]>(stack);
  const putBack = useEffectEvent(
    (left: readonly EditContextFrame[], exit: EditContextExit | null) => {
      const saved = entryToRestore(left, entryStatesRef.current);
      for (const frame of left) entryStatesRef.current.delete(frame.id);
      if (!saved || !exit) return;
      if (restoresTabs(exit.cause) && saved.tabs)
        cockpitActions.restoreTabs?.(saved.tabs);
      if (!restoresView(exit.cause)) return;
      if (
        camera &&
        saved.camera &&
        !sameCamera(camera.peekCamera(), saved.camera)
      )
        camera.setCamera(saved.camera);
      if (
        client &&
        saved.selection.length > 0 &&
        !sameSelection(selectionRef.current, saved.selection)
      ) {
        void client
          .setElementSelection([...saved.selection], "replace")
          .then(async (ids) => {
            setElementSelection(ids);
            setElementGeometry(await client.elementGeometry(ids));
          })
          .catch(() => {});
      }
    },
  );
  useEffect(() => {
    const before = lastStackRef.current;
    lastStackRef.current = stack;
    if (before === stack) return;
    const kept = new Set(stack.map((f) => f.id));
    const left = before.filter((f) => !kept.has(f.id)).reverse();
    if (left.length > 0) putBack(left, lastExit);
  }, [stack, lastExit]);

  // Auto-exit when the selection moves outside the context's scope (the
  // user selected something else — a marquee elsewhere, a click on
  // another frame). Mirrors usePathEditMode's auto-exit. In scope is the
  // entered root and, where the engine answers the scope query (EN5),
  // everything inside it (UXI-CTX-010): selecting a member of the entered
  // frame or group keeps the context. Leaving goes through the exit
  // resolver; a user who keeps the context (Cancel in the prompt) gets
  // its root selected again.
  const scopeCheckRef = useRef(0);
  const reselect = useEffectEvent((root: ElementId) => {
    if (!client) return;
    void client
      .setElementSelection([root], "replace")
      .then(async (ids) => {
        setElementSelection(ids);
        setElementGeometry(await client.elementGeometry(ids));
      })
      .catch(() => {});
  });
  useEffect(() => {
    if (!active || elementSelection.length === 0) return;
    const rootKey = JSON.stringify(active.scopeRoot);
    if (elementSelection.some((id) => JSON.stringify(id) === rootKey)) return;
    const check = ++scopeCheckRef.current;
    const root = active.scopeRoot;
    void checkScope(elementSelection).then((inside) => {
      if (check !== scopeCheckRef.current) return;
      if (inside.some(Boolean)) return;
      void leaveAll("selection-change").then((left) => {
        if (!left) reselect(root);
      });
    });
  }, [active, elementSelection, checkScope, leaveAll]);

  // Another document: the contexts were resolved before the replace
  // question (ADR 1214); what is left belongs to a document that is gone,
  // and leaves with nothing to keep or revert.
  const docId = useOptionalDocument()?.handle?.docId ?? null;
  const contextDocRef = useRef(docId);
  useEffect(() => {
    if (contextDocRef.current === docId) return;
    contextDocRef.current = docId;
    exitAll();
  }, [docId, exitAll]);

  return <ContextExitPrompt />;
}

/** The panels entering `frame` opens, in ascending priority (the last one
 *  opened is raised last and shows): its own `panelIds`, and the
 *  registered panels whose `contexts` name its type (extensions ADR 1116).
 *  Equal priorities keep their order: declared first. */
export function contextPanels(
  frame: Pick<EditContextFrame, "type" | "panelIds">,
  panels: readonly {
    id: string;
    contexts?: readonly string[];
    priority?: number;
  }[],
): string[] {
  const byId = new Map(panels.map((p) => [p.id, p]));
  const ids = [...frame.panelIds];
  for (const p of panels)
    if (p.contexts?.includes(frame.type) && !ids.includes(p.id)) ids.push(p.id);
  return ids
    .map((id, order) => ({ id, order, rank: byId.get(id)?.priority ?? 0 }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map((p) => p.id);
}
