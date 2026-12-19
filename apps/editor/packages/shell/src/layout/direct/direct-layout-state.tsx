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
// · Each workflow mode shows its own workspace, or a named one the user
//   chose (`selected`, the brief's 07.04). Saving, renaming, replacing,
//   deleting and resetting a named workspace are workspace undo steps;
//   choosing one is not.
// · What the responsive allocator hid for want of room (allocator.ts) is
//   held here in memory, never in the stored layout, so a narrow window
//   never becomes the user's closure: `autoCollapsed`.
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

import { placed } from "../../chrome/menu/placement";
import { openPanelPicker } from "../../chrome/PanelPicker";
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
import type { ModeContribution } from "../../registries/mode";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useWorkflowMode } from "../../state/workflow-mode-context";
import { NOTHING_HIDDEN, sameAllocation, type Allocation } from "./allocator";
import { openAtHome, widenForPanel } from "./panel-home";
import {
  restoreTabSnapshot,
  tabSnapshotOf,
  type TabSnapshot,
} from "./tab-snapshot";
import type { ColumnId, DockSide } from "./composition";
import {
  activateTab,
  addTab,
  applyDestination,
  carryUnrecorded,
  closeTab,
  createWorkspaceHistory,
  deleteNamedWorkspace,
  dockCollapseId,
  INCLUDE_ALL,
  isNamed,
  isNoMove,
  locate,
  modeWorkspace,
  renameNamedWorkspace,
  replaceTab,
  resetArrangement,
  saveNamedWorkspace,
  selectedWorkspace,
  selectWorkspace,
  setCollapsed,
  setDockWidth,
  setGroupHeight,
  setPinned,
  updateWorkspace,
  withAutoCollapsed,
  withWorkspacePins,
  workspaceOf,
  type DockDestination,
  type LayoutV2,
  type ModePanels,
  type WorkspaceHistory,
  type WorkspaceIncludes,
  type WorkspaceLayout,
} from "./layout-model";
import { loadLayout, saveLayout } from "./layout-store";
import { DL } from "./messages";
import { openWorkspaceDialog } from "./workspace-dialog-store";

defineMessages("menu", {
  "Undo workspace change": "Undo workspace change",
  "Redo workspace change": "Redo workspace change",
  "All panels…": "All panels…",
  "Move panel…": "Move panel…",
  "Save workspace as…": "Save workspace as…",
  "Rename workspace…": "Rename workspace…",
  "Delete workspace": "Delete workspace",
  "Reset workspace…": "Reset workspace…",
});

export const WORKSPACE_UNDO_COMMAND = "paged.workspace.undo";
export const WORKSPACE_REDO_COMMAND = "paged.workspace.redo";
/** "Move panel…" for the panel shown last (DL-07.02). */
export const MOVE_PANEL_COMMAND = "paged.workspace.movePanel";
/** "All panels…": the panel picker (DL-07.01). */
export const ALL_PANELS_COMMAND = "paged.workspace.allPanels";
/** Window ▸ Workspace (DL-07.04). */
export const SAVE_WORKSPACE_COMMAND = "paged.workspace.saveAs";
export const RENAME_WORKSPACE_COMMAND = "paged.workspace.rename";
export const DELETE_WORKSPACE_COMMAND = "paged.workspace.delete";
export const RESET_WORKSPACE_COMMAND = "paged.workspace.reset";

