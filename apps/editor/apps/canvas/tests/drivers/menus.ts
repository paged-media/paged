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

// THE MENU DRIVER. A path names what a person reads: the top-level menu,
// the submenus, the item (`["Type", "Paragraph styles…"]`,
// `["Window", "Color", "Swatches"]`), in the editor's language. The driver
// opens the menu bar's menu, walks the submenus with the pointer and the
// keyboard as a person does, and finds the item by role and name. An
// item's name may carry its key column ("Undo ⌘Z"); the path names the
// label alone.
//
// Each level is the LAST open `menu`: a submenu renders after its parent,
// so a label that repeats in another menu cannot be mistaken (the plugin
// surface's menu driver learned this, tests/plugin-surface/menu-driver.ts).

import { expect, type Locator, type Page } from "@playwright/test";

import { all, menuItemName, scopeOf, type Target } from "./scope";

const ITEM_ROLES = ["menuitem", "menuitemcheckbox", "menuitemradio"] as const;

function openMenus(target: Target): Locator {
  return scopeOf(target).page.getByRole("menu");
}

/** The menu bar of the target's editor. */
export function bar(target: Target): Locator {
  const scope = scopeOf(target);
  return scope.root.getByRole("menubar", {
    name: scope.names.menuBar,
    exact: true,
  });
}

/** Close every open menu. Escape is pressed only while a menu is open:
 *  one that is only closing (a chosen item's, fading out) leaves on its
 *  own, and an Escape no menu holds reaches the canvas, where it clears
 *  the selection. */
export async function close(target: Target): Promise<void> {
  const scope = scopeOf(target);
  const menus = openMenus(scope);
  for (let i = 0; i < 6; i++) {
    if ((await menus.count()) === 0) return;
    const gone = await expect
      .poll(() => menus.count(), { timeout: 400 })
      .toBe(0)
      .then(() => true)
      .catch(() => false);
    if (gone) return;
    const n = await menus.count();
    await scope.page.keyboard.press("Escape");
    await expect
      .poll(() => menus.count(), { timeout: 2_000 })
      .toBeLessThan(n)
      .catch(() => {});
  }
  await expect(menus).toHaveCount(0);
}

/** The one item labelled `label` in an open menu level: the exact name
 *  first, then the label followed by a key column. */
async function itemIn(level: Locator, label: string): Promise<Locator> {
  const find = async (): Promise<Locator[]> => {
    for (const exact of [true, false]) {
      const hits: Locator[] = [];
      for (const role of ITEM_ROLES) {
        hits.push(
          ...(await all(
            level.getByRole(
              role,
              exact
                ? { name: label, exact: true }
                : { name: menuItemName(label) },
            ),
          )),
        );
      }
      if (hits.length > 0) return hits;
    }
    return [];
  };
  let hits: Locator[] = [];
  await expect
    .poll(
      async () => {
        hits = await find();
        return hits.length;
      },
      { message: `a menu item "${label}"`, timeout: 5_000 },
    )
    .toBeGreaterThan(0)
    .catch(() => {});
  if (hits.length === 1) return hits[0];
  const have = (await level.getByRole("menuitem").allInnerTexts())
    .map((t) => t.replace(/\s+/g, " ").trim())
    .join(" | ");
  throw new Error(
    hits.length === 0
      ? `no menu item "${label}" (have: ${have})`
      : `${hits.length} menu items named "${label}" (have: ${have})`,
  );
}

/** Open the bar's menu `top`: on the bar, or whole under the menu a narrow
 *  bar nests it in. */
async function openTop(target: Target, top: string): Promise<void> {
  const scope = scopeOf(target);
  const named = (name: string) =>
    bar(scope).getByRole("menuitem", { name, exact: true });
  const [more, whole] = scope.names.nestedMenus;
  const nest = named(more).or(named(whole));
  const menus = openMenus(scope);
  await expect(named(top).or(nest).first()).toBeVisible();
  if ((await named(top).count()) === 0) {
    await nest.first().click();
    await expect(menus.first(), `the menu that holds ${top}`).toBeVisible();
    await openSub(menus, top);
    return;
  }
  await named(top).click();
  await expect(menus.first(), `the ${top} menu`).toBeVisible();
}

