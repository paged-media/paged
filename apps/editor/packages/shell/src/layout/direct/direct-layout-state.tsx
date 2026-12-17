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

// The Direct Layout workspace's arrangement, live: the layout model v2
// (layout-model.ts) held for the mounted body, stored through the editor's
// StorageAdapter (layout-store.ts), with the workspace's own undo stack.
//
// · Changes the user makes to the arrangement (add a panel to a group,
//   close a tab, pin, move) are undo steps of the WORKSPACE: Window ▸ Undo
//   workspace change (`paged.workspace.undo`) takes them back; the
//   document's Undo never does, and this never touches the document
//   (DL-07.02). Showing a tab, opening a panel from a command and resizing
//   a dock are not steps.
// · The editor's panel placement (`cockpitActionsOf(scope)`: the Window
//   menu, the palette, `shell.openPanel`) is bound here while this body is
//   mounted, so a panel opened from anywhere shows in its group, returns to
//   the group it was closed from, or opens as a temporary tab on the side
//   it asks for.
// · The workspace is named after the workflow mode until named workspaces
//   arrive (the brief's 07.04, SH-2).
// · A storage that refuses a read or a write is reported once; the
//   arrangement stays for the session.

import { defineMessages, t } from "@paged-media/strings";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type PropsWithChildren,
} from "react";

import {
  bindCockpitActions,
  CockpitStateBridge,
  type CockpitState,
  type InspectorContext,
} from "../../cockpit/cockpit-state-context";
import {
  scopeOf,
  scoped,
  useEditorScope,
  type EditorScope,
} from "../../state/editor-scope";
import { operationFeedbackOf } from "../../state/operation-feedback";
import { useRegistries } from "../../state/registries-context";
import { useWorkflowMode } from "../../state/workflow-mode-context";
import type { DockSide } from "./composition";
import {
  activateTab,
  addTab,
  closeTab,
  createWorkspaceHistory,
  locate,
  moveTab,
  openTab,
  setDockWidth,
  setPinned,
  updateWorkspace,
  workspaceOf,
  type LayoutV2,
  type WorkspaceHistory,
  type WorkspaceLayout,
} from "./layout-model";
import { loadLayout, saveLayout } from "./layout-store";
import { DL } from "./messages";

defineMessages("menu", {
  "Undo workspace change": "Undo workspace change",
  "Redo workspace change": "Redo workspace change",
});

export const WORKSPACE_UNDO_COMMAND = "paged.workspace.undo";
export const WORKSPACE_REDO_COMMAND = "paged.workspace.redo";

export interface DirectLayoutState {
  /** The workspace's name (the workflow mode's id for now). */
  readonly name: string;
  readonly workspace: WorkspaceLayout;
  readonly layout: LayoutV2;
  /** Show a tab in its group (not an undo step). */
  activate(tabId: string): void;
  /** Add a panel to a group and show it (an undo step). */
  add(groupId: string, panelId: string): void;
  /** Close a tab (an undo step). */
  close(tabId: string): void;
  /** Pin or unpin a tab (an undo step). */
  togglePin(tabId: string): void;
  /** Move a tab into a group at an index (an undo step). */
  move(tabId: string, groupId: string, index?: number): void;
  /** The width a dock was dragged to (not an undo step). */
  resizeDock(side: DockSide, px: number): void;
  undo(): void;
  redo(): void;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  /** The tab that should take the keyboard focus after the last change,
   *  and a counter that changes with each request. */
  readonly focusRequest: { readonly tabId: string; readonly n: number } | null;
}

const DirectLayoutContext = createContext<DirectLayoutState | null>(null);

/** Per editor: the workspace's history and the live undo / redo, for the
 *  commands registered outside the render. */
const CONTROLLER = scoped("directLayoutController", () => ({
  history: createWorkspaceHistory() as WorkspaceHistory,
  undo: null as (() => void) | null,
  redo: null as (() => void) | null,
  reportedFailure: false,
}));

