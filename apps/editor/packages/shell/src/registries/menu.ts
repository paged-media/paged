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

import type * as Api from "@paged-media/plugin-api";

import type { CommandApplicability } from "../chrome/applicability";
import type { Disposable, Registrable, VisibilityPredicate } from "./types";

/**
 * The item the SDK adapter hands this registry for a plugin's
 * `contribute.menu`: the contract's menu-registry item (path, command,
 * order, group, the `when` the adapter derives from the entry's `scope`,
 * and the route fields of contract batch C2). The plugin-facing
 * `MenuContribution` never reaches the shell; the adapter translates it,
 * so `scope` arrives as `when` and `mode` does not arrive at all.
 */
type ContractMenuItem = Parameters<
  NonNullable<Api.ShellRegistries["menus"]>["register"]
>[0];

/** A toggle row's state: ticked, not, or `"mixed"` (a dash: only part of
 *  the target has it, a range of text half bold). */
export type RouteChecked = boolean | "mixed";

/** The route a row takes when it names none: the menu bar. */
export const MENU_ROUTE = "menu";
/** The route a `Context/…` row takes when it names none. */
export const CONTEXT_ROUTE = "context";

/**
 * `Context/<target>/…` is reserved for the target-typed context menus of
 * editor ADR 1248 (Direct Layout, track MN-3): the brief's text range,
 * placed picture, selected objects, table cell, empty page and
 * pasteboard. Until they are served, a row there registers but is shown
 * by no menu: not by the bar, not by a frame surface's right-click menu.
 */
export const CONTEXT_TARGETS = [
  "text",
  "picture",
  "objects",
  "cell",
  "page",
  "pasteboard",
] as const;

export type ContextTarget = (typeof CONTEXT_TARGETS)[number];

/**
 * ONE PLACE A COMMAND IS OFFERED (editor ADR 1248, the route model of
 * Direct Layout's MN track). A command may have several routes, each
 * named (`route`): the menu bar, the Window menu's panel row, a context
 * menu. A route's IDENTITY is its command and its name, not where it
 * sits, so a route can move (a new `path`, a new `label`) and stay the
 * same route; its old address goes into `formerPaths`, where search and
 * the public-id deprecations find it.
 *
 * Where it sits is `path`, the menu and its submenus (`"Object/Arrange"`);
 * what it says is `label` (`"Bring to front"`). The two make its ADDRESS,
 * `Object/Arrange/Bring to front`, which is unique in the registry (one
 * row a user can see is one route) and is the row's public feature id
 * (`menu:Object/Arrange/Bring to front`). Paths and labels are English;
 * the bar shows each segment translated (`menuLabel`).
 *
 * Selecting a row invokes `commands.invoke(command)`: keybindings,
 * palette entries and menu rows all dispatch to the same command id.
 */
export interface RouteContribution {
  /** The command the row runs. */
  command: string;
  /** The route's name, unique among the command's routes. Default
   *  `"menu"` ({@link MENU_ROUTE}), or `"context"` for a `Context/…`
   *  path ({@link CONTEXT_ROUTE}). */
  route?: string;
  /** The menu and submenus the row sits in, slash-separated. */
  path: string;
  /** The row's label, English; never contains `/`. */
  label: string;
  /** Lower floats up within the group. Default 100. */
  order?: number;
  /** Rows sharing one cluster; a separator between groups. */
  group?: string;
  /** A heading for the group, shown when its menu has several. */
  groupLabel?: string;
  /** Whether the row applies here; the bar greys it otherwise (ADR 249). */
  when?: VisibilityPredicate;
  /** The row's own state and reason, asked once its `when` holds and its
   *  command applies: Edit ▸ Undo with nothing to undo. It greys the row
   *  only; the command still runs from its key. */
  applicability?: (state: unknown) => CommandApplicability;
  /** A label computed from application state at render ("Undo Brush
   *  stroke"). `null` or a throw ⇒ `label`. */
  labelFor?: (state: unknown) => string | null;
  /** Makes the row a toggle (a menuitemcheckbox) showing this state. A
   *  function is read at render; a throw reads unticked. Selecting the
   *  row still just invokes the command, which flips the state. */
  checked?: RouteChecked | ((state: unknown) => RouteChecked);
  /** More words search finds the row by, English. */
  aliases?: readonly string[];
  /** The addresses the row had before it moved (`"Edit/Go to page…"`).
   *  Search keeps finding the row by them, and the public id each names
   *  is a deprecation of this route's (`scripts/feature-ids.mjs`). */
  formerPaths?: readonly string[];
  /** A seam: shown greyed with "soon", never invoked. */
  disabled?: boolean;
  /** Icon for the row's leading column (the shared icon registries). */
  icon?: string;
  /** A key combo to SHOW when the command's binding lives outside the
   *  KeybindingRegistry. Display only; a registered binding wins. */
  accelerator?: string;
  /** `"label"` renders a muted, non-interactive line (Help's version
   *  line); its command is never invoked. */
  kind?: "item" | "label";
  /** The group the row's outermost submenu takes in its menu, when it
   *  differs from the row's own `group`: a submenu whose rows fall into
   *  sections (Type ▸ Character formatting: Emphasis, Case and position,
   *  Size and tracking) sits in ONE group of its menu. Without it a
   *  submenu takes the group of its first row. */
  outerGroup?: string;
  /** The row leaves the editor for another site (Help ▸ Documentation):
   *  the bar marks it ↗ (the brief's 08.10). */
  external?: boolean;
}

