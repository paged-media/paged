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

// Docking (the brief's 07.02, ch03 "Docking"): where a dragged tab can
// land, worked out from the docks as they are drawn, and the same
// destinations as a list for "Move panel…", so a keyboard user can do
// everything a drag can.
//
// · A destination is named by what the user sees, never by an index into
//   the stored model (which also holds tabs of panels this editor does not
//   draw): into a group's tab strip before a tab (or at its end), or into
//   a new group of its own before a group of a dock's column (or at its
//   end). `toDestination` turns one into the model's `DockDestination`.
// · A drop that would leave the tab where it is is no destination.
// · Pure: the geometry is read from the DOM by the caller (`DockDrag.tsx`).

import {
  locate,
  type DockDestination,
  type LayoutGroup,
  type WorkspaceLayout,
} from "./layout-model";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface GroupGeometry {
  readonly id: string;
  readonly rect: Rect;
  /** The tab strip; null when the strips are hidden. */
  readonly header: Rect | null;
  /** The drawn tabs, in order. */
  readonly tabs: readonly { readonly id: string; readonly rect: Rect }[];
}

export interface DockGeometry {
  readonly side: string;
  readonly rect: Rect;
  /** The drawn groups, top to bottom. */
  readonly groups: readonly GroupGeometry[];
}

/** A place a tab can go, as the user sees it. */
export type DropPlace =
  | {
      readonly kind: "tab";
      readonly dock: string;
      readonly groupId: string;
      /** The drawn tab it goes before; null: the strip's end. */
      readonly before: string | null;
    }
  | {
      readonly kind: "group";
      readonly dock: string;
      /** The drawn group the new group goes above; null: the column's end. */
      readonly before: string | null;
    };

export interface DropTarget {
  readonly place: DropPlace;
  /** The insertion line, in the geometry's coordinates. */
  readonly line: Rect;
}

const inside = (p: { x: number; y: number }, r: Rect) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** The line's thickness (CSS px). */
export const LINE_PX = 2;

/** Where a tab dragged by `movingTab` would land with the pointer at `p`,
 *  or null (outside every dock, or a drop that would change nothing). */
export function dropTargetAt(
  p: { x: number; y: number },
  docks: readonly DockGeometry[],
  movingTab: string,
): DropTarget | null {
  for (const dock of docks) {
    if (!inside(p, dock.rect)) continue;
    const target = targetInDock(p, dock);
    if (!target || isStill(target.place, docks, movingTab)) return null;
    return target;
  }
  return null;
}

function targetInDock(
  p: { x: number; y: number },
  dock: DockGeometry,
): DropTarget | null {
  const { groups } = dock;
  if (groups.length === 0)
    return {
      place: { kind: "group", dock: dock.side, before: null },
      line: {
        x: dock.rect.x,
        y: dock.rect.y,
        w: dock.rect.w,
        h: LINE_PX,
      },
    };
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    if (g.header && inside(p, g.header)) return tabGap(p, dock.side, g);
    if (inside(p, g.rect)) {
      // The upper half of a group: a new group above it; the lower half:
      // below it.
      const upper = p.y < g.rect.y + g.rect.h / 2;
      return groupEdge(dock, upper ? i : i + 1);
    }
  }
  // A gutter between groups, or the bed below the last: the edge nearest.
  let at = groups.length;
  for (let i = 0; i < groups.length; i++)
    if (p.y < groups[i]!.rect.y) {
      at = i;
      break;
    }
  return groupEdge(dock, at);
}

/** The gap of a tab strip nearest `p`: before the first tab whose centre
 *  is right of the pointer. */
function tabGap(
  p: { x: number; y: number },
  dock: string,
  g: GroupGeometry,
): DropTarget {
  const header = g.header!;
  let before: string | null = null;
  let x = header.x;
  for (const t of g.tabs) {
    if (p.x < t.rect.x + t.rect.w / 2) {
      before = t.id;
      x = t.rect.x;
      break;
    }
    x = t.rect.x + t.rect.w;
  }
  return {
    place: { kind: "tab", dock, groupId: g.id, before },
    line: { x: x - LINE_PX / 2, y: header.y, w: LINE_PX, h: header.h },
  };
}

/** A new group at `index` of a dock's column, its line on the edge. */
function groupEdge(dock: DockGeometry, index: number): DropTarget {
  const { groups } = dock;
  const below = groups[index];
  const above = groups[index - 1];
  const y = below
    ? above
      ? (above.rect.y + above.rect.h + below.rect.y) / 2
      : below.rect.y
    : above
      ? above.rect.y + above.rect.h
      : dock.rect.y;
  return {
    place: { kind: "group", dock: dock.side, before: below?.id ?? null },
    line: { x: dock.rect.x, y: y - LINE_PX / 2, w: dock.rect.w, h: LINE_PX },
  };
}

