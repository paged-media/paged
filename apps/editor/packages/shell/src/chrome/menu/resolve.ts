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

// WHICH ROWS, WHERE (editor ADR 1265): the one answer the menu bar, its
// narrow form, search's routes and "Show in menu" read. From the
// registered rows it keeps what the editor offers, then either builds the
// general editor's menus (tree.ts) as the profile's menu bar keeps them, or,
// where the profile names an application with a menu table, exactly that
// table.

import { useChromeRegions } from "../../state/chrome-regions";
import { useRegistryView } from "../../state/live";
import { useOptionalPaged } from "../../state/paged-editor";
import { useRegistries } from "../../state/registries-context";
import { useOptionalWorkflowMode } from "../../state/workflow-mode-context";
import { filterByRegion } from "../../profile/region-filter";
import type {
  ApplicationMenu,
  ApplicationMenuRow,
  ResolvedRegion,
} from "../../profile/types";
import type { MenuItemContribution } from "../../registries";
import { entryApplies } from "../../registries/types";
import {
  buildMenuTree,
  commandNamespaceIs,
  CORE_MENUS,
  someLeaf,
  type MenuLeaf,
  type MenuNode,
} from "./tree";

export type Menu = readonly [label: string, rows: MenuNode[]];

/** The bar before it is fitted to its width. */
export interface ResolvedMenus {
  /** The menus that are always there, in order. */
  readonly core: readonly Menu[];
  /** The modules' own menus, shown where their content is. */
  readonly context: readonly Menu[];
}

const NO_MENUS: ResolvedMenus = { core: [], context: [] };

/** What a menu needs to know of a command. */
interface MenuCommands {
  get(id: string): { title: string } | undefined;
  offered?(id: string): boolean;
}

/** Where the user is, as far as the modules' menus follow it. */
export interface MenuPlace {
  /** The namespaces of the modules whose content has a frame. */
  readonly framed: ReadonlySet<string>;
  /** Those of them that are entered or selected. */
  readonly here: ReadonlySet<string>;
  /** The menus the workflow mode keeps; `"*"` keeps all. */
  readonly keptByMode: readonly string[];
  applies(leaf: MenuLeaf): boolean;
}

export interface MenuSources {
  readonly items: readonly MenuItemContribution[];
  readonly commands: MenuCommands;
  allows(path: string): boolean;
  readonly region: ResolvedRegion | null;
  /** The application's own table, where the profile has one. */
  readonly table: readonly ApplicationMenu[] | null;
  readonly place: MenuPlace;
}

export function resolveMenus(from: MenuSources): ResolvedMenus {
  const offered = from.items.filter(
    (m) => from.allows(m.path) && from.commands.offered?.(m.command) !== false,
  );
  if (from.region === null) return NO_MENUS;
  if (from.table) return { core: tableMenus(from, offered), context: [] };
  const kept = filterByRegion(
    from.region,
    buildMenuTree(offered).filter(
      ([label, nodes]) =>
        CORE_MENUS.includes(label) || isHere(label, nodes, from.place),
    ),
    ([label]) => label,
    ([label]) => !CORE_MENUS.includes(label),
  );
  return {
    core: kept.filter(([label]) => CORE_MENUS.includes(label)),
    context: kept.filter(([label]) => !CORE_MENUS.includes(label)),
  };
}

/**
 * When a module's menu shows. Its items cannot say it: the SDK gates every
 * one of them on "a document is open". What does say it is the module's
 * FRAME, its edit context: a menu whose commands share a framed namespace
 * shows while that frame is entered or selected. A module without a frame
 * keeps "an item applies", and a mode can keep a menu (Data layout keeps
 * Data).
 */
function isHere(label: string, nodes: MenuNode[], place: MenuPlace): boolean {
  if (place.keptByMode.includes(label) || place.keptByMode.includes("*"))
    return true;
  if (!someLeaf(nodes, place.applies)) return false;
  const own = [...place.framed].filter((ns) =>
    someLeaf(nodes, (l) => commandNamespaceIs(l.command, ns)),
  );
  return own.length === 0 || own.some((ns) => place.here.has(ns));
}

/** The application's table as menus: each row is the command's registered
 *  one where it has one. A command that is not there, or that the editor
 *  does not offer, has no row; a menu left empty is not shown. */