/** What a route's owner adds to where it sits: how it applies, its state,
 *  its computed label. Functions of the editor state, so they live with
 *  the command, not in the placement tables. */
export type RouteBehaviour = Pick<
  RouteContribution,
  "when" | "applicability" | "checked" | "labelFor"
>;

/** Where a route sits and how it reads, without its behaviour: one row of
 *  a placement table (`chrome/menu/placement/`). Data only. */
export type RoutePlacement = Readonly<
  Omit<RouteContribution, keyof RouteBehaviour>
>;

/**
 * The row shape before routes: an ADDRESS (`path`, `"File/Open…"`, whose
 * last segment is the label) and a command. Plug-ins register this shape
 * through the SDK adapter, and so may any host code; the registry reads
 * it as a {@link RouteContribution} ({@link routeOfItem}) and lists every
 * route back in it ({@link MenuRegistry.list}), so its readers are
 * unchanged.
 *
 * The contract's menu-registry item ({@link ContractMenuItem}) plus the
 * fields only the editor's own items set. `when` is WIDENED to the full
 * `VisibilityPredicate`: the shell's items may use the (inert) string
 * form; the adapter only ever passes a function.
 */
export interface MenuItemContribution extends Omit<ContractMenuItem, "when"> {
  /** The route's name. Without one, the ADDRESS names it: an item keeps
   *  exactly the identity it had when the path was the identity, so a
   *  plug-in that offers one command at two paths still registers both. */
  route?: string;

  /** An item has no label: its path ends in it. A row with a `label` is a
   *  route (`RouteContribution`), whose path is its location, so the two
   *  shapes never pass for each other. */
  label?: never;

  /** E4 — a human heading for this item's group (the Window menu's
   *  categories). Optional: a menu whose groups need no names keeps the
   *  bare separator. */
  groupLabel?: string;

  /** Visible-but-disabled seam — a kit menu item whose backing
   * doesn't exist yet. Renders greyed with a "soon" marker and
   * never invokes (the honest-stub convention). */
  disabled?: boolean;

  /** Optional visibility predicate. Same shape + Step-3 semantics
   * (function evaluated against application state; DSL string is
   * inert until the evaluator lands in a later step). */
  when?: VisibilityPredicate;

  /** The row's own state and reason
   *  ({@link RouteContribution.applicability}). */
  applicability?: (state: unknown) => CommandApplicability;

  /** v66 — a label computed from application state at render ("Undo
   *  Brush stroke"). `null` / absent ⇒ the path's own label. Evaluated
   *  like `when`; a throw falls back to the static label. */
  labelFor?: (state: unknown) => string | null;

  /** A toggle's state ({@link RouteContribution.checked}). */
  checked?: RouteChecked | ((state: unknown) => RouteChecked);

  /** Icon name for the item's leading column (the shared icon
   *  registries). Optional: panel-show and tool-activate items take the
   *  panel's / tool's own icon without declaring one. */
  icon?: string;

  /** A key combo to SHOW when the command's real binding lives outside
   *  the KeybindingRegistry (Undo/Redo are handled by the text-editing
   *  hook). Display only — it binds nothing. A registered binding for
   *  the command wins over it. */
  accelerator?: string;

  /** `"label"` renders a muted, non-interactive line (Help's version
   *  line). Its `command` is still the dedupe identity, never invoked. */
  kind?: "item" | "label";

  /** A route's fields (`RouteContribution`), kept when a route is listed
   *  as an item. */
  outerGroup?: string;
  external?: boolean;
}

/** A plugin's menu entry, as the adapter hands it over, registers here
 *  unchanged. */
export type _MenuItemRegistrable = Registrable<
  MenuItemContribution,
  ContractMenuItem
>;

/** What the registry takes: a route, or an item it reads as one. */
export type MenuRegistrable = RouteContribution | MenuItemContribution;

/** Whether `c` is a route (it has a `label`) rather than an item. */
export function isRouteContribution(
  c: MenuRegistrable,
): c is RouteContribution {
  return typeof (c as { label?: unknown }).label === "string";
}

/** A route's address: `path/label`, the row's public `menu:` id. */
export function routeAddress(route: {
  readonly path: string;
  readonly label: string;
}): string {
  return route.path === "" ? route.label : `${route.path}/${route.label}`;
}

/** The route a `Context/<target>/…` address reserves, or null. */
export function reservedContextTarget(address: string): ContextTarget | null {
  const [root, target, ...rest] = address.split("/").filter(Boolean);
  if (root !== "Context" || rest.length === 0) return null;
  return (CONTEXT_TARGETS as readonly string[]).includes(target ?? "")
    ? (target as ContextTarget)
    : null;
}

