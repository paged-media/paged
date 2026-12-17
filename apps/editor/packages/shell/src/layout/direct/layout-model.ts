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

// Layout model v2 (Direct Layout plan §3; editor ADR 1251): the arranged
// workspace as data, stored under `paged.layout.v2`:
//
//   { schemaVersion: 2,
//     workspaces: { <name>: { docks: { <side>: { width, groups: [
//       { id, active, tabs: [{ id, order, height, pinned, temporary }] } ] } },
//       lastGroup } },
//     barPins, toolPins, collapsed, autoCollapsed }
//
// · A tab's `id` is the panel's registration id. `order` is its place in
//   its group, `height` the group's height while it shows (null: the
//   group shares the dock), `pinned` keeps the panel open, `temporary`
//   marks a tab opened on demand (a command, the Window menu) rather than
//   placed by the user.
// · A workspace is named; until named workspaces arrive (SH-2) the name is
//   the workflow mode's id, so each mode keeps its own arrangement as the
//   cockpit kept its tabs per mode.
// · `lastGroup` remembers where a closed panel was, so it returns there.
// · Unknown ids and fields are kept: a tab whose panel is not registered
//   (a plugin that did not load) stays in the stored layout and is simply
//   not drawn, and a field a later editor added survives a round trip.
// · Auto-collapse is never stored: `autoCollapsed` is what the responsive
//   allocator hid for want of room, in memory only; `collapsed` is what the
//   user closed.
// · The old cockpit blobs (`paged.cockpit.v1`, `paged.cockpit.docks.v1`)
//   are migrated by panel id on a copy: read, never written or deleted
//   during the rollout, and a layout that cannot be read falls back to the
//   brief's default.
//
// Every operation is pure: it takes a layout and returns the next one. The
// workspace's own undo stack (`createWorkspaceHistory`) keeps the layouts
// it replaced, apart from the document's history (DL-07.02).

import { isRecord } from "../../lib/stored-settings";
import {
  DEFAULT_DOCK_WIDTH,
  DEFAULT_GROUPS,
  type DockSide,
} from "./composition";

export const LAYOUT_SCHEMA_VERSION = 2;

/** Fields a later editor wrote that this one does not know: kept. */
type Unknown = { readonly [field: string]: unknown };

export interface LayoutTab extends Unknown {
  /** The panel's registration id. */
  readonly id: string;
  /** Its place in its group (0-based; renumbered on every change). */
  readonly order: number;
  /** The group's height while this tab shows (CSS px); null shares. */
  readonly height: number | null;
  /** Keep the panel open. */
  readonly pinned: boolean;
  /** Opened on demand, not placed by the user. */
  readonly temporary: boolean;
}

export interface LayoutGroup extends Unknown {
  readonly id: string;
  /** The tab on show; null when the group is empty. */
  readonly active: string | null;
  readonly tabs: readonly LayoutTab[];
}

export interface LayoutDock extends Unknown {
  /** The width the user gave it (CSS px); null is the default. */
  readonly width: number | null;
  readonly groups: readonly LayoutGroup[];
}

export interface WorkspaceLayout extends Unknown {
  /** By side: `left`, `right`; any other key is kept as it was. */
  readonly docks: Readonly<Record<string, LayoutDock>>;
  /** Where each closed panel was: panel id → group id. */
  readonly lastGroup: Readonly<Record<string, string>>;
}

export interface LayoutV2 extends Unknown {
  readonly schemaVersion: typeof LAYOUT_SCHEMA_VERSION;
  readonly workspaces: Readonly<Record<string, WorkspaceLayout>>;
  /** The control bar's pinned controls (the CB track's); kept as stored. */
  readonly barPins: Readonly<Record<string, unknown>>;
  /** The tool rail's pins (the CB track's); kept as stored. */
  readonly toolPins: Readonly<Record<string, unknown>>;
  /** Groups and docks the user closed (`<group id>`, `dock.<side>`). */
  readonly collapsed: readonly string[];
  /** What a narrow window hid: in memory only, never stored. */
  readonly autoCollapsed: readonly string[];
}

// ── the default ──────────────────────────────────────────────────────

function tab(id: string, order: number): LayoutTab {
  return { id, order, height: null, pinned: false, temporary: false };
}