function tableMenus(
  from: MenuSources,
  items: readonly MenuItemContribution[],
): Menu[] {
  const rowOf = new Map<string, MenuItemContribution>();
  for (const item of items)
    if (!item.path.startsWith("Context/") && !rowOf.has(item.command))
      rowOf.set(item.command, item);

  const leaf = (command: string, label: string | undefined, order: number) => {
    const known = from.commands.get(command);
    if (!known || from.commands.offered?.(command) === false) return null;
    const item = rowOf.get(command);
    const own = item?.path.slice(item.path.lastIndexOf("/") + 1);
    return {
      type: "leaf",
      label: label ?? own ?? known.title,
      command,
      order,
      disabled: item?.disabled,
      when: item?.when,
      applicability: item?.applicability,
      labelFor: label === undefined ? item?.labelFor : undefined,
      checked: item?.checked,
      icon: item?.icon,
      accelerator: item?.accelerator,
      kind: item?.kind,
      external: item?.external,
    } satisfies MenuLeaf;
  };
  const nodes = (rows: readonly ApplicationMenuRow[]): MenuNode[] => {
    const out: MenuNode[] = [];
    let section = 0;
    rows.forEach((row, order) => {
      if (typeof row === "object" && "kind" in row) {
        section += 1;
        return;
      }
      const group = `section-${section}`;
      if (typeof row === "object" && "menu" in row) {
        const children = nodes(row.rows);
        if (children.length > 0)
          out.push({
            type: "submenu",
            label: row.menu,
            children,
            order,
            group,
          });
        return;
      }
      const at =
        typeof row === "string"
          ? leaf(row, undefined, order)
          : leaf(row.command, row.label, order);
      if (at) out.push({ ...at, group });
    });
    return out;
  };
  return (from.table ?? [])
    .map(({ menu, rows }): Menu => [menu, nodes(rows)])
    .filter(([, rows]) => rows.length > 0);
}

/** The commands a table names, in order: what the preset guard checks. */
export function commandsOfTable(
  menus: readonly ApplicationMenu[],
): readonly string[] {
  const of = (rows: readonly ApplicationMenuRow[]): string[] =>
    rows.flatMap((row) => {
      if (typeof row === "string") return [row];
      if ("kind" in row) return [];
      return "menu" in row ? of(row.rows) : [row.command];
    });
  return menus.flatMap((m) => of(m.rows));
}

/**
 * This editor's menus. Each registry is read through a view, so the menus
 * follow the bundles as they load. `at` names the edit contexts the user is
 * in or has selected, which decide the modules' own menus: the bar passes
 * them, search reads only the menus that are always there. A surface that
 * is closed passes false and gets none.
 */
export function useResolvedMenus(
  at: readonly (string | undefined)[],
  wanted = true,
): ResolvedMenus {
  const registries = useRegistries();
  const chrome = useChromeRegions();
  const menus = useRegistryView(registries.menus);
  const commands = useRegistryView(registries.commands);
  const features = useRegistryView(registries.features);
  const editContexts = useRegistryView(registries.editContexts);
  const modes = useRegistryView(registries.modes);
  const paged = useOptionalPaged();
  const mode = useOptionalWorkflowMode()?.mode;
  if (!wanted) return NO_MENUS;

  const namespaceOf = (type: string | undefined) => {
    const key = type ? editContexts.get(type)?.metadataKey : undefined;
    return key?.startsWith("x-paged:") ? key.slice("x-paged:".length) : null;
  };
  const named = (types: readonly (string | undefined)[]) =>
    new Set(types.map(namespaceOf).filter((ns): ns is string => ns !== null));
  return resolveMenus({
    items: menus.list(),
    commands,
    allows: (path) => features.allows("menu", path),
    region: chrome.region("menubar"),
    table: chrome.menus,
    place: {
      framed: named(editContexts.list().map((ec) => ec.type)),
      here: named(at),
      keptByMode: (mode ? modes.get(mode)?.menus : undefined) ?? [],
      applies: (leaf) =>
        !leaf.disabled &&
        leaf.kind !== "label" &&
        entryApplies(
          leaf.when,
          leaf.command,
          commands,
          () => paged,
          leaf.applicability,
        ),
    },
  });
}
