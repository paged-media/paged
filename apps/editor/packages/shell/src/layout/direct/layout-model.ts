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
// · A workspace is named. Each workflow mode keeps its own arrangement
//   under its id, as the workspace before it kept its tabs per mode; a workspace the
//   user saves (DL-07.04) is keyed by its name and marked `named`, with the
//   mode it was saved in and the pins it includes, and `selected` says
//   which one each mode shows.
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
import type { ApplicationDocks } from "../../profile/types";
import {
  DEFAULT_DOCK_WIDTH,
  DEFAULT_GROUPS,
  type ColumnId,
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

/** The panels a workflow mode brings to its workspace (its `slots`,
 *  registries/mode.ts): the left one, and the right ones in order. */
export interface ModePanels {
  readonly left?: string;
  readonly right?: readonly string[];
  /** An application's own arrangement, in place of the brief's. */
  readonly docks?: ApplicationDocks;
}

/** The arrangement an application opens with (editor ADR 1268). */
function applicationWorkspace(docks: ApplicationDocks): WorkspaceLayout {
  const dock = (side: DockSide): LayoutDock => ({
    width: docks.width?.[side] ?? null,
    groups: (docks[side] ?? [])
      .filter((tabs) => tabs.length > 0)
      .map((tabs, i) => ({
        id: `${side}.application.${i}`,
        active: tabs[0]!,
        tabs: tabs.map(tab),
      })),
  });
  return { docks: { left: dock("left"), right: dock("right") }, lastGroup: {} };
}

/** The group each dock gives a mode's own panels, above the brief's. */
export const MODE_GROUPS: Readonly<Record<DockSide, string>> = {
  left: "left.mode",
  right: "right.mode",
};

/** The arrangement a mode's workspace opens with: the brief's groups, and
 *  above them, in one group of their own, the mode's panels that have no
 *  place in those. The first panel of each side is shown where it lives. */
export function modeWorkspace(panels: ModePanels = {}): WorkspaceLayout {
  if (panels.docks) return applicationWorkspace(panels.docks);
  let ws = defaultWorkspace();
  const bySide = {
    left: panels.left === undefined ? [] : [panels.left],
    right: panels.right ?? [],
  };
  for (const side of ["left", "right"] as const) {
    const ids = bySide[side];
    const own = ids.filter((id, i) => ids.indexOf(id) === i && !locate(ws, id));
    if (own.length > 0) {
      const dock = ws.docks[side]!;
      const group: LayoutGroup = {
        id: MODE_GROUPS[side],
        active: own[0]!,
        tabs: own.map(tab),
      };
      ws = withDock(ws, side, { ...dock, groups: [group, ...dock.groups] });
    }
    if (ids[0] !== undefined) ws = activateTab(ws, ids[0]);
  }
  return ws;
}

/** What a workspace that was never changed shows, by its name. */
export type OpensWith = (name: string) => WorkspaceLayout;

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

/** A workspace of `layout`; what it opens with when none is saved under
 *  `name`. */
export function workspaceOf(
  layout: LayoutV2,
  name: string,
  opensWith: OpensWith = defaultWorkspace,
): WorkspaceLayout {
  return layout.workspaces[name] ?? opensWith(name);
}

/** What the workspaces left behind (`others`) keep mounted on `side`: by
 *  group, the panels they hold there that `now` shows nowhere. Hidden, they
 *  keep their state until their workspace is on show again (ADR 240). */
export function parkedPanels(
  now: WorkspaceLayout,
  others: readonly WorkspaceLayout[],
  side: DockSide,
): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, string[]>();
  const taken = new Set<string>();
  for (const ws of others)
    for (const g of ws.docks[side]?.groups ?? [])
      for (const { id } of g.tabs) {
        if (taken.has(id) || locate(now, id)) continue;
        taken.add(id);
        out.set(g.id, [...(out.get(g.id) ?? []), id]);
      }
  return out;
}