/** The brief's reference arrangement (composition.ts). */
export function defaultWorkspace(): WorkspaceLayout {
  const dock = (side: DockSide): LayoutDock => ({
    width: null,
    groups: DEFAULT_GROUPS[side].map((g) => ({
      id: g.id,
      active: g.tabs[0] ?? null,
      tabs: g.tabs.map(tab),
    })),
  });
  return { docks: { left: dock("left"), right: dock("right") }, lastGroup: {} };
}

/** A layout with no saved workspace: each one starts as the default. */
export function defaultLayout(): LayoutV2 {
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    workspaces: {},
    barPins: {},
    toolPins: {},
    collapsed: [],
    autoCollapsed: [],
  };
}

/** A workspace of `layout`, the default when none is saved under `name`. */
export function workspaceOf(layout: LayoutV2, name: string): WorkspaceLayout {
  return layout.workspaces[name] ?? defaultWorkspace();
}

/** The width a dock is drawn at: the user's, else the brief's default. */
export function dockWidth(ws: WorkspaceLayout, side: DockSide): number {
  return ws.docks[side]?.width ?? DEFAULT_DOCK_WIDTH[side];
}

// ── reading what was stored (field by field, ADR 247) ─────────────────

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

function readTab(raw: unknown, index: number): LayoutTab | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id === "")
    return null;
  return {
    ...raw,
    id: raw.id,
    order: finite(raw.order) ? raw.order : index,
    height: finite(raw.height) && raw.height > 0 ? raw.height : null,
    pinned: raw.pinned === true,
    temporary: raw.temporary === true,
  };
}

function readGroup(raw: unknown, seen: Set<string>): LayoutGroup | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id === "")
    return null;
  const read = (Array.isArray(raw.tabs) ? raw.tabs : [])
    .map(readTab)
    .filter((t): t is LayoutTab => t !== null)
    // Stable: the array order breaks ties.
    .map((t, i) => ({ t, i }))
    .sort((a, b) => a.t.order - b.t.order || a.i - b.i)
    .map(({ t }) => t);
  const tabs: LayoutTab[] = [];
  for (const t of read) {
    // A panel lives in one place: the first group that names it keeps it.
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    tabs.push({ ...t, order: tabs.length });
  }
  const active =
    typeof raw.active === "string" && tabs.some((t) => t.id === raw.active)
      ? raw.active
      : (tabs[0]?.id ?? null);
  return { ...raw, id: raw.id, active, tabs };
}

function readDock(raw: unknown, seen: Set<string>): LayoutDock | null {
  if (!isRecord(raw)) return null;
  const groups: LayoutGroup[] = [];
  const ids = new Set<string>();
  for (const g of Array.isArray(raw.groups) ? raw.groups : []) {
    const group = readGroup(g, seen);
    if (!group || ids.has(group.id)) continue;
    ids.add(group.id);
    groups.push(group);
  }
  return {
    ...raw,
    width: finite(raw.width) && raw.width > 0 ? raw.width : null,
    groups,
  };
}

function readWorkspace(raw: unknown): WorkspaceLayout | null {
  if (!isRecord(raw) || !isRecord(raw.docks)) return null;
  const seen = new Set<string>();
  const docks: Record<string, LayoutDock> = {};
  // The two sides first, so a panel named twice stays where it is drawn.
  const keys = Object.keys(raw.docks).sort((a, b) => sideRank(a) - sideRank(b));
  for (const key of keys) {
    const dock = readDock(raw.docks[key], seen);
    if (dock) docks[key] = dock;
  }
  const lastGroup: Record<string, string> = {};
  if (isRecord(raw.lastGroup))
    for (const [id, group] of Object.entries(raw.lastGroup))
      if (typeof group === "string") lastGroup[id] = group;
  return { ...raw, docks, lastGroup };
}

const sideRank = (key: string) =>
  key === "left" ? 0 : key === "right" ? 1 : 2;

/** A stored layout, or null when it is not one this editor reads (absent,
 *  malformed, another schema version): the caller falls back. */