/** A place that leaves the tab where it is drawn. */
function isStill(
  place: DropPlace,
  docks: readonly DockGeometry[],
  movingTab: string,
): boolean {
  const dock = docks.find((d) => d.side === place.dock);
  if (!dock) return false;
  const gi = dock.groups.findIndex((g) =>
    g.tabs.some((t) => t.id === movingTab),
  );
  if (gi < 0) return false;
  const group = dock.groups[gi]!;
  if (place.kind === "tab") {
    if (place.groupId !== group.id) return false;
    const ti = group.tabs.findIndex((t) => t.id === movingTab);
    const before = place.before;
    // Before itself, or before the tab after it.
    return (
      before === movingTab ||
      (before === null
        ? ti === group.tabs.length - 1
        : group.tabs[ti + 1]?.id === before)
    );
  }
  // A group of its own, next to the one it is the only tab of.
  if (group.tabs.length !== 1) return false;
  const next = dock.groups[gi + 1]?.id ?? null;
  return place.before === group.id || place.before === next;
}

/** The model's destination for a place: indices into the stored groups
 *  and tabs (which may hold tabs this editor does not draw). */
export function toDestination(
  ws: WorkspaceLayout,
  place: DropPlace,
): DockDestination | null {
  if (place.kind === "tab") {
    const group = groupById(ws, place.groupId);
    if (!group) return null;
    const index =
      place.before === null
        ? group.tabs.length
        : group.tabs.findIndex((t) => t.id === place.before);
    return index < 0 ? null : { kind: "tab", groupId: group.id, index };
  }
  const dock = ws.docks[place.dock] ?? { width: null, groups: [] };
  const index =
    place.before === null
      ? dock.groups.length
      : dock.groups.findIndex((g) => g.id === place.before);
  return index < 0 ? null : { kind: "group", dock: place.dock, index };
}

function groupById(ws: WorkspaceLayout, id: string): LayoutGroup | null {
  for (const d of Object.values(ws.docks))
    for (const g of d.groups) if (g.id === id) return g;
  return null;
}

// ── the same destinations as a list (Move panel…) ────────────────────

/** A group the dialog offers: its dock, its drawn tabs (the moving one
 *  left out) and whether the moving tab is in it. */
export interface MoveGroupChoice {
  readonly id: string;
  readonly dock: string;
  /** The group's name: its first drawn tab, the moving one included. */
  readonly name: string;
  /** Its drawn tabs other than the moving one, in order. */
  readonly others: readonly string[];
  readonly current: boolean;
}

/** What "Move panel…" offers for `tabId`: each drawn group of each dock
 *  (left first), and a new group at the end of each dock. */
export function moveChoices(
  ws: WorkspaceLayout,
  tabId: string,
  shows: (id: string) => boolean,
  docks: readonly string[] = ["left", "right"],
): {
  groups: MoveGroupChoice[];
  newGroups: { dock: string; below: string | null }[];
} {
  const at = locate(ws, tabId);
  const groups: MoveGroupChoice[] = [];
  const newGroups: { dock: string; below: string | null }[] = [];
  for (const dock of docks) {
    let last: string | null = null;
    for (const g of ws.docks[dock]?.groups ?? []) {
      const drawn = g.tabs.map((t) => t.id).filter(shows);
      if (drawn.length === 0) continue;
      const others = drawn.filter((id) => id !== tabId);
      const current = at?.group.id === g.id;
      last = drawn[0]!;
      groups.push({ id: g.id, dock, name: drawn[0]!, others, current });
    }
    newGroups.push({ dock, below: last });
  }
  return { groups, newGroups };
}

/** The place for a group choice and a position among its other tabs
 *  (0: first; n: after the n-th). */
export function placeInGroup(
  choice: MoveGroupChoice,
  position: number,
): DropPlace {
  const before = choice.others[position] ?? null;
  return { kind: "tab", dock: choice.dock, groupId: choice.id, before };
}

/** The position a tab has among the other drawn tabs of its group. */
export function positionOf(
  ws: WorkspaceLayout,
  tabId: string,
  choice: MoveGroupChoice,
): number {
  const at = locate(ws, tabId);
  if (!at || at.group.id !== choice.id) return choice.others.length;
  const drawn = at.group.tabs.map((t) => t.id);
  const mine = drawn.indexOf(tabId);
  return choice.others.filter((id) => drawn.indexOf(id) < mine).length;
}