function reportStorageFailure(scope: EditorScope): void {
  const controller = scope.get(CONTROLLER);
  if (controller.reportedFailure) return;
  controller.reportedFailure = true;
  operationFeedbackOf(scope).report({
    action: t(DL.storageAction),
    outcome: "recoverable-failure",
    reason: t(DL.storageRefused),
    document: "unchanged",
    key: "paged.workspace|storage",
    source: "paged.workspace",
  });
}

export function DirectLayoutProvider({ children }: PropsWithChildren) {
  const scope = useEditorScope();
  const registries = useRegistries();
  const { mode } = useWorkflowMode();
  const [loaded] = useState(() => loadLayout(scope));
  const [layout, setLayout] = useState<LayoutV2>(loaded.layout);
  const [labels, setLabels] = useState<{
    undo: string | null;
    redo: string | null;
  }>({ undo: null, redo: null });
  const [focusRequest, setFocusRequest] =
    useState<DirectLayoutState["focusRequest"]>(null);
  const [lastShown, setLastShown] = useState<string | null>(null);
  const [inspectorContext, setInspectorContext] =
    useState<InspectorContext | null>(null);
  const history = scope.get(CONTROLLER).history;
  const name = mode;
  const workspace = workspaceOf(layout, name);

  useEffect(() => {
    if (loaded.failed) reportStorageFailure(scope);
  }, [loaded, scope]);

  const store = (next: LayoutV2) => {
    setLayout(next);
    saveLayout(scope, next, () => reportStorageFailure(scope));
  };
  const syncLabels = () =>
    setLabels({ undo: history.undoLabel(), redo: history.redoLabel() });

  /** Apply a change to the workspace; `step` names an undo step. */
  const change = (
    fn: (ws: WorkspaceLayout) => WorkspaceLayout,
    step: string | null,
    focus: string | null = null,
  ) => {
    const next = updateWorkspace(layout, name, fn);
    if (next === layout) return;
    if (step !== null) {
      history.record(layout, step);
      syncLabels();
    }
    store(next);
    if (focus !== null)
      setFocusRequest((r) => ({ tabId: focus, n: (r?.n ?? 0) + 1 }));
  };
  const title = (panelId: string) =>
    registries.panels.get(panelId)?.title ?? panelId;

  const activate = (tabId: string) => {
    setLastShown(tabId);
    change((ws) => activateTab(ws, tabId), null);
  };
  const add = (groupId: string, panelId: string) => {
    setLastShown(panelId);
    change(
      (ws) => addTab(ws, groupId, panelId),
      t(DL.stepAdd, { panel: title(panelId) }),
      panelId,
    );
  };
  const close = (tabId: string) => {
    const at = locate(workspace, tabId);
    if (!at) return;
    // The keyboard focus goes to the tab its group shows next.
    const after = closeTab(workspace, tabId);
    const next =
      after.docks[at.dock]?.groups.find((g) => g.id === at.group.id)?.active ??
      null;
    change(
      (ws) => closeTab(ws, tabId),
      t(DL.stepClose, { panel: title(tabId) }),
      next,
    );
  };
  const togglePin = (tabId: string) => {
    const at = locate(workspace, tabId);
    if (!at) return;
    const pinned = !at.group.tabs[at.index]!.pinned;
    change(
      (ws) => setPinned(ws, tabId, pinned),
      t(pinned ? DL.stepPin : DL.stepUnpin, { panel: title(tabId) }),
    );
  };
  const move = (tabId: string, groupId: string, index?: number) =>
    change(
      (ws) => moveTab(ws, tabId, groupId, index),
      t(DL.stepMove, { panel: title(tabId) }),
      tabId,
    );
  const resizeDock = (side: DockSide, px: number) =>
    change((ws) => setDockWidth(ws, side, px), null);
  const undo = () => {
    const before = history.undo(layout);
    if (!before) return;
    syncLabels();
    store(before);
  };
  const redo = () => {
    const after = history.redo(layout);
    if (!after) return;
    syncLabels();
    store(after);
  };

  // The editor's panel placement opens panels in the groups.
  const openPanel = (id: string, options?: { activate?: boolean }) => {
    const panel = registries.panels.get(id);
    if (!panel) return;
    const side: DockSide = panel.defaultDock === "left" ? "left" : "right";
    const raise = options?.activate !== false;
    if (raise) setLastShown(id);
    change((ws) => {
      // Opened behind the tab on show (ADR 023's lane): a panel already
      // open stays as it is, a new one joins without being raised.
      if (!raise && locate(ws, id)) return ws;
      const opened = openTab(ws, id, side);
      if (raise) return opened;
      const at = locate(opened, id);
      const shown = at
        ? (ws.docks[at.dock]?.groups.find((g) => g.id === at.group.id)
            ?.active ?? null)
        : null;
      return shown !== null ? activateTab(opened, shown) : opened;
    }, null);
  };
  const live = { openPanel, close, undo, redo, lastShown };
  const latest = useLatest(live);
  useEffect(
    () =>
      bindCockpitActions(scope, {
        openPanel: (id, options) => latest.current.openPanel(id, options),
        closeTab: (id) => latest.current.close(id),
        activeTab: () => latest.current.lastShown,
      }),
    [scope, latest],
  );
  useEffect(() => {
    const controller = scope.get(CONTROLLER);
    controller.undo = () => latest.current.undo();
    controller.redo = () => latest.current.redo();
    return () => {
      controller.undo = null;
      controller.redo = null;
    };
  }, [scope, latest]);
  useWorkspaceHistoryCommands();

  const value: DirectLayoutState = {
    name,
    workspace,
    layout,
    activate,
    add,
    close,
    togglePin,
    move,
    resizeDock,
    undo,
    redo,
    undoLabel: labels.undo,
    redoLabel: labels.redo,
    focusRequest,
  };
  // What reads the cockpit's state (the context toolbar's raise pills,
  // the Properties panel's steer) reads this arrangement's: the right
  // dock's tabs, and the tab shown last.
  const cockpit: CockpitState = {
    rightTabs: (workspace.docks.right?.groups ?? []).flatMap((g) =>
      g.tabs.map((t) => t.id),
    ),
    activeTab: lastShown,
    openPanel,
    activateTab: activate,
    closeTab: close,
    inspectorContext,
    setInspectorContext,
  };
  return (
    <DirectLayoutContext.Provider value={value}>
      <CockpitStateBridge value={cockpit}>{children}</CockpitStateBridge>
    </DirectLayoutContext.Provider>
  );
}

