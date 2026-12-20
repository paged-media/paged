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

// The docks as the rest of the editor reaches them: the open tabs and the
// verbs that open, raise and close a panel, as a React state for what is
// drawn inside the workspace and as plain functions per editor for what is
// not. The Direct Layout workspace provides both
// (layout/direct/direct-layout-state.tsx); a panel mounted on its own (a
// test, a host) provides its own state.

import { createContext, useContext, type PropsWithChildren } from "react";

import { scoped, useScoped, type EditorScope } from "../state/editor-scope";
import type { TabSnapshot } from "../layout/direct/tab-snapshot";

export interface CockpitState {
  /** The panels open in the docks, in order. */
  openTabs: string[];
  /** The tab shown last (null when none is open). */
  activeTab: string | null;
  /** Open a registered panel and show it; an unknown id is ignored.
   *
   *  `activate: false` OPENS the tab without raising it — the ADR 023
   *  follow-up lane: a context that serves the panel on screen must be
   *  able to add its own tab without taking the shared panel off screen
   *  at the moment it retargets. Default `true`. */
  openPanel(id: string, options?: { activate?: boolean }): void;
  activateTab(id: string): void;
  closeTab(id: string): void;
}

const CockpitStateContext = createContext<CockpitState | null>(null);

/** The docks' panel placement as plain functions, per editor (plan task
 *  E1): the workspace keeps them pointed at the live actions so code
 *  rendered ABOVE it (the panel show/hide commands, the plugin host's
 *  `shell.openPanel`) can reach the docks without context plumbing. Null
 *  while no workspace is mounted. */
export interface CockpitActions {
  openPanel: ((id: string, options?: { activate?: boolean }) => void) | null;
  closeTab: ((id: string) => void) | null;
  /** Show the panel `to` where `from` is and close `from`, in one change. */
  replaceTab: ((from: string, to: string) => void) | null;
  /** The tab shown last, or null. Read by the edit-context controller to
   *  decide whether raising a context's own panels would displace a panel
   *  it serves. */
  activeTab: (() => string | null) | null;
  /** Direct Layout C3 (editor ADR 1256) — what the docks show now, kept by
   *  an edit context to put back on its way out. Null where nothing
   *  keeps temporary tabs (a panel mounted on its own): there leaving a
   *  context leaves the tabs as they are. */
  tabSnapshot: (() => TabSnapshot) | null;
  /** Put the docks back as `snapshot` showed them: a tab opened since that
   *  is still temporary closes (not a workspace undo step), and each group
   *  shows its tab again. A pinned tab stays. */
  restoreTabs: ((snapshot: TabSnapshot) => void) | null;
}

const COCKPIT_ACTIONS = scoped("cockpitActions", (): CockpitActions => ({
  openPanel: null,
  closeTab: null,
  replaceTab: null,
  activeTab: null,
  tabSnapshot: null,
  restoreTabs: null,
}));

/** `scope`'s cockpit actions (one object for the editor's lifetime). */
export function cockpitActionsOf(scope: EditorScope): CockpitActions {
  return scope.get(COCKPIT_ACTIONS);
}

/** Point `scope`'s actions at the mounted docks
 *  (layout/direct/direct-layout-state.tsx); returns the unbind. */
export function bindCockpitActions(
  scope: EditorScope,
  live: {
    openPanel: NonNullable<CockpitActions["openPanel"]>;
    closeTab: NonNullable<CockpitActions["closeTab"]>;
    replaceTab: NonNullable<CockpitActions["replaceTab"]>;
    activeTab: NonNullable<CockpitActions["activeTab"]>;
    tabSnapshot?: CockpitActions["tabSnapshot"];
    restoreTabs?: CockpitActions["restoreTabs"];
  },
): () => void {
  const actions = cockpitActionsOf(scope);
  Object.assign(actions, {
    tabSnapshot: null,
    restoreTabs: null,
    ...live,
  });
  return () => {
    actions.openPanel = null;
    actions.closeTab = null;
    actions.replaceTab = null;
    actions.activeTab = null;
    actions.tabSnapshot = null;
    actions.restoreTabs = null;
  };
}

/** The cockpit actions of the editor this component is mounted in. */
export function useCockpitActions(): CockpitActions {
  return useScoped(COCKPIT_ACTIONS);
}

/** Provide the docks' state to what reads it: the style review's way back,
 *  the debug probe. */
export function CockpitStateBridge({
  value,
  children,
}: PropsWithChildren<{ value: CockpitState }>) {
  return (
    <CockpitStateContext.Provider value={value}>
      {children}
    </CockpitStateContext.Provider>
  );
}

export function useCockpitState(): CockpitState {
  const ctx = useContext(CockpitStateContext);
  if (!ctx) {
    throw new Error("useCockpitState requires CockpitStateBridge");
  }
  return ctx;
}

export function useOptionalCockpitState(): CockpitState | null {
  return useContext(CockpitStateContext);
}
