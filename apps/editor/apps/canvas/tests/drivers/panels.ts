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
// hidden behind another, else the Window menu, searched for the panel
// (the menu groups panels into categories, `Window ▸ Color ▸ Swatches`,
// and a spec names the panel, not where the menu files it this release).

import { expect, type Locator } from "@playwright/test";

import * as menus from "./menus";
import { scopeOf, type Target } from "./scope";

/** The dock tab of panel `name`, selected or not. */
export function tab(target: Target, name: string): Locator {
  return scopeOf(target).root.getByRole("tab", { name, exact: true });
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

/** Open panel `name` and wait until it shows. */
export async function open(target: Target, name: string): Promise<void> {
  if (await isOpen(target, name)) return;
  const docked = tab(target, name);
  if ((await docked.count()) === 1 && (await docked.isVisible())) {
    await docked.click();
  } else {
    await menus.run(target, await route(target, name));
  }
  await expect
    .poll(() => isOpen(target, name), { message: `the ${name} panel opens` })
    .toBe(true);
}

/** Close panel `name` with its own close control. */
export async function close(target: Target, name: string): Promise<void> {
  const scope = scopeOf(target);
  await open(scope, name);
  await scope.root
    .getByRole("button", { name: scope.names.closePanel(name), exact: true })
    .click();
  await expect
    .poll(() => isOpen(scope, name), { message: `the ${name} panel closes` })
    .toBe(false);
}