export function parseLayout(raw: unknown): LayoutV2 | null {
  if (!isRecord(raw) || raw.schemaVersion !== LAYOUT_SCHEMA_VERSION)
    return null;
  const workspaces: Record<string, WorkspaceLayout> = {};
  if (isRecord(raw.workspaces))
    for (const [name, w] of Object.entries(raw.workspaces)) {
      const ws = readWorkspace(w);
      if (ws) workspaces[name] = ws;
    }
  return {
    ...raw,
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    workspaces,
    barPins: isRecord(raw.barPins) ? raw.barPins : {},
    toolPins: isRecord(raw.toolPins) ? raw.toolPins : {},
    collapsed: Array.isArray(raw.collapsed)
      ? raw.collapsed.filter((c): c is string => typeof c === "string")
      : [],
    // Never read back: a temporary collapse is not the user's closure.
    autoCollapsed: [],
  };
}

/** The layout as stored: auto-collapse left out. */
export function serializeLayout(layout: LayoutV2): string {
  return JSON.stringify({ ...layout, autoCollapsed: [] });
}

// ── migrating the cockpit's blobs (on a copy) ─────────────────────────

/** A mode's right-dock tabs, as `paged.cockpit.v1` held them. */
export interface CockpitV1Mode {
  readonly rightTabs: readonly string[];
  readonly activeTab: string | null;
}

/** A mode's dock widths, as `paged.cockpit.docks.v1` held them. */
export interface DocksV1Mode {
  readonly left?: number;
  readonly right?: number;
  readonly form?: number;
  readonly leftPinned?: boolean;
}

/** The group the cockpit's open tabs that have no default home join. */
export const RESTORED_GROUP = "right.restored";

/** A v2 layout from the cockpit's v1 blobs (as their readers checked them;
 *  nothing is written back), or null when there is nothing to migrate.
 *  Each mode becomes a workspace of its name: the brief's default, with
 *  the mode's open tabs that have no place in it in one more right-dock
 *  group (in their order, unknown ids included), the active tab raised
 *  where it lives, and the docks' widths and the left pin kept. */
export function migrateFromV1(
  cockpit: Readonly<Record<string, CockpitV1Mode | undefined>>,
  docks: Readonly<Record<string, DocksV1Mode | undefined>>,
): LayoutV2 | null {
  const modes = [
    ...new Set([...Object.keys(cockpit), ...Object.keys(docks)]),
  ].filter((m) => cockpit[m] !== undefined || docks[m] !== undefined);
  if (modes.length === 0) return null;
  const workspaces: Record<string, WorkspaceLayout> = {};
  for (const mode of modes) {
    let ws = defaultWorkspace();
    const tabs = cockpit[mode];
    if (tabs) {
      const extra = tabs.rightTabs.filter(
        (id, i, all) => all.indexOf(id) === i && !locate(ws, id),
      );
      if (extra.length > 0) {
        const right = ws.docks.right!;
        ws = withDock(ws, "right", {
          ...right,
          groups: [
            ...right.groups,
            { id: RESTORED_GROUP, active: extra[0]!, tabs: extra.map(tab) },
          ],
        });
      }
      if (tabs.activeTab !== null && locate(ws, tabs.activeTab))
        ws = activateTab(ws, tabs.activeTab);
    }
    const widths = docks[mode];
    if (widths) {
      for (const side of ["left", "right"] as const) {
        const px = widths[side];
        if (finite(px) && px > 0) ws = setDockWidth(ws, side, px);
      }
      if (widths.leftPinned === true)
        ws = withDock(ws, "left", { ...ws.docks.left!, pinned: true });
      // The form column is no dock of groups; its width is kept.
      if (finite(widths.form) && widths.form > 0)
        ws = withDock(ws, "form", { width: widths.form, groups: [] });
    }
    workspaces[mode] = ws;
  }
  return { ...defaultLayout(), workspaces };
}

/** What was stored, read in order: v2, else the v1 blobs migrated, else
 *  the default. `v1` is read only when v2 is not usable. */
export function resolveLayout(
  v2: unknown,
  v1: () => {
    cockpit: Readonly<Record<string, CockpitV1Mode | undefined>>;
    docks: Readonly<Record<string, DocksV1Mode | undefined>>;
  },
): { layout: LayoutV2; source: "stored" | "migrated" | "default" } {
  const stored = parseLayout(v2);
  if (stored) return { layout: stored, source: "stored" };
  const old = v1();
  const migrated = migrateFromV1(old.cockpit, old.docks);
  if (migrated) return { layout: migrated, source: "migrated" };
  return { layout: defaultLayout(), source: "default" };
}

