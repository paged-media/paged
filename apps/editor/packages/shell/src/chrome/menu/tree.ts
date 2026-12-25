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

// The menu bar's MODEL: the registered menu items as one tree of top-level
// menus, submenus and leaves. Pure; the bar (MenuBar.tsx) renders it.
//
// The bar owns the menu INFORMATION ARCHITECTURE, so contributors only
// name a path:
//
//  - Every further `/` segment is a real submenu (`Draw/Path/Outline
//    stroke` → Draw ▸ Path ▸ Outline stroke).
//  - Groups never interleave. A group ranks by its lowest `order` and
//    items sort inside it; sorting items by `order` alone shuffled the
//    groups of different contributors together and drew a separator at
//    every boundary (Draw's 73 items rendered with ~70 of them).
//  - "Insert X" verbs live in the Insert menu, wherever they were
//    contributed (`Object/Insert spreadsheet…` → Insert ▸ Spreadsheet…).
//  - The core menus are fixed in set and order — muscle memory is the
//    point of a menu bar.
//  - Every plugin has a home in the PLUGINS menu: one submenu per plugin
//    with all of its commands and its panels (Plugins ▸ Draw ▸ Pathfinder
//    ▸ Unite, Plugins ▸ Draw ▸ Stroke). Any top-level menu a plugin
//    contributes is folded in there.
//  - The same plugin menu ALSO appears on the bar as a CONTEXT menu while
//    its content is selected or entered (Draw with a path selected, Image
//    inside a raster frame), after a divider, in the accent colour — a
//    one-click shortcut, the rule the tool rail applies to plugin tools.

import type { MenuItemContribution, RouteChecked } from "../../registries";
import type { VisibilityPredicate } from "../../registries/types";

/** The core menus, in their fixed order. */
export const CORE_MENUS: readonly string[] = [
  "File",
  "Edit",
  "Insert",
  "Object",
  "Type",
  "Layout",
  "View",
  "Plugins",
  "Window",
  "Help",
];

const INSERT_VERB = /^Insert (.+)$/;

export interface MenuLeaf {
  type: "leaf";
  label: string;
  command: string;
  order: number;
  group?: string;
  /** E4 — the group's heading, rendered above its first item. */
  groupLabel?: string;
  disabled?: boolean;
  /** ADR 024 — an inapplicable item greys and refuses the click. */
  when?: VisibilityPredicate;
  /** The row's own state and reason, over its command's (ADR 1218). */
  applicability?: MenuItemContribution["applicability"];
  labelFor?: (state: unknown) => string | null;
  /** A toggle's state: the leaf renders as a menuitemcheckbox, its tick
   *  a dash when `"mixed"`. */
  checked?: RouteChecked | ((state: unknown) => RouteChecked);
  icon?: string;
  accelerator?: string;
  kind?: "item" | "label";
  /** Leaves the editor for another site: marked ↗. */
  external?: boolean;
  /** A plugin panel moved into its namesake submenu: the panel's own
   *  label, shown as "<name> panel" in the editor's language. */
  panelOf?: string;
}

export interface MenuSubmenu {
  type: "submenu";
  label: string;
  children: MenuNode[];
  /** Lowest order / first group of its children: where it sits. */
  order: number;
  group?: string;
  groupLabel?: string;
}

export type MenuNode = MenuLeaf | MenuSubmenu;

/** Capitalise a relocated leaf: `Insert spreadsheet…` → `Spreadsheet…`. */
function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The reserved first path segment of right-click rows (extensions ADR 334). */
export const CONTEXT_MENU_ROOT = "Context";