export interface DirectLayoutState {
  /** The key of the workspace on show: the workflow mode's id, or the name
   *  of the named workspace the user chose for it. */
  readonly name: string;
  readonly workspace: WorkspaceLayout;
  /** The workspaces shown before in this session. */
  readonly leftBehind: readonly WorkspaceLayout[];
  /** The arrangement, with what the allocator hid in `autoCollapsed`. */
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
  /** Move a tab to a docking destination (one undo step; the tab takes
   *  the focus). `pin` keeps it open there. Returns whether it moved. */
  moveTo(
    tabId: string,
    to: DockDestination,
    options?: { pin?: boolean; announce?: string },
  ): boolean;
  /** The width a dock was dragged to (not an undo step). */
  resizeDock(side: ColumnId, px: number): void;
  /** The height a group was given (null shares; not an undo step). */
  resizeGroup(groupId: string, px: number | null): void;
  /** Close or open a dock (`dock.<side>`) or a group: the user's choice
   *  (an undo step). Opening also lifts what the allocator hid. */
  setClosed(id: string, closed: boolean): void;
  /** What the responsive allocator hides now (memory only). */
  readonly allocation: Allocation;
  /** The allocator's answer for the root as measured (allocation.tsx). */
  setAllocation(next: Allocation): void;
  /** Ids the user opened while the allocator wanted them hidden: kept
   *  open until the window changes class (memory only). */
  readonly keptOpen: readonly string[];
  keepOpen(id: string): void;
  /** Show the workspace `key` (a named one, or a mode's own id). */
  chooseWorkspace(key: string): void;
  /** Save the arrangement on show as a named workspace (an undo step),
   *  replacing one of that name; it is then the one on show. */
  saveWorkspaceAs(name: string, include?: WorkspaceIncludes): void;
  renameWorkspace(from: string, to: string): void;
  deleteWorkspace(name: string): void;
  /** Reset the workspace on show to its default arrangement (an undo
   *  step). */
  resetWorkspace(): void;
  /** What a reset gives the workspace on show. */
  readonly resetTo: WorkspaceLayout;
  /** The workspace `key`, as stored or as it opens. */
  workspaceNamed(key: string): WorkspaceLayout;
  /** Show a panel where it is (or where it belongs) and focus its tab. */
  reveal(panelId: string): void;
  /** The tab "Move panel…" is open for, or null. */
  readonly moveRequest: string | null;
  /** Open (a tab id) or close (null) "Move panel…". */
  requestMove(tabId: string | null): void;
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
  /** Open "Move panel…" for the tab shown last (the command's door). */
  movePanel: null as (() => boolean) | null,
  /** The workspace on show is a saved one (Rename and Delete apply). */
  namedOnShow: (() => false) as () => boolean,
  /** Delete the saved workspace on show (the command's door). */
  deleteOnShow: null as (() => void) | null,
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

/** The panels a mode's workspace opens with, beside the reference docks:
 *  its slots, unless it is the reference arrangement itself. */
function panelsOf(mode: ModeContribution | undefined): ModePanels {
  const slots = mode?.referenceDocks ? undefined : mode?.slots;
  if (!slots) return {};
  return {
    left: slots.left,
    right: slots.tabs ?? (slots.inspector ? [slots.inspector] : []),
  };
}

export function DirectLayoutProvider({ children }: PropsWithChildren) {
  const scope = useEditorScope();
  const registries = useRegistries();
  const { mode, setMode } = useWorkflowMode();
  // A workspace never changed opens with its mode's panels (the modes
  // register in an effect of the shell, which has run when this module has
  // loaded; a later one is read as it registers).
  const modes = useRegistryView(registries.modes);
  const opensWith = (key: string) => modeWorkspace(panelsOf(modes.get(key)));
  const [loaded] = useState(() =>
    loadLayout(scope, (key) => panelsOf(registries.modes.get(key))),
  );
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
  const [allocation, setAllocationState] = useState<Allocation>(NOTHING_HIDDEN);
  const autoCollapsed = allocation.autoCollapsed;
  const [keptOpen, setKeptOpen] = useState<readonly string[]>([]);
  const [moveRequest, requestMove] = useState<string | null>(null);
  const history = scope.get(CONTROLLER).history;
  const name = selectedWorkspace(layout, mode);
  const workspace = workspaceOf(layout, name, opensWith);
  // The workspaces shown so far, whose panels stay mounted (set while
  // rendering, as the cockpit keeps its visited modes' left panels).
  const [visited, setVisited] = useState<readonly string[]>([name]);
  if (!visited.includes(name)) setVisited([...visited, name]);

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
    const next = updateWorkspace(layout, name, fn, opensWith);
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
  const moveTo = (
    tabId: string,
    to: DockDestination,
    options: { pin?: boolean; announce?: string } = {},
  ): boolean => {
    const at = locate(workspace, tabId);
    if (!at) return false;
    const pin = options.pin ?? at.group.tabs[at.index]!.pinned;
    if (
      isNoMove(workspace, tabId, to) &&
      pin === at.group.tabs[at.index]!.pinned
    )
      return false;
    setLastShown(tabId);
    let next = updateWorkspace(
      layout,
      name,
      (ws) => setPinned(applyDestination(ws, tabId, to), tabId, pin),
      opensWith,
    );
    // The moved tab is shown where it went: a dock the user closed, or a
    // group they collapsed, opens to show it.
    const there = locate(workspaceOf(next, name, opensWith), tabId);
    if (there)
      for (const c of [dockCollapseId(there.dock), there.group.id]) {
        next = setCollapsed(next, c, false);
        if (autoCollapsed.includes(c)) keepOpen(c);
      }
    history.record(layout, t(DL.stepMove, { panel: title(tabId) }));
    syncLabels();
    store(next);
    setFocusRequest((r) => ({ tabId, n: (r?.n ?? 0) + 1 }));
    // The move is offered back: Undo in the toast, and Window ▸ Undo
    // workspace change.
    operationFeedbackOf(scope).report({
      action: t(DL.moveAction, { panel: title(tabId) }),
      outcome: "success",
      title: options.announce,
      document: "unchanged",
      prominent: true,
      key: "paged.workspace|move",
      source: "paged.workspace",
      remedy: { label: t(DL.undo), command: WORKSPACE_UNDO_COMMAND },
    });
    return true;
  };
  const move = (tabId: string, groupId: string, index?: number) => {
    moveTo(tabId, { kind: "tab", groupId, index: index ?? Infinity });
  };
  const resizeDock = (side: ColumnId, px: number) =>
    change((ws) => setDockWidth(ws, side, px), null);
  const resizeGroup = (groupId: string, px: number | null) =>
    change((ws) => setGroupHeight(ws, groupId, px), null);
  const setClosed = (id: string, closed: boolean) => {
    const next = setCollapsed(layout, id, closed);
    if (!closed && autoCollapsed.includes(id) && !keptOpen.includes(id))
      setKeptOpen([...keptOpen, id]);
    if (next === layout) return;
    const side = id.startsWith("dock.") ? id.slice("dock.".length) : null;
    const what =
      side === "left"
        ? t(DL.leftDock)
        : side === "right"
          ? t(DL.rightDock)
          : groupName(id);
    history.record(layout, t(closed ? DL.stepHide : DL.stepShow, { what }));
    syncLabels();
    store(next);
  };
  const groupName = (groupId: string) => {
    for (const d of Object.values(workspace.docks))
      for (const g of d.groups)
        if (g.id === groupId) return title(g.active ?? g.tabs[0]?.id ?? "");
    return groupId;
  };
  const setAllocation = (next: Allocation) => {
    if (!sameAllocation(allocation, next)) setAllocationState(next);
    // A keep the allocator would not need any more (the room came back)
    // lapses: the next narrowing hides it again.
    const kept = keptOpen.filter((id) => next.wanted.includes(id));
    if (kept.length !== keptOpen.length) setKeptOpen(kept);
  };
  const keepOpen = (id: string) => {
    if (!keptOpen.includes(id)) setKeptOpen([...keptOpen, id]);
  };

  /** A whole-layout change of the named workspaces (an undo step). */
  const changeLayout = (next: LayoutV2, step: string, sized?: string) => {
    if (next === layout) return;
    history.record(layout, step, sized);
    syncLabels();
    store(next);
  };
  const chooseWorkspace = (key: string) => {
    const target = layout.workspaces[key];
    const targetMode = isNamed(target) ? target.mode : key;
    let next = selectWorkspace(layout, targetMode, key);
    if (target) next = withWorkspacePins(next, target);
    store(next);
    if (targetMode !== mode) setMode(targetMode);
  };
  const saveWorkspaceAs = (
    wsName: string,
    include: WorkspaceIncludes = INCLUDE_ALL,
  ) => {
    const key = wsName.trim();
    if (key === "") return;
    const modeIds = registries.modes.list().map((m) => m.id);
    let next = saveNamedWorkspace(
      layout,
      key,
      workspace,
      mode,
      include,
      modeIds,
    );
    next = selectWorkspace(
      next,
      mode,
      isNamed(next.workspaces[key]) ? key : mode,
    );
    changeLayout(next, t(DL.stepSaveWorkspace, { name: key }));
  };
  const renameWorkspace = (from: string, to: string) =>
    changeLayout(
      renameNamedWorkspace(layout, from, to),
      t(DL.stepRenameWorkspace, { name: to.trim() }),
    );
  const deleteWorkspace = (wsName: string) => {
    const next = deleteNamedWorkspace(layout, wsName);
    if (next === layout) return;
    changeLayout(next, t(DL.stepDeleteWorkspace, { name: wsName }));
    // A saved workspace goes in one choice: the toast offers it back.
    operationFeedbackOf(scope).report({
      action: t(DL.deletedWorkspace, { name: wsName }),
      outcome: "success",
      document: "unchanged",
      prominent: true,
      key: "paged.workspace|delete",
      source: "paged.workspace",
      remedy: { label: t(DL.undo), command: WORKSPACE_UNDO_COMMAND },
    });
  };
  const resetTo = resetArrangement(
    workspace,
    opensWith(isNamed(workspace) ? workspace.mode : name),
  );
  // A reset sets the workspace's sizes too: undoing it brings the widths
  // and heights back (the brief's 12.07).
  const resetWorkspace = () =>
    changeLayout(
      updateWorkspace(layout, name, () => resetTo, opensWith),
      t(DL.stepResetWorkspace),
      name,
    );
  // Sizes and the tab on show are no steps: Undo and Redo leave them,
  // but for the workspace a reset sized.
  const undo = () => {
    const sized = history.undoSized();
    const before = history.undo(layout);
    if (!before) return;
    syncLabels();
    store(carryUnrecorded(layout, before, sized, opensWith));
  };
  const redo = () => {
    const sized = history.redoSized();
    const after = history.redo(layout);
    if (!after) return;
    syncLabels();
    store(carryUnrecorded(layout, after, sized, opensWith));
  };

  // The editor's panel placement opens panels in the groups. A panel
  // raised is shown: its dock and its group open again if the user closed
  // them, and stay open if a narrow window had hidden them.
  const openPanel = (
    id: string,
    options?: { activate?: boolean; focus?: boolean },
  ) => {
    const panel = registries.panels.get(id);
    if (!panel) return;
    const side: DockSide = panel.defaultDock === "left" ? "left" : "right";
    const raise = options?.activate !== false;
    if (raise) setLastShown(id);
    const open = (ws: WorkspaceLayout) => {
      // Opened behind the tab on show (ADR 023's lane): a panel already
      // open stays as it is, a new one joins without being raised.
      if (!raise && locate(ws, id)) return ws;
      // Extensions ADR 1116: a panel's home names the group it joins, and
      // its minimum width widens the dock that shows it.
      const opened = widenForPanel(
        openAtHome(ws, id, panel.home, side),
        id,
        panel.minWidth,
      );
      if (raise) return opened;
      const at = locate(opened, id);
      const shown = at
        ? (ws.docks[at.dock]?.groups.find((g) => g.id === at.group.id)
            ?.active ?? null)
        : null;
      return shown !== null ? activateTab(opened, shown) : opened;
    };
    let next = updateWorkspace(layout, name, open, opensWith);
    if (raise) {
      const at = locate(workspaceOf(next, name, opensWith), id);
      if (at)
        for (const c of [dockCollapseId(at.dock), at.group.id]) {
          next = setCollapsed(next, c, false);
          if (autoCollapsed.includes(c)) keepOpen(c);
        }
    }
    if (next !== layout) store(next);
    if (options?.focus)
      setFocusRequest((r) => ({ tabId: id, n: (r?.n ?? 0) + 1 }));
  };
  /** `to` where `from` is (a family of panels is one browser); no workspace
   *  step, as showing another tab is none. */
  const replace = (from: string, to: string) => {
    if (!registries.panels.get(to)) return;
    if (!locate(workspace, from)) return openPanel(to);
    setLastShown(to);
    change((ws) => replaceTab(ws, from, to), null);
  };
  /** Show a panel and give its tab the keyboard focus (the All panels
   *  picker: reopening an open panel focuses its tab, DL-07.01). */
  const reveal = (id: string) => openPanel(id, { focus: true });
  const movePanel = () => {
    if (lastShown === null || !locate(workspace, lastShown)) return false;
    requestMove(lastShown);
    return true;
  };
  const namedOnShow = isNamed(layout.workspaces[name]);
  const live = {
    openPanel,
    close,
    replace,
    tabSnapshot: () => tabSnapshotOf(workspace),
    restoreTabs: (snapshot: TabSnapshot) =>
      change((ws) => restoreTabSnapshot(ws, snapshot), null),
    undo,
    redo,
    lastShown,
    movePanel,
    namedOnShow,
    deleteOnShow: () => deleteWorkspace(name),
  };
  const shownLayout = withAutoCollapsed(layout, autoCollapsed);
  const latest = useLatest(live);
  useEffect(
    () =>
      bindCockpitActions(scope, {
        openPanel: (id, options) => latest.current.openPanel(id, options),
        closeTab: (id) => latest.current.close(id),
        replaceTab: (from, to) => latest.current.replace(from, to),
        activeTab: () => latest.current.lastShown,
        tabSnapshot: () => latest.current.tabSnapshot(),
        restoreTabs: (snapshot) => latest.current.restoreTabs(snapshot),
      }),
    [scope, latest],
  );
  useEffect(() => {
    const controller = scope.get(CONTROLLER);
    controller.undo = () => latest.current.undo();
    controller.redo = () => latest.current.redo();
    controller.movePanel = () => latest.current.movePanel();
    controller.namedOnShow = () => latest.current.namedOnShow;
    controller.deleteOnShow = () => latest.current.deleteOnShow();
    return () => {
      controller.undo = null;
      controller.redo = null;
      controller.movePanel = null;
      controller.namedOnShow = () => false;
      controller.deleteOnShow = null;
    };
  }, [scope, latest]);
  useWorkspaceHistoryCommands();

  const value: DirectLayoutState = {
    name,
    workspace,
    leftBehind: visited
      .filter((key) => key !== name)
      .map((key) => workspaceOf(layout, key, opensWith)),
    layout: shownLayout,
    activate,
    add,
    close,
    togglePin,
    move,
    moveTo,
    resizeDock,
    resizeGroup,
    setClosed,
    allocation,
    setAllocation,
    keptOpen,
    keepOpen,
    chooseWorkspace,
    saveWorkspaceAs,
    renameWorkspace,
    deleteWorkspace,
    resetWorkspace,
    resetTo,
    workspaceNamed: (key) => workspaceOf(layout, key, opensWith),
    reveal,
    moveRequest,
    requestMove,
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

/** The workspace's commands and their rows: Window ▸ Find panel…, the
 *  Workspace submenu (save, rename, delete, undo and redo a workspace
 *  change, move a panel) and Reset current workspace… (the Direct body's
 *  own rows, `body: "direct"` in the Window placement table: the cockpit's
 *  menus never show them). */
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
      registries.commands.register({
        id: MOVE_PANEL_COMMAND,
        title: t(DL.movePanelCommand),
        category: "Window",
        handler: (paged) => {
          controllerOf(paged).movePanel?.();
        },
      }),
      registries.commands.register({
        id: ALL_PANELS_COMMAND,
        title: t(DL.allPanelsCommand),
        category: "Window",
        handler: (paged) => openPanelPicker(scopeOf(paged), null),
      }),
      registries.menus.register(placed(ALL_PANELS_COMMAND)),
      registries.commands.register({
        id: SAVE_WORKSPACE_COMMAND,
        title: t(DL.saveWorkspaceAs),
        category: "Window",
        handler: (paged) => openWorkspaceDialog(scopeOf(paged), "save"),
      }),
      registries.commands.register({
        id: RENAME_WORKSPACE_COMMAND,
        title: t(DL.renameWorkspace),
        category: "Window",
        when: (paged) => controllerOf(paged).namedOnShow(),
        handler: (paged) => openWorkspaceDialog(scopeOf(paged), "rename"),
      }),
      registries.commands.register({
        id: DELETE_WORKSPACE_COMMAND,
        title: t(DL.deleteWorkspace),
        category: "Window",
        when: (paged) => controllerOf(paged).namedOnShow(),
        handler: (paged) => controllerOf(paged).deleteOnShow?.(),
      }),
      registries.commands.register({
        id: RESET_WORKSPACE_COMMAND,
        title: t(DL.resetWorkspace),
        category: "Window",
        handler: (paged) => openWorkspaceDialog(scopeOf(paged), "reset"),
      }),
      // Window ▸ Workspace and Reset current workspace… (the Window
      // placement table; the chooser's rows are `useWorkspaceChooserRows`).
      ...[
        SAVE_WORKSPACE_COMMAND,
        RENAME_WORKSPACE_COMMAND,
        DELETE_WORKSPACE_COMMAND,
        WORKSPACE_UNDO_COMMAND,
        WORKSPACE_REDO_COMMAND,
        MOVE_PANEL_COMMAND,
        RESET_WORKSPACE_COMMAND,
      ].map((command) => registries.menus.register(placed(command))),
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
