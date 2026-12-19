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

// THE PANEL DRIVER. A panel is named by its title, in the editor's
// language. It is open when a person can see it: its dock tab selected,
// or a region, a tab panel or a floating dialog with its name on screen.
// Opening it goes the way a person does: its tab when it is docked and
// hidden behind another, else its launcher on the legacy cockpit's panel
// rail, else the Window menu, searched for the panel
// (the menu groups panels into categories, `Window ▸ Color ▸ Swatches`,
// and a spec names the panel, not where the menu files it this release).
//
// A spec that knows a panel by its registration id (`paged.layers`, a
// module's `media.paged.draw.panel.properties`) reaches its tab and its
// content through `data-dl-id`, which both shells' docks write
// (`tabById`, `contentById`).

import { expect, type Locator } from "@playwright/test";

import * as menus from "./menus";
import { dlId, scopeOf, type Target } from "./scope";

/** The dock tab of panel `name`, selected or not. */
export function tab(target: Target, name: string): Locator {
  return scopeOf(target).root.getByRole("tab", { name, exact: true });
}

/** The dock tab of the panel registered as `id`; with `selected`, only
 *  while it is (or is not) the group's selected tab. */
export function tabById(
  target: Target,
  id: string,
  options: { selected?: boolean } = {},
): Locator {
  return scopeOf(target).root.getByRole("tab", options).and(dlId(target, id));
}

/** The docked content of the panel registered as `id`: what scrolls and
 *  shows while its tab is selected. */
export function contentById(target: Target, id: string): Locator {
  return dlId(target, id).and(
    scopeOf(target).root.locator("[data-dl-content]"),
  );
}

/** Where panel `name` shows its content when it has a named surface of
 *  its own: a tab panel, a region, or a floating dialog. */
function surfaces(target: Target, name: string): Locator[] {
  const { root, page } = scopeOf(target);
  return [
    root.getByRole("tabpanel", { name, exact: true }),
    root.getByRole("region", { name, exact: true }),
    page.getByRole("dialog", { name, exact: true }),
  ];
}

/** Whether panel `name` is open and on screen. */
export async function isOpen(target: Target, name: string): Promise<boolean> {
  const selected = scopeOf(target).root.getByRole("tab", {
    name,
    exact: true,
    selected: true,
  });
  for (const at of [selected, ...surfaces(target, name)]) {
    if ((await at.count()) > 0 && (await at.first().isVisible())) return true;
  }
  return false;
}

/** The route to panel `name` in the Window menu. */
export async function route(target: Target, name: string): Promise<string[]> {
  const found = await menus.find(target, "Window", name);
  if (!found) throw new Error(`no panel "${name}" in the Window menu`);
  return found;
}

/** The legacy cockpit's panel rail launcher titled `name`, if the rail
 *  shows one (the `toolbar` "Panels"; Direct Layout has no rail). */
function railLauncher(target: Target, name: string): Locator {
  const { root, names } = scopeOf(target);
  return root
    .getByRole("toolbar", { name: names.panels, exact: true })
    .getByRole("button", { name, exact: true });
}

/** Click a rail launcher titled like panel `name`; whether the panel
 *  opened. Not every launcher opens the panel of its title: the cockpit's
 *  "Pages" steers the Properties inspector (and stays pressed), and the
 *  Pages panel is then still to be opened. */
async function viaLauncher(
  target: Target,
  name: string,
  launcher: Locator,
): Promise<boolean> {
  if ((await launcher.getAttribute("aria-pressed")) === "true") return false;
  await launcher.click();
  const opened = await expect
    .poll(() => isOpen(target, name), { timeout: 2_000 })
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  return opened;
}

/** Open panel `name` and wait until it shows: its dock tab when it is
 *  docked behind another, else its launcher on the cockpit's panel rail,
 *  else the Window menu. */
export async function open(target: Target, name: string): Promise<void> {
  if (await isOpen(target, name)) return;
  const docked = tab(target, name);
  const launcher = railLauncher(target, name);
  if ((await docked.count()) === 1 && (await docked.isVisible())) {
    await docked.click();
  } else if (
    (await launcher.count()) === 1 &&
    (await launcher.isVisible()) &&
    (await viaLauncher(target, name, launcher))
  ) {
    // Opened from the rail.
  } else {
    await menus.run(target, await route(target, name));
  }
  await expect
    .poll(() => isOpen(target, name), { message: `the ${name} panel opens` })
    .toBe(true);
}

/** Choose an entry of the own menu of the panel registered as `id`, named
 *  by the entry's hook (`[data-pages-view-item="spreads"]`). A Direct
 *  Layout dock has a panel's entries in its group's "⋯"; elsewhere the
 *  panel draws its own "⋯". */
export async function choose(
  target: Target,
  id: string,
  entry: string,
): Promise<void> {
  await openMenu(target, id);
  const row = scopeOf(target).page.locator(entry);
  await row.click();
  // A press while the menu still closes would not open it again.
  await expect(row).toHaveCount(0);
}

/** Open that menu and choose nothing. */
export async function openMenu(target: Target, id: string): Promise<void> {
  const { root } = scopeOf(target);
  const content = contentById(target, id);
  const own = content.locator("[data-panel-menu]");
  const group = root
    .locator("[data-dl-group]")
    .filter({ has: content })
    .locator("[data-dl-group-more]");
  await own.or(group).first().click();
}

/** Put another panel of the same group on screen, so the one at `shown` (its
 *  dock tab) is behind it. */
export async function cover(shown: Locator): Promise<void> {
  await shown
    .locator("xpath=ancestor::*[@role='tablist'][1]")
    .getByRole("tab", { selected: false })
    .first()
    .click();
  await expect(shown).toHaveAttribute("aria-selected", "false");
}

/** Close panel `name` with its own close control: the legacy dock tab's
 *  close button, or the Direct Layout group's "More actions" menu. */
export async function close(target: Target, name: string): Promise<void> {
  const scope = scopeOf(target);
  await open(scope, name);
  const button = scope.root.getByRole("button", {
    name: scope.names.closePanel(name),
    exact: true,
  });
  if ((await button.count()) > 0) {
    await button.first().click();
  } else {
    await scope.root
      .getByRole("button", {
        name: scope.names.panelActions(name),
        exact: true,
      })
      .click();
    await scope.page
      .getByRole("menuitem", {
        name: scope.names.closePanel(name),
        exact: true,
      })
      .click();
  }
  await expect
    .poll(() => isOpen(scope, name), { message: `the ${name} panel closes` })
    .toBe(false);
}