/** A ref to the latest value, written after each render (ADR 229: never
 *  during it). */
function useLatest<T>(value: T): { current: T } {
  const [ref] = useState(() => ({ current: value }));
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** The workspace's history, for Window ▸ Undo / Redo workspace change. */
function useWorkspaceHistoryCommands(): void {
  const registries = useRegistries();
  useEffect(() => {
    const controllerOf = (paged: unknown) => scopeOf(paged).get(CONTROLLER);
    const disposables = [
      registries.commands.register({
        id: WORKSPACE_UNDO_COMMAND,
        title: t(DL.undoWorkspace),
        category: "Window",
        when: (paged) => controllerOf(paged).history.undoLabel() !== null,
        handler: (paged) => controllerOf(paged).undo?.(),
      }),
      registries.commands.register({
        id: WORKSPACE_REDO_COMMAND,
        title: t(DL.redoWorkspace),
        category: "Window",
        when: (paged) => controllerOf(paged).history.redoLabel() !== null,
        handler: (paged) => controllerOf(paged).redo?.(),
      }),
      registries.menus.register({
        path: "Window/Undo workspace change",
        command: WORKSPACE_UNDO_COMMAND,
        order: 2,
        group: "workspace",
      }),
      registries.menus.register({
        path: "Window/Redo workspace change",
        command: WORKSPACE_REDO_COMMAND,
        order: 3,
        group: "workspace",
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);
}

/** The arrangement of the Direct Layout workspace this component is in. */
export function useDirectLayout(): DirectLayoutState {
  const state = useContext(DirectLayoutContext);
  if (!state) throw new Error("useDirectLayout requires DirectLayoutProvider");
  return state;
}

export function useOptionalDirectLayout(): DirectLayoutState | null {
  return useContext(DirectLayoutContext);
}