/** The route name a route takes when it names none. */
function defaultRouteName(path: string): string {
  return path.split("/").find(Boolean) === "Context"
    ? CONTEXT_ROUTE
    : MENU_ROUTE;
}

/** A route's name: its own, else `"context"` under `Context/`, else
 *  `"menu"`. */
export function routeName(route: {
  readonly route?: string;
  readonly path: string;
}): string {
  return route.route ?? defaultRouteName(route.path);
}

/** An item read as a route: its address split into path and label, its
 *  route named by its own `route` or else by its address. */
export function routeOfItem(item: MenuItemContribution): RouteContribution {
  const { path: address, route, ...rest } = item;
  const cut = address.lastIndexOf("/");
  return {
    ...rest,
    route: route ?? address,
    path: cut < 0 ? "" : address.slice(0, cut),
    label: cut < 0 ? address : address.slice(cut + 1),
  } as RouteContribution;
}

/** A route listed as an item: its address as `path`. */
export function itemOfRoute(route: RouteContribution): MenuItemContribution {
  const { path: _path, label: _label, ...rest } = route;
  return { ...rest, path: routeAddress(route) } as MenuItemContribution;
}

export type MenuRegistryEvent =
  | {
      kind: "registered";
      contribution: MenuItemContribution;
      route: RouteContribution;
    }
  | { kind: "unregistered"; path: string; route: RouteContribution };

export interface MenuRegistry extends NonNullable<
  Api.ShellRegistries["menus"]
> {
  /** Register a route, or an item read as one. Throws when the route's
   *  identity (command and name) or its address is taken. */
  register(contribution: MenuRegistrable): Disposable;
  /** Remove the route at an address. */
  unregister(path: string): void;
  /** The route at an address, as an item. */
  get(path: string): MenuItemContribution | undefined;
  /** Every route as an item (address as `path`), in registration order. */
  list(): MenuItemContribution[];
  /** A command's route by name (default {@link MENU_ROUTE}). */
  route(command: string, name?: string): RouteContribution | undefined;
  /** Every route, in registration order. */
  routes(): RouteContribution[];
  /** A command's routes, in registration order. */
  routesOf(command: string): RouteContribution[];
  onChange(handler: (event: MenuRegistryEvent) => void): Disposable;
}

interface Entry {
  readonly key: string;
  readonly route: RouteContribution;
  readonly item: MenuItemContribution;
}

const identity = (command: string, name: string) => `${command}\u0000${name}`;

/**
 * Default in-memory `MenuRegistry`. A route is keyed by its command and
 * its name; its address is unique too, since two rows at one address
 * would be one row the user cannot tell apart (two panels sharing a title
 * keep the first). Insertion order is preserved within a sort-by-order
 * tie.
 */
export function createMenuRegistry(): MenuRegistry {
  const byKey = new Map<string, Entry>();
  const byAddress = new Map<string, Entry>();
  const listeners = new Set<(event: MenuRegistryEvent) => void>();

  function emit(event: MenuRegistryEvent) {
    for (const fn of listeners) fn(event);
  }

  function remove(entry: Entry) {
    if (byKey.get(entry.key) !== entry) return;
    byKey.delete(entry.key);
    const address = routeAddress(entry.route);
    if (byAddress.get(address) === entry) byAddress.delete(address);
    emit({ kind: "unregistered", path: address, route: entry.route });
  }

  return {
    register(contribution) {
      let route: RouteContribution;
      let item: MenuItemContribution;
      if (isRouteContribution(contribution)) {
        if (contribution.label === "" || contribution.label.includes("/")) {
          throw new Error(
            `MenuRegistry: the label "${contribution.label}" of "${contribution.command}" is empty or holds a "/"`,
          );
        }
        route = { ...contribution, route: routeName(contribution) };
        item = itemOfRoute(route);
      } else {
        route = routeOfItem(contribution);
        // The item as it came: its readers see exactly what was registered.
        item = contribution;
      }
      const address = routeAddress(route);
      if (byAddress.has(address)) {
        throw new Error(`MenuRegistry: path "${address}" already registered`);
      }
      const key = identity(route.command, route.route!);
      if (byKey.has(key)) {
        throw new Error(
          `MenuRegistry: route "${route.route}" of "${route.command}" already registered`,
        );
      }
      const entry: Entry = { key, route, item };
      byKey.set(key, entry);
      byAddress.set(address, entry);
      emit({ kind: "registered", contribution: item, route });
      return {
        dispose() {
          remove(entry);
        },
      };
    },
    unregister(path) {
      const entry = byAddress.get(path);
      if (entry) remove(entry);
    },
    get(path) {
      return byAddress.get(path)?.item;
    },
    list() {
      return Array.from(byKey.values(), (e) => e.item);
    },
    route(command, name = MENU_ROUTE) {
      return byKey.get(identity(command, name))?.route;
    },
    routes() {
      return Array.from(byKey.values(), (e) => e.route);
    },
    routesOf(command) {
      return Array.from(byKey.values(), (e) => e.route).filter(
        (r) => r.command === command,
      );
    },
    onChange(handler) {
      listeners.add(handler);
      return {
        dispose() {
          listeners.delete(handler);
        },
      };
    },
  };
}