export function buildMenuTree(
  items: MenuItemContribution[],
): Array<[string, MenuNode[]]> {
  const tops = new Map<string, MenuNode[]>();
  for (const item of items) {
    let segments = item.path.split("/").filter(Boolean);
    if (segments.length < 2) continue; // No top-level menu to live in.
    // `Context/…` rows belong to a frame surface's right-click menu
    // (extensions ADR 334), not to the menu bar.
    if (segments[0] === CONTEXT_MENU_ROOT) continue;
    // Insert verbs filed under a CORE menu gather in the Insert menu (see
    // the header comment). A context menu's own verbs stay put: "Insert
    // rows" belongs to the sheet, not to the page.
    if (
      segments[0] !== "Insert" &&
      CORE_MENUS.includes(segments[0]) &&
      segments.length === 2
    ) {
      const verb = segments[1].match(INSERT_VERB);
      if (verb) segments = ["Insert", capitalise(verb[1])];
    }
    const [top, ...rest] = segments;
    const leaf: MenuLeaf = {
      type: "leaf",
      label: rest[rest.length - 1],
      command: item.command,
      order: item.order ?? 100,
      group: item.group,
      groupLabel: item.groupLabel,
      disabled: item.disabled,
      when: item.when,
      applicability: item.applicability,
      labelFor: item.labelFor,
      checked: item.checked,
      icon: item.icon,
      accelerator: item.accelerator,
      kind: item.kind,
      external: item.external,
    };
    // A submenu's place in the menu above: the row's `outerGroup` names
    // it for the outermost submenu (its sections are its own), else the
    // row's group and heading.
    const outer = item.outerGroup;
    let level: MenuNode[] = tops.get(top) ?? [];
    if (!tops.has(top)) tops.set(top, level);
    for (const [depth, name] of rest.slice(0, -1).entries()) {
      const outermost = depth === 0 && outer !== undefined;
      const subGroup = outermost ? outer : leaf.group;
      const subGroupLabel = outermost ? undefined : leaf.groupLabel;
      let sub: MenuSubmenu | undefined = level.find(
        (n): n is MenuSubmenu => n.type === "submenu" && n.label === name,
      );
      if (!sub) {
        sub = {
          type: "submenu",
          label: name,
          children: [],
          order: leaf.order,
          group: subGroup,
          groupLabel: subGroupLabel,
        };
        level.push(sub);
      } else if (leaf.order < sub.order) {
        sub.order = leaf.order;
        sub.group = subGroup;
        sub.groupLabel = subGroupLabel;
      }
      level = sub.children;
    }
    // One command, one row per level: a second registration of the same
    // command at the same place would render a second row under the same
    // React key.
    if (!level.some((n) => n.type === "leaf" && n.command === leaf.command)) {
      level.push(leaf);
    }
  }
  // Fold every plugin-contributed top-level menu into Plugins ▸ <name>,
  // beside that plugin's panels (registered as `Plugins/<name>/<panel>`).
  // The original top-level entry stays for the context-menu display.
  //
  // MERGED, not concatenated. Concatenation listed a panel twice when the
  // plugin's own menu also opens it (Data ▸ Data sources… beside the
  // shell's Data sources — one command, two rows, one React key), and
  // kept two submenus when both sides named one.
  const plugins = tops.get("Plugins") ?? [];
  for (const [top, nodes] of tops) {
    if (CORE_MENUS.includes(top)) continue;
    const existing = plugins.find(
      (n): n is MenuSubmenu => n.type === "submenu" && n.label === top,
    );
    if (existing)
      existing.children = mergeNodes(cloneNodes(nodes), existing.children);
    else
      plugins.push({
        type: "submenu",
        label: top,
        children: cloneNodes(nodes),
        order: 0,
      });
  }
  // One section, alphabetical (the label tie-break in sortLevel).
  for (const n of plugins) {
    if (n.type !== "submenu") continue;
    n.order = 0;
    n.group = "plugins";
    n.groupLabel = undefined;
    dropPanelsTheMenuOpens(n.children);
    nestPanelsUnderNamesakes(n.children);
  }
  if (plugins.length > 0) tops.set("Plugins", plugins);
  for (const nodes of tops.values()) sortLevel(nodes);
  return Array.from(tops.entries()).sort(
    ([a], [b]) => topLevelOrder(a) - topLevelOrder(b),
  );
}

/** Deep copy of a node list: the fold edits the Plugins copy, and the
 *  original top-level menu is still rendered as the context menu. */
function cloneNodes(nodes: MenuNode[]): MenuNode[] {
  return nodes.map((n) =>
    n.type === "submenu"
      ? { ...n, children: cloneNodes(n.children) }
      : { ...n },
  );
}

/** `into` + `from`, with submenus of one label merged (recursively) and
 *  a leaf whose command `into` already holds dropped — the first
 *  contributor's row wins. */
function mergeNodes(into: MenuNode[], from: MenuNode[]): MenuNode[] {
  const out = [...into];
  for (const node of from) {
    if (node.type === "leaf") {
      if (!out.some((n) => n.type === "leaf" && n.command === node.command)) {
        out.push(node);
      }
      continue;
    }
    const same = out.find(
      (n): n is MenuSubmenu => n.type === "submenu" && n.label === node.label,
    );
    if (same) {
      same.children = mergeNodes(same.children, node.children);
      if (node.order < same.order) same.order = node.order;
    } else {
      out.push(node);
    }
  }
  return out;
}

const PANEL_SHOW = "paged.panel.show.";

/** A plugin panel named like one of the plugin's command submenus
 *  (Draw ▸ Appearance the commands, Appearance the panel) was listed
 *  twice under one name — two rows a user cannot tell apart. The panel
 *  moves into its namesake submenu, first, as "<name> panel". */