/** Open the submenu `name` of the last open menu. */
async function openSub(menus: Locator, name: string): Promise<void> {
  const count = await menus.count();
  // Pinned by index: once the hover opens the submenu, `last()` would
  // be the submenu and no longer hold its trigger.
  const sub = await itemIn(menus.nth(count - 1), name);
  await sub.hover();
  // The keyboard as well: a hover alone races when the pointer crosses
  // a sibling submenu's trigger on its way.
  await sub.press("ArrowRight");
  await expect(menus, `the ${name} submenu`).toHaveCount(count + 1);
}

/** Open the menus down to `path`'s last item and return it, not chosen. */
export async function reveal(
  target: Target,
  path: readonly string[],
): Promise<Locator> {
  if (path.length < 2) {
    throw new Error(
      `a menu path names a menu and an item: ${path.join(" ▸ ")}`,
    );
  }
  const scope = scopeOf(target);
  await close(scope);
  await openTop(scope, path[0]);
  const menus = openMenus(scope);
  for (const name of path.slice(1, -1)) await openSub(menus, name);
  const count = await menus.count();
  return itemIn(menus.nth(count - 1), path[path.length - 1]);
}

/** Whether `path`'s item is greyed (it says why in its tooltip). */
export async function isEnabled(
  target: Target,
  path: readonly string[],
): Promise<boolean> {
  const item = await reveal(target, path);
  const enabled = (await item.getAttribute("aria-disabled")) !== "true";
  await close(target);
  return enabled;
}

/** Choose `path`'s item. It must be enabled; the menus close. */
export async function run(
  target: Target,
  path: readonly string[],
): Promise<void> {
  const item = await reveal(target, path);
  await expect(item, `${path.join(" ▸ ")} is enabled`).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await item.click();
  await expect(
    openMenus(target),
    `the menus close after ${path.join(" ▸ ")}`,
  ).toHaveCount(0);
}

/** The labels of a menu's items and the submenus among them, as a person
 *  reads them (key columns included). Leaves the menus closed. */
export async function list(
  target: Target,
  path: readonly string[],
): Promise<{ items: string[]; submenus: string[] }> {
  const scope = scopeOf(target);
  await close(scope);
  const menus = openMenus(scope);
  if (path.length === 1) await openTop(scope, path[0]);
  else {
    await reveal(scope, path);
    await openSub(menus, path[path.length - 1]);
  }
  const level = menus.nth((await menus.count()) - 1);
  const text = async (l: Locator) =>
    (await l.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  const items: string[] = [];
  for (const role of ITEM_ROLES)
    items.push(...(await text(level.getByRole(role))));
  // A submenu trigger states whether its menu is open; an item does not.
  const submenus = await text(level.getByRole("menuitem", { expanded: false }));
  await close(scope);
  return { items, submenus };
}

/** Where `label` is in the `top` menu: the path to it, through at most
 *  `depth` submenus, or null. Read from the menus themselves, so a route
 *  follows the bar as it is (an item moved into a category submenu is
 *  still found). */
export async function find(
  target: Target,
  top: string,
  label: string,
  depth = 2,
): Promise<string[] | null> {
  const scope = scopeOf(target);
  const key = `${scope.names.menuBar}\u0000${top}\u0000${label}`;
  const known = routes.get(scope.page)?.get(key);
  if (known) return [...known];
  const matches = (name: string) =>
    name === label || menuItemName(label).test(name);
  const walk = async (
    path: string[],
    left: number,
  ): Promise<string[] | null> => {
    const { items, submenus } = await list(target, path);
    if (items.some((name) => matches(name) && !submenus.includes(name))) {
      return [...path, label];
    }
    if (left === 0) return null;
    for (const sub of submenus) {
      const hit = await walk([...path, sub], left - 1);
      if (hit) return hit;
    }
    return null;
  };
  const route = await walk([top], depth);
  if (route) {
    const table = routes.get(scope.page) ?? new Map<string, string[]>();
    table.set(key, route);
    routes.set(scope.page, table);
  }
  return route;
}

/** The routes `find` walked, per page: the menus do not move under a
 *  running page, and walking a category menu opens every submenu. */
const routes = new WeakMap<Page, Map<string, string[]>>();