// ── operations (pure) ────────────────────────────────────────────────

/** Where a tab is: its dock key, group and index. */
export interface TabPlace {
  readonly dock: string;
  readonly group: LayoutGroup;
  readonly index: number;
}

export function locate(ws: WorkspaceLayout, tabId: string): TabPlace | null {
  for (const [dock, d] of Object.entries(ws.docks))
    for (const group of d.groups) {
      const index = group.tabs.findIndex((t) => t.id === tabId);
      if (index >= 0) return { dock, group, index };
    }
  return null;
}

/** Where a group is: its dock key. */
export function dockOfGroup(ws: WorkspaceLayout, groupId: string) {
  for (const [dock, d] of Object.entries(ws.docks))
    if (d.groups.some((g) => g.id === groupId)) return dock;
  return null;
}

function withDock(
  ws: WorkspaceLayout,
  key: string,
  dock: LayoutDock,
): WorkspaceLayout {
  return { ...ws, docks: { ...ws.docks, [key]: dock } };
}

function mapGroup(
  ws: WorkspaceLayout,
  groupId: string,
  fn: (g: LayoutGroup) => LayoutGroup,
): WorkspaceLayout {
  const key = dockOfGroup(ws, groupId);
  if (key === null) return ws;
  const dock = ws.docks[key]!;
  return withDock(ws, key, {
    ...dock,
    groups: dock.groups.map((g) => (g.id === groupId ? fn(g) : g)),
  });
}

const renumber = (tabs: readonly LayoutTab[]): LayoutTab[] =>
  tabs.map((t, order) => (t.order === order ? t : { ...t, order }));

/** Show `tabId` in its group. */
export function activateTab(
  ws: WorkspaceLayout,
  tabId: string,
): WorkspaceLayout {
  const at = locate(ws, tabId);
  if (!at || at.group.active === tabId) return ws;
  return mapGroup(ws, at.group.id, (g) => ({ ...g, active: tabId }));
}

/** Add a panel to a group and show it. A panel already open anywhere is
 *  shown where it is instead (one tab per panel; DL-07.01). */
export function addTab(
  ws: WorkspaceLayout,
  groupId: string,
  panelId: string,
  options: { temporary?: boolean } = {},
): WorkspaceLayout {
  if (locate(ws, panelId)) return activateTab(ws, panelId);
  if (dockOfGroup(ws, groupId) === null) return ws;
  const lastGroup = Object.fromEntries(
    Object.entries(ws.lastGroup).filter(([id]) => id !== panelId),
  );
  return {
    ...mapGroup(ws, groupId, (g) => ({
      ...g,
      active: panelId,
      tabs: [
        ...g.tabs,
        {
          ...tab(panelId, g.tabs.length),
          temporary: options.temporary === true,
        },
      ],
    })),
    lastGroup,
  };
}

/** Open a panel where it belongs: shown where it is; else in the group it
 *  was closed from; else, as a temporary tab, in the first group of the
 *  side it asks for (a dock without groups gets one). */
export function openTab(
  ws: WorkspaceLayout,
  panelId: string,
  side: DockSide,
): WorkspaceLayout {
  if (locate(ws, panelId)) return activateTab(ws, panelId);
  const last = ws.lastGroup[panelId];
  if (last !== undefined && dockOfGroup(ws, last) !== null)
    return addTab(ws, last, panelId, { temporary: true });
  const dock = ws.docks[side] ?? { width: null, groups: [] };
  const first = dock.groups[0];
  if (first) return addTab(ws, first.id, panelId, { temporary: true });
  const group: LayoutGroup = {
    id: `${side}.opened`,
    active: panelId,
    tabs: [{ ...tab(panelId, 0), temporary: true }],
  };
  return withDock(ws, side, { ...dock, groups: [group] });
}

/** Close a tab: its group shows the neighbour, and the panel remembers
 *  the group so it returns there. */