function nestPanelsUnderNamesakes(nodes: MenuNode[]): void {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.type !== "leaf" || !n.command.startsWith(PANEL_SHOW)) continue;
    const namesake = nodes.find(
      (m): m is MenuSubmenu => m.type === "submenu" && m.label === n.label,
    );
    if (!namesake) continue;
    nodes.splice(i, 1);
    const first = Math.min(...namesake.children.map((c) => c.order), n.order);
    namesake.children.unshift({
      ...n,
      label: `${n.label} panel`,
      panelOf: n.label,
      group: "namesake-panel",
      groupLabel: undefined,
      order: first - 1,
    });
  }
}

/** UX audit F-18 — a plugin's own menu row that opens one of its panels
 *  ("Data query…") and the panel's row ("Data query") were two entries
 *  for one panel. The plugin's row stays (it is the plugin's word for it);
 *  the panel row named like it, less the ellipsis, goes. */
function dropPanelsTheMenuOpens(nodes: MenuNode[]): void {
  const named = new Set(
    nodes
      .filter(
        (n): n is MenuLeaf =>
          n.type === "leaf" && !n.command.startsWith(PANEL_SHOW),
      )
      .map((n) => n.label.replace(/…$/, "")),
  );
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.type === "leaf" && n.command.startsWith(PANEL_SHOW)) {
      if (named.has(n.label)) nodes.splice(i, 1);
    }
  }
}

/** Groups rank by their lowest member order; members sort inside. */
function sortLevel(nodes: MenuNode[]): void {
  for (const n of nodes) if (n.type === "submenu") sortLevel(n.children);
  const rank = new Map<string, number>();
  for (const n of nodes) {
    const g = n.group ?? "";
    rank.set(g, Math.min(rank.get(g) ?? Infinity, n.order));
  }
  nodes.sort(
    (a, b) =>
      rank.get(a.group ?? "")! - rank.get(b.group ?? "")! ||
      (a.group ?? "").localeCompare(b.group ?? "") ||
      a.order - b.order ||
      a.label.localeCompare(b.label),
  );
}

/** `media.paged.draw.command.x` (or the panel-show form
 *  `paged.panel.show.media.paged.draw.panel.y`) is in namespace
 *  `media.paged.draw`. */
export function commandNamespaceIs(command: string, ns: string): boolean {
  const id = command.startsWith("paged.panel.show.")
    ? command.slice("paged.panel.show.".length)
    : command;
  return id.startsWith(ns + ".");
}

/** Whether any leaf under `nodes` satisfies `pred`. */
export function someLeaf(
  nodes: MenuNode[],
  pred: (l: MenuLeaf) => boolean,
): boolean {
  return nodes.some((n) =>
    n.type === "leaf" ? pred(n) : someLeaf(n.children, pred),
  );
}

/** Where a command's row sits in a built tree: the menu, then each
 *  submenu (`["View", "Editing aids"]`), and the row. */
export interface MenuLeafPlace {
  readonly path: readonly string[];
  readonly leaf: MenuLeaf;
}

/**
 * The row of `command` in `menus` (the bar's model). When the command has
 * several rows, the one whose path is `prefer` (an address's segments,
 * `["View", "Editing aids"]`) wins, else the first in menu order. Null
 * when no menu holds it.
 */
export function findMenuLeaf(
  menus: ReadonlyArray<readonly [string, MenuNode[]]>,
  command: string,
  prefer?: readonly string[],
): MenuLeafPlace | null {
  const found: MenuLeafPlace[] = [];
  const walk = (nodes: MenuNode[], path: string[]) => {
    for (const n of nodes) {
      if (n.type === "leaf") {
        if (n.command === command && n.kind !== "label")
          found.push({ path, leaf: n });
      } else walk(n.children, [...path, n.label]);
    }
  };
  for (const [top, nodes] of menus) walk(nodes, [top]);
  if (found.length === 0) return null;
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((s, i) => s === b[i]);
  return (prefer && found.find((f) => same(f.path, prefer))) ?? found[0];
}

/** Every command's first row in `menus`, in menu order: one walk for a
 *  surface that asks for many commands (search's routes). */
export function indexMenuLeaves(
  menus: ReadonlyArray<readonly [string, MenuNode[]]>,
): Map<string, MenuLeafPlace> {
  const out = new Map<string, MenuLeafPlace>();
  const walk = (nodes: MenuNode[], path: string[]) => {
    for (const n of nodes) {
      if (n.type === "submenu") walk(n.children, [...path, n.label]);
      else if (n.kind !== "label" && !out.has(n.command))
        out.set(n.command, { path, leaf: n });
    }
  };
  for (const [top, nodes] of menus) walk(nodes, [top]);
  return out;
}

/** Core menus keep their fixed order; context menus append after them,
 *  alphabetically. */
function topLevelOrder(label: string): number {
  const i = CORE_MENUS.indexOf(label);
  return i >= 0 ? i : 100 + label.charCodeAt(0);
}
