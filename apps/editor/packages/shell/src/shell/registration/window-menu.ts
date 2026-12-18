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

// The Window menu's entry for a registered panel: a pure derivation from the
// panel's contribution. `useWindowMenu` registers what this returns for
// every panel the registry holds, as panels come and go.

import type { MenuItemContribution } from "../../registries/menu";
import {
  WINDOW_CATEGORIES,
  type PanelContribution,
  type WindowCategory,
} from "../../registries/panel";
import { panelBelongsHere } from "../../registries/types";

// U11, UX audit F-18 — Window-menu grouping. A host panel is listed under
// its `windowCategory` (a directory per task, the Direct Layout brief's
// 08.09: Color, Styles, Type and tables, Pages and layout, Objects and
// images, Interactive, Data and automation, Output and review,
// Diagnostics; `Workspace` for the few one click deep), else under the
// category its `defaultGroup` (the dock-group vocabulary) maps to; a
// plugin panel — one whose bundle stamped its id on it (`source`) — under
// that bundle's directory in Plugins. MenuBar sorts a menu's items by
// `order` and renders a separator whenever the adjacent `group` label
// changes, so encoding the category's rank in `order` yields visually
// grouped sections in WINDOW_CATEGORIES' order; plugin sources land after
// the named ones in approximate alphabetical order (first three
// characters — ties keep registration order).
const DEFAULT_GROUP_CATEGORY: Readonly<Record<string, WindowCategory>> = {
  cockpit: "Workspace",
  chrome: "Workspace",
  workspace: "Workspace",
  structure: "Pages and layout",
  styles: "Styles",
  text: "Type and tables",
  properties: "Objects and images",
  inspector: "Diagnostics",
  object: "Objects and images",
  output: "Output and review",
  console: "Diagnostics",
};

export function windowMenuGroup(p: PanelContribution): {
  label: string;
  order: number;
} {
  const source = (p as { source?: string }).source;
  if (typeof source === "string" && source.trim()) {
    const label = source.trim();
    const c = (i: number) => (label.toUpperCase().charCodeAt(i) || 0) & 0x7f;
    return { label, order: 1000 + c(0) * 0x4000 + c(1) * 0x80 + c(2) };
  }
  const label: WindowCategory =
    p.windowCategory ??
    (p.defaultGroup ? DEFAULT_GROUP_CATEGORY[p.defaultGroup] : undefined) ??
    "Diagnostics";
  return { label, order: WINDOW_CATEGORIES.indexOf(label) * 10 };
}

/** The Plugins directories that name what a module makes rather than the
 *  module (the Direct Layout brief's 08.08): a deck module's menus and
 *  panels sit in Plugins ▸ Presentations. */
const DIRECTORY: Readonly<Record<string, string>> = {
  slide: "Presentations",
  sheet: "Spreadsheets",
  doc: "Documents",
  pdf: "PDF",
};

/** "paged.draw" / "media.paged.draw" → "Draw", "media.paged.sheet" →
 *  "Spreadsheets"; a display name passes. */
export function pluginDisplayName(source: string): string {
  if (!/^[a-z0-9.-]+$/.test(source)) return source;
  const last = source.split(".").filter(Boolean).pop() ?? source;
  return DIRECTORY[last] ?? last.charAt(0).toUpperCase() + last.slice(1);
}

/** The Window-menu item that opens `p` as a right-dock tab
 *  (`paged.panel.show.<id>`), or null for a panel the menu does not offer:
 *  the canvas, and a developer surface. */
export function windowMenuItem(
  p: PanelContribution,
): MenuItemContribution | null {
  if (p.id === "paged.canvas") return null;
  // E6 — developer surfaces stay out of the Window menu. The menu
  // listed every registered panel, so a designer browsing for a
  // workspace found the REPL, the script editor and two panels
  // titled "Swatch list (schema)" / "Structure (schema tree)" —
  // which exist to give the schema tiers a real consumer for their
  // tests. They remain registered and openable (openPanel, the
  // palette, any spec); they are simply not OFFERED.
  if (p.devOnly) return null;
  // Opened where it is used (Edit ▸ Settings, Help, View ▸ Diagnostics):
  // no Window row; search finds it by its title.
  if (p.pointOfUse) return null;
  // U11 — group by category (defaultGroup table / plugin source)
  // instead of one flat "panels" bucket; see windowMenuGroup.
  const { label, order } = windowMenuGroup(p);
  // The Workspace panels stay one click deep; every other category
  // is a submenu (Window ▸ Styles ▸ Swatches). A plugin's panels live
  // with the rest of that plugin, in Plugins ▸ <name> (MenuBar folds
  // the plugin's own menu in beside them). A flat menu of ~110 panels
  // was taller than the screen.
  const source = (p as { source?: string }).source;
  const plugin = typeof source === "string" && source.trim() !== "";
  const section = plugin
    ? "panels"
    : label === "Workspace"
      ? "Workspace"
      : "Panels";
  const path = plugin
    ? `Plugins/${pluginDisplayName(label)}/${p.title}`
    : label === "Workspace"
      ? `Window/${p.title}`
      : `Window/${label}/${p.title}`;
  return {
    path,
    command: `paged.panel.show.${p.id}`,
    // Editor ADR 1248 — the panel's own route into the Window menu (or its
    // plugin's), beside any row a placement table gives the same command
    // (Edit ▸ History). A family, derived here, not a table's row.
    route: plugin ? "plugins" : "window",
    group: section,
    // E4 — the heading the user sees above each section.
    groupLabel: plugin ? "Panels" : section,
    order,
    // ADR 024 — a panel that belongs to a DIFFERENT content type
    // is not offered here.
    //
    // The Window menu listed every registered panel in every
    // context, so editing a Word document offered "Vector
    // stroke" and the spreadsheet panel — surfaces for content
    // that is not on screen and cannot be reached from where the
    // user is standing.
    //
    // The rule is deliberately narrow: hide a panel only when
    // ANOTHER context claims it and that context is not active.
    // A panel no context claims stays listed, because host
    // panels and the selection-driven plugin panels (paged.image
    // adjustments on a selected frame) are legitimately usable
    // without entering anything.
    when: (state) => panelBelongsHere(state, p.id),
  };
}