export function closeTab(ws: WorkspaceLayout, tabId: string): WorkspaceLayout {
  const at = locate(ws, tabId);
  if (!at) return ws;
  const next = mapGroup(ws, at.group.id, (g) => {
    const tabs = renumber(g.tabs.filter((t) => t.id !== tabId));
    const active =
      g.active === tabId
        ? (tabs[Math.max(0, at.index - 1)]?.id ?? null)
        : g.active;
    return { ...g, active, tabs };
  });
  return { ...next, lastGroup: { ...next.lastGroup, [tabId]: at.group.id } };
}

/** Move a tab into a group at `index` (clamped; the end when omitted) and
 *  show it there. The group it left shows its neighbour. */
export function moveTab(
  ws: WorkspaceLayout,
  tabId: string,
  toGroupId: string,
  index?: number,
): WorkspaceLayout {
  const at = locate(ws, tabId);
  if (!at || dockOfGroup(ws, toGroupId) === null) return ws;
  const moving = at.group.tabs[at.index]!;
  let next = ws;
  if (at.group.id !== toGroupId) {
    next = mapGroup(next, at.group.id, (g) => {
      const tabs = renumber(g.tabs.filter((t) => t.id !== tabId));
      const active =
        g.active === tabId
          ? (tabs[Math.max(0, at.index - 1)]?.id ?? null)
          : g.active;
      return { ...g, active, tabs };
    });
  }
  return mapGroup(next, toGroupId, (g) => {
    const rest = g.tabs.filter((t) => t.id !== tabId);
    const at2 = Math.max(0, Math.min(index ?? rest.length, rest.length));
    const tabs = renumber([...rest.slice(0, at2), moving, ...rest.slice(at2)]);
    return { ...g, active: tabId, tabs };
  });
}

/** Pin or unpin a tab (the pin keeps the panel open). */
export function setPinned(
  ws: WorkspaceLayout,
  tabId: string,
  pinned: boolean,
): WorkspaceLayout {
  const at = locate(ws, tabId);
  if (!at) return ws;
  return mapGroup(ws, at.group.id, (g) => ({
    ...g,
    tabs: g.tabs.map((t) =>
      t.id === tabId
        ? { ...t, pinned, temporary: pinned ? false : t.temporary }
        : t,
    ),
  }));
}

/** The width a dock was given (CSS px, rounded). */
export function setDockWidth(
  ws: WorkspaceLayout,
  side: DockSide,
  px: number,
): WorkspaceLayout {
  const dock = ws.docks[side] ?? { width: null, groups: [] };
  return withDock(ws, side, { ...dock, width: Math.round(px) });
}

/** `layout` with the workspace `name` replaced by `fn` of it. */
export function updateWorkspace(
  layout: LayoutV2,
  name: string,
  fn: (ws: WorkspaceLayout) => WorkspaceLayout,
): LayoutV2 {
  const before = workspaceOf(layout, name);
  const after = fn(before);
  if (after === before) return layout;
  return { ...layout, workspaces: { ...layout.workspaces, [name]: after } };
}

// ── the workspace's own undo stack (DL-07.02) ─────────────────────────

export interface WorkspaceHistory {
  /** Remember the layout a change replaced, under the change's label. */
  record(before: LayoutV2, label: string): void;
  /** The layout before the last change (the current one goes to redo). */
  undo(current: LayoutV2): LayoutV2 | null;
  redo(current: LayoutV2): LayoutV2 | null;
  /** What Undo and Redo would undo or redo, or null. */
  undoLabel(): string | null;
  redoLabel(): string | null;
}

/** A separate stack: document Undo never reaches it, and it never reaches
 *  the document. `depth` steps are kept. */
export function createWorkspaceHistory(depth = 50): WorkspaceHistory {
  const past: { layout: LayoutV2; label: string }[] = [];
  const future: { layout: LayoutV2; label: string }[] = [];
  return {
    record(before, label) {
      past.push({ layout: before, label });
      if (past.length > depth) past.shift();
      future.length = 0;
    },
    undo(current) {
      const step = past.pop();
      if (!step) return null;
      future.push({ layout: current, label: step.label });
      return step.layout;
    },
    redo(current) {
      const step = future.pop();
      if (!step) return null;
      past.push({ layout: current, label: step.label });
      return step.layout;
    },
    undoLabel: () => past[past.length - 1]?.label ?? null,
    redoLabel: () => future[future.length - 1]?.label ?? null,
  };
}