/** The width a dock is drawn at: the user's, else the brief's default. */
export function dockWidth(ws: WorkspaceLayout, side: ColumnId): number {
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

// ── migrating the older workspace's blobs (on a copy) ────────────────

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

/** The group its open tabs that have no default home join. */
export const RESTORED_GROUP = "right.restored";

/** A v2 layout from the older workspace's v1 blobs (as their readers checked them;
 *  nothing is written back), or null when there is nothing to migrate.
 *  Each mode becomes a workspace of its name: the brief's default and the
 *  mode's left panel, with the mode's open tabs that have no place in it in
 *  one more right-dock group (in their order, unknown ids included), the
 *  active tab raised where it lives, and the docks' widths and the left pin
 *  kept. A mode with no stored tabs opens with its own (`panelsOf`). */
export function migrateFromV1(
  cockpit: Readonly<Record<string, CockpitV1Mode | undefined>>,
  docks: Readonly<Record<string, DocksV1Mode | undefined>>,
  panelsOf: (mode: string) => ModePanels = () => ({}),
): LayoutV2 | null {
  const modes = [
    ...new Set([...Object.keys(cockpit), ...Object.keys(docks)]),
  ].filter((m) => cockpit[m] !== undefined || docks[m] !== undefined);
  if (modes.length === 0) return null;
  const workspaces: Record<string, WorkspaceLayout> = {};
  for (const mode of modes) {
    const tabs = cockpit[mode];
    const panels = panelsOf(mode);
    let ws = modeWorkspace(tabs ? { left: panels.left } : panels);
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
  panelsOf?: (mode: string) => ModePanels,
): { layout: LayoutV2; source: "stored" | "migrated" | "default" } {
  const stored = parseLayout(v2);
  if (stored) return { layout: stored, source: "stored" };
  const old = v1();
  const migrated = migrateFromV1(old.cockpit, old.docks, panelsOf);
  if (migrated) return { layout: migrated, source: "migrated" };
  return { layout: defaultLayout(), source: "default" };
}

/** `layout` with each retired panel's tab read as the panel that replaces
 *  it (`PANEL_RENAMES`, from the app's deprecated ids), or dropped (a null
 *  replacement, or a replacement the workspace already shows). A group
 *  left with no tab is dropped. Unchanged when nothing is renamed. */
export function renamePanels(
  layout: LayoutV2,
  renames: ReadonlyMap<string, string | null>,
): LayoutV2 {
  if (renames.size === 0) return layout;
  let changed = false;
  const workspaces: Record<string, WorkspaceLayout> = {};
  for (const [key, ws] of Object.entries(layout.workspaces)) {
    const shown = new Set<string>();
    for (const d of Object.values(ws.docks))
      for (const g of d.groups)
        for (const t of g.tabs) if (!renames.has(t.id)) shown.add(t.id);
    const docks: Record<string, LayoutDock> = {};
    for (const [side, d] of Object.entries(ws.docks)) {
      const groups: LayoutGroup[] = [];
      for (const g of d.groups) {
        if (!g.tabs.some((t) => renames.has(t.id))) {
          groups.push(g);
          continue;
        }
        changed = true;
        const tabs: LayoutTab[] = [];
        for (const t of g.tabs) {
          const id = renames.has(t.id) ? renames.get(t.id)! : t.id;
          if (id === null) continue;
          if (id !== t.id && shown.has(id)) continue;
          shown.add(id);
          tabs.push({ ...t, id, order: tabs.length });
        }
        if (tabs.length === 0) continue;
        const wanted =
          g.active !== null && renames.has(g.active)
            ? renames.get(g.active)!
            : g.active;
        const active = tabs.some((t) => t.id === wanted) ? wanted : tabs[0]!.id;
        groups.push({ ...g, tabs, active });
      }
      docks[side] = { ...d, groups };
    }
    workspaces[key] = { ...ws, docks };
  }
  return changed ? { ...layout, workspaces } : layout;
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

/** Show the panel `to` where `from` is and close `from`: the tab keeps its
 *  place, its height and its pin. `to` open elsewhere moves here. */
export function replaceTab(
  ws: WorkspaceLayout,
  from: string,
  to: string,
): WorkspaceLayout {
  if (from === to || !locate(ws, from)) return ws;
  const cleared = locate(ws, to) ? closeTab(ws, to) : ws;
  const at = locate(cleared, from)!;
  const next = mapGroup(cleared, at.group.id, (g) => ({
    ...g,
    active: to,
    tabs: g.tabs.map((t) => (t.id === from ? { ...t, id: to } : t)),
  }));
  const lastGroup = Object.fromEntries(
    Object.entries(next.lastGroup).filter(([id]) => id !== to),
  );
  return { ...next, lastGroup: { ...lastGroup, [from]: at.group.id } };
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
  side: ColumnId,
  px: number,
): WorkspaceLayout {
  const dock = ws.docks[side] ?? { width: null, groups: [] };
  return withDock(ws, side, { ...dock, width: Math.round(px) });
}

// ── docking (DL-07.02) ───────────────────────────────────────────────

/** Where a moved tab can go: into a group's tab strip at an index, or into
 *  a new group of its own at a place in a dock's column of groups. */
export type DockDestination =
  | { readonly kind: "tab"; readonly groupId: string; readonly index: number }
  | { readonly kind: "group"; readonly dock: string; readonly index: number };

/** A group id of `dock` that no group of the workspace has. */
function freshGroupId(ws: WorkspaceLayout, dock: string): string {
  const taken = new Set(
    Object.values(ws.docks).flatMap((d) => d.groups.map((g) => g.id)),
  );
  for (let n = 1; ; n++) {
    const id = `${dock}.group-${n}`;
    if (!taken.has(id)) return id;
  }
}

/** Drop the groups a move emptied, unless a closed panel still remembers
 *  one as the place it returns to. */
function pruneEmptyGroups(
  ws: WorkspaceLayout,
  emptied: ReadonlySet<string>,
): WorkspaceLayout {
  const remembered = new Set(Object.values(ws.lastGroup));
  let next = ws;
  for (const [key, dock] of Object.entries(ws.docks)) {
    const groups = dock.groups.filter(
      (g) => g.tabs.length > 0 || remembered.has(g.id) || !emptied.has(g.id),
    );
    if (groups.length !== dock.groups.length)
      next = withDock(next, key, { ...dock, groups });
  }
  return next;
}

/** Move a tab into a new group at `index` in `dock`'s column (clamped) and
 *  show it there; the group it left shows its neighbour, and is dropped if
 *  the move emptied it. */
export function moveTabToNewGroup(
  ws: WorkspaceLayout,
  tabId: string,
  dock: string,
  index: number,
): WorkspaceLayout {
  const at = locate(ws, tabId);
  if (!at) return ws;
  const moving = { ...at.group.tabs[at.index]!, order: 0 };
  const id = freshGroupId(ws, dock);
  // Out of the old group first, so the index counts the column as drawn
  // after the move.
  let next = mapGroup(ws, at.group.id, (g) => {
    const tabs = renumber(g.tabs.filter((t) => t.id !== tabId));
    const active =
      g.active === tabId
        ? (tabs[Math.max(0, at.index - 1)]?.id ?? null)
        : g.active;
    return { ...g, active, tabs };
  });
  next = pruneEmptyGroups(next, new Set([at.group.id]));
  const target = next.docks[dock] ?? { width: null, groups: [] };
  const i = Math.max(0, Math.min(index, target.groups.length));
  const group: LayoutGroup = { id, active: tabId, tabs: [moving] };
  return withDock(next, dock, {
    ...target,
    groups: [...target.groups.slice(0, i), group, ...target.groups.slice(i)],
  });
}

/** Move a tab to a destination; a move into the group it is in reorders,
 *  and leaving a group empty drops it. */
export function applyDestination(
  ws: WorkspaceLayout,
  tabId: string,
  to: DockDestination,
): WorkspaceLayout {
  if (to.kind === "group")
    return moveTabToNewGroup(ws, tabId, to.dock, to.index);
  const at = locate(ws, tabId);
  if (!at) return ws;
  // An index counts the strip as drawn, the moving tab included: after
  // taking it out, a later gap is one to the left.
  const index =
    at.group.id === to.groupId && to.index > at.index ? to.index - 1 : to.index;
  const moved = moveTab(ws, tabId, to.groupId, index);
  return pruneEmptyGroups(moved, new Set([at.group.id]));
}

/** Whether moving `tabId` to `to` would change nothing. */
export function isNoMove(
  ws: WorkspaceLayout,
  tabId: string,
  to: DockDestination,
): boolean {
  const at = locate(ws, tabId);
  if (!at) return true;
  if (to.kind === "group") {
    // A new group made of a group's only tab, next to where it is.
    if (at.group.tabs.length !== 1 || at.dock !== to.dock) return false;
    const i = ws.docks[at.dock]!.groups.findIndex((g) => g.id === at.group.id);
    return to.index === i || to.index === i + 1;
  }
  return (
    to.groupId === at.group.id &&
    (to.index === at.index || to.index === at.index + 1)
  );
}

/** The height of a group while its shown tab shows (CSS px, rounded; null
 *  shares the dock's height with the other groups). */
export function setGroupHeight(
  ws: WorkspaceLayout,
  groupId: string,
  px: number | null,
): WorkspaceLayout {
  return mapGroup(ws, groupId, (g) => {
    const shown = g.active ?? g.tabs[0]?.id ?? null;
    if (shown === null) return g;
    const height = px === null ? null : Math.round(px);
    return {
      ...g,
      tabs: g.tabs.map((t) => (t.id === shown ? { ...t, height } : t)),
    };
  });
}

/** The height a group is drawn at while its shown tab shows, or null. */
export function groupHeight(group: LayoutGroup): number | null {
  const shown = group.active ?? group.tabs[0]?.id ?? null;
  return group.tabs.find((t) => t.id === shown)?.height ?? null;
}

// ── what the user closed (never what a narrow window hid) ────────────

/** The `collapsed` id of a dock (a group's is its own id). */
export const dockCollapseId = (side: string) => `dock.${side}`;

/** Close or open a dock or a group: the user's choice, stored. */
export function setCollapsed(
  layout: LayoutV2,
  id: string,
  collapsed: boolean,
): LayoutV2 {
  const has = layout.collapsed.includes(id);
  if (has === collapsed) return layout;
  return {
    ...layout,
    collapsed: collapsed
      ? [...layout.collapsed, id]
      : layout.collapsed.filter((c) => c !== id),
  };
}

/** The memory-only record of what the allocator hid (never stored). */
export function withAutoCollapsed(
  layout: LayoutV2,
  ids: readonly string[],
): LayoutV2 {
  const same =
    ids.length === layout.autoCollapsed.length &&
    ids.every((id, i) => layout.autoCollapsed[i] === id);
  return same ? layout : { ...layout, autoCollapsed: [...ids] };
}

// ── named workspaces (DL-07.04) ──────────────────────────────────────

/** What a named workspace keeps beside its panel groups, their order and
 *  the docks' widths, which it always keeps (the brief's "Include in this
 *  workspace"). Publications, selections, drafts and proof settings are
 *  never part of a workspace. */
export interface WorkspaceIncludes {
  /** The tool rail's pins and family choices (the CB track's). */
  readonly toolPins: boolean;
  /** The control bar's order and pins (the CB track's). */
  readonly barPins: boolean;
}

export const INCLUDE_ALL: WorkspaceIncludes = {
  toolPins: true,
  barPins: true,
};

/** A workspace the user named and saved. Its key in `workspaces` is its
 *  name; `mode` is the workflow mode it was saved in, which choosing it
 *  restores. */
export interface NamedWorkspace extends WorkspaceLayout {
  readonly named: true;
  readonly mode: string;
  readonly include: WorkspaceIncludes;
  readonly barPins?: Readonly<Record<string, unknown>>;
  readonly toolPins?: Readonly<Record<string, unknown>>;
}

export function isNamed(ws: WorkspaceLayout | undefined): ws is NamedWorkspace {
  return ws?.named === true && typeof ws.mode === "string";
}

/** The user's named workspaces, by name, in name order. */
export function namedWorkspaces(
  layout: LayoutV2,
): { readonly name: string; readonly workspace: NamedWorkspace }[] {
  return Object.entries(layout.workspaces)
    .filter((e): e is [string, NamedWorkspace] => isNamed(e[1]))
    .map(([name, workspace]) => ({ name, workspace }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Which workspace each workflow mode shows (by key): a mode's own
 *  workspace unless the user chose a named one. Stored as `selected`. */
export function selectedWorkspace(layout: LayoutV2, mode: string): string {
  const raw = layout.selected;
  const key = isRecord(raw) ? raw[mode] : undefined;
  return typeof key === "string" && isNamed(layout.workspaces[key])
    ? key
    : mode;
}

/** Show the workspace `key` in `mode` (a mode's own key returns to it). */
export function selectWorkspace(
  layout: LayoutV2,
  mode: string,
  key: string,
): LayoutV2 {
  const raw = isRecord(layout.selected) ? layout.selected : {};
  const selected: Record<string, unknown> = { ...raw };
  if (key === mode) delete selected[mode];
  else selected[mode] = key;
  return { ...layout, selected };
}

/** Normalised for comparison: two names that differ only in case or outer
 *  space are the same workspace to the user. */
export const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** The existing workspace (its key) a name collides with, among the named
 *  ones and the modes' titles, or null. */
export function nameTaken(
  layout: LayoutV2,
  name: string,
  modes: readonly { readonly id: string; readonly title: string }[],
  except?: string,
): string | null {
  for (const m of modes)
    if (m.id !== except && (sameName(m.title, name) || sameName(m.id, name)))
      return m.id;
  for (const { name: key } of namedWorkspaces(layout))
    if (key !== except && sameName(key, name)) return key;
  return null;
}

/** Save `ws` (the arrangement on show) as the named workspace `name`, from
 *  `mode`, replacing any workspace of that key. The arrangement is the
 *  user's: what a narrow window hid is not in it (that lives in
 *  `autoCollapsed`, never here). */
export function saveNamedWorkspace(
  layout: LayoutV2,
  name: string,
  ws: WorkspaceLayout,
  mode: string,
  include: WorkspaceIncludes = INCLUDE_ALL,
  modeIds: readonly string[] = [],
): LayoutV2 {
  const key = name.trim();
  const arrangement = arrangementOf(ws);
  // A mode's own workspace saved under its id stays the mode's (not a
  // named one), stored or not yet: a Replace onto it replaces its
  // arrangement.
  const existing = layout.workspaces[key];
  const target: WorkspaceLayout =
    modeIds.includes(key) || (existing && !isNamed(existing))
      ? arrangement
      : ({
          ...arrangement,
          named: true,
          mode,
          include,
          ...(include.barPins ? { barPins: layout.barPins } : {}),
          ...(include.toolPins ? { toolPins: layout.toolPins } : {}),
        } satisfies NamedWorkspace);
  return {
    ...layout,
    workspaces: { ...layout.workspaces, [key]: target },
  };
}

/** A workspace's arrangement without what makes it a named one. */
function arrangementOf(ws: WorkspaceLayout): WorkspaceLayout {
  const own = new Set(["named", "mode", "include", "barPins", "toolPins"]);
  const rest = Object.fromEntries(
    Object.entries(ws).filter(([k]) => !own.has(k)),
  );
  return { ...rest, docks: ws.docks, lastGroup: ws.lastGroup };
}

/** Rename a named workspace; the modes that showed it show it under its
 *  new name. */
export function renameNamedWorkspace(
  layout: LayoutV2,
  from: string,
  to: string,
): LayoutV2 {
  const ws = layout.workspaces[from];
  const key = to.trim();
  if (!isNamed(ws) || key === "" || key === from) return layout;
  const workspaces: Record<string, WorkspaceLayout> = {};
  for (const [k, v] of Object.entries(layout.workspaces))
    if (k !== from) workspaces[k] = v;
  workspaces[key] = ws;
  const selected: Record<string, unknown> = {};
  if (isRecord(layout.selected))
    for (const [mode, k] of Object.entries(layout.selected))
      selected[mode] = k === from ? key : k;
  return { ...layout, workspaces, selected };
}

/** Delete a named workspace; a mode that showed it returns to its own. */
export function deleteNamedWorkspace(layout: LayoutV2, name: string): LayoutV2 {
  if (!isNamed(layout.workspaces[name])) return layout;
  const workspaces: Record<string, WorkspaceLayout> = {};
  for (const [k, v] of Object.entries(layout.workspaces))
    if (k !== name) workspaces[k] = v;
  const selected: Record<string, unknown> = {};
  if (isRecord(layout.selected))
    for (const [mode, k] of Object.entries(layout.selected))
      if (k !== name) selected[mode] = k;
  return { ...layout, workspaces, selected };
}

/** The pins a named workspace brings back when it is chosen. */
export function withWorkspacePins(
  layout: LayoutV2,
  ws: WorkspaceLayout,
): LayoutV2 {
  if (!isNamed(ws)) return layout;
  return {
    ...layout,
    ...(ws.include.barPins && ws.barPins ? { barPins: ws.barPins } : {}),
    ...(ws.include.toolPins && ws.toolPins ? { toolPins: ws.toolPins } : {}),
  };
}

/** The arrangement a reset gives: what the workspace opened with (`fresh`)
 *  for a mode's own; a named one keeps its name, mode and includes. */
export function resetArrangement(
  ws: WorkspaceLayout,
  fresh: WorkspaceLayout = defaultWorkspace(),
): WorkspaceLayout {
  if (!isNamed(ws)) return fresh;
  return { ...ws, docks: fresh.docks, lastGroup: fresh.lastGroup };
}

/** One difference between two arrangements, for a preview of what a
 *  Replace or a Reset changes. */
export type WorkspaceChange =
  | {
      readonly kind: "moved";
      readonly panel: string;
      readonly from: TabWhere;
      readonly to: TabWhere;
    }
  | { readonly kind: "added"; readonly panel: string; readonly to: TabWhere }
  | {
      readonly kind: "removed";
      readonly panel: string;
      readonly from: TabWhere;
    }
  | {
      readonly kind: "width";
      readonly dock: string;
      readonly from: number;
      readonly to: number;
    }
  | {
      readonly kind: "pinned";
      readonly panel: string;
      readonly pinned: boolean;
    };

/** A tab's place, named for a person: its dock, and the first tab of its
 *  group (the group's name, as the brief names groups). */
export interface TabWhere {
  readonly dock: string;
  readonly group: string;
}

function placesOf(
  ws: WorkspaceLayout,
  shows: (id: string) => boolean,
): Map<string, TabWhere & { pinned: boolean }> {
  const out = new Map<string, TabWhere & { pinned: boolean }>();
  for (const [dock, d] of Object.entries(ws.docks))
    for (const g of d.groups) {
      const drawn = g.tabs.filter((t) => shows(t.id));
      const name = drawn[0]?.id ?? g.id;
      for (const t of drawn)
        out.set(t.id, { dock, group: name, pinned: t.pinned });
    }
  return out;
}

/** What turning `before` into `after` changes, for the panels `shows`
 *  draws: moves, additions, removals, pins and dock widths. Pure; the
 *  caller words it. */
export function describeWorkspaceChanges(
  before: WorkspaceLayout,
  after: WorkspaceLayout,
  shows: (id: string) => boolean = () => true,
): WorkspaceChange[] {
  const a = placesOf(before, shows);
  const b = placesOf(after, shows);
  const out: WorkspaceChange[] = [];
  for (const [panel, from] of a) {
    const to = b.get(panel);
    if (!to) out.push({ kind: "removed", panel, from });
    else {
      if (to.dock !== from.dock || to.group !== from.group)
        out.push({ kind: "moved", panel, from, to });
      if (to.pinned !== from.pinned)
        out.push({ kind: "pinned", panel, pinned: to.pinned });
    }
  }
  for (const [panel, to] of b)
    if (!a.has(panel)) out.push({ kind: "added", panel, to });
  for (const side of ["left", "right"] as const) {
    const from = dockWidth(before, side);
    const to = dockWidth(after, side);
    if (from !== to) out.push({ kind: "width", dock: side, from, to });
  }
  return out;
}

/** `layout` with the workspace `name` replaced by `fn` of it. */
export function updateWorkspace(
  layout: LayoutV2,
  name: string,
  fn: (ws: WorkspaceLayout) => WorkspaceLayout,
  opensWith?: OpensWith,
): LayoutV2 {
  const before = workspaceOf(layout, name, opensWith);
  const after = fn(before);
  if (after === before) return layout;
  return { ...layout, workspaces: { ...layout.workspaces, [name]: after } };
}

// ── the workspace's own undo stack (DL-07.02) ─────────────────────────

export interface WorkspaceHistory {
  /** Remember the layout a change replaced, under the change's label.
   *  `sized` names the workspace whose sizes the change itself set (a
   *  reset): Undo and Redo bring that workspace's sizes back with it. */
  record(before: LayoutV2, label: string, sized?: string): void;
  /** The workspace whose sizes the next Undo (Redo) brings back, if any. */
  undoSized(): string | null;
  redoSized(): string | null;
  /** The layout before the last change (the current one goes to redo). */
  undo(current: LayoutV2): LayoutV2 | null;
  redo(current: LayoutV2): LayoutV2 | null;
  /** What Undo and Redo would undo or redo, or null. */
  undoLabel(): string | null;
  redoLabel(): string | null;
}

/** The sizes, which are no undo steps (a dock's width, a group's height),
 *  carried from `current` onto a layout Undo or Redo brings back: undoing
 *  a move leaves the sizes the user set since as they are. A tab the
 *  restored layout does not have is left out; the tab a group shows comes
 *  back with the step (undoing a close shows the panel again). */
export function carryUnrecorded(
  current: LayoutV2,
  restored: LayoutV2,
  sized: string | null = null,
  opensWith: OpensWith = defaultWorkspace,
): LayoutV2 {
  const workspaces: Record<string, WorkspaceLayout> = {
    ...restored.workspaces,
  };
  for (const [key, now] of Object.entries(current.workspaces)) {
    // The step set this workspace's sizes (a reset): they come back with it.
    if (key === sized) continue;
    // A mode's workspace not yet stored is what it opens with; a named one the
    // step did not have stays away (undoing Save as).
    const ws =
      restored.workspaces[key] ?? (isNamed(now) ? null : opensWith(key));
    if (!ws) continue;
    const heights = new Map<string, number | null>();
    for (const dock of Object.values(now.docks))
      for (const g of dock.groups)
        for (const t of g.tabs) heights.set(t.id, t.height);
    const docks: Record<string, LayoutDock> = {};
    for (const [side, dock] of Object.entries(ws.docks)) {
      docks[side] = {
        ...dock,
        width: now.docks[side] ? now.docks[side]!.width : dock.width,
        groups: dock.groups.map((g) => ({
          ...g,
          tabs: g.tabs.map((t) =>
            heights.has(t.id) ? { ...t, height: heights.get(t.id)! } : t,
          ),
        })),
      };
    }
    workspaces[key] = { ...ws, docks };
  }
  return { ...restored, workspaces };
}

/** A separate stack: document Undo never reaches it, and it never reaches
 *  the document. `depth` steps are kept. */
export function createWorkspaceHistory(depth = 50): WorkspaceHistory {
  type Step = { layout: LayoutV2; label: string; sized: string | null };
  const past: Step[] = [];
  const future: Step[] = [];
  return {
    record(before, label, sized) {
      past.push({ layout: before, label, sized: sized ?? null });
      if (past.length > depth) past.shift();
      future.length = 0;
    },
    undo(current) {
      const step = past.pop();
      if (!step) return null;
      future.push({ layout: current, label: step.label, sized: step.sized });
      return step.layout;
    },
    redo(current) {
      const step = future.pop();
      if (!step) return null;
      past.push({ layout: current, label: step.label, sized: step.sized });
      return step.layout;
    },
    undoLabel: () => past[past.length - 1]?.label ?? null,
    redoLabel: () => future[future.length - 1]?.label ?? null,
    undoSized: () => past[past.length - 1]?.sized ?? null,
    redoSized: () => future[future.length - 1]?.sized ?? null,
  };
}
