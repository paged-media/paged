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

// THE WORKSPACE DRIVER. The workflow modes (Design, Content, Check, …)
// are the workspaces a person chooses among, in the header's workspace
// selector (Direct Layout 07.04, "workspace chooser"), a button named for
// the workspace in use ("Workspace: Design") whose menu lists every one as a
// radio item, the saved ones after the modes. A spec names a workspace by
// its title, as a person reads it.

import { expect, type Locator } from "@playwright/test";

import { escapeRegExp, scopeOf, type Target } from "./scope";

/** The header's workspace chooser. */
export function chooser(target: Target): Locator {
  const scope = scopeOf(target);
  const prefix = escapeRegExp(scope.names.workspace("\u0000")).split("\u0000");
  return scope.root.getByRole("button", {
    name: new RegExp(`^${prefix[0]}.+${prefix[1] ?? ""}$`, "u"),
  });
}

/** The radio items of the open workspace menu. */
function menuItems(target: Target): Locator {
  return scopeOf(target).page.getByRole("menuitemradio");
}

async function openMenu(target: Target): Promise<void> {
  await chooser(target).click();
  await expect(menuItems(target).first()).toBeVisible();
}

async function closeMenu(target: Target): Promise<void> {
  const { page } = scopeOf(target);
  await page.keyboard.press("Escape");
  await expect(menuItems(target)).toHaveCount(0);
}

/** The workspace in use, by title. */
export async function current(target: Target): Promise<string> {
  await expect(chooser(target), "a workspace chooser").toBeVisible();
  const scope = scopeOf(target);
  const [before, after] = scope.names.workspace("\u0000").split("\u0000");
  const name = (await chooser(target).getAttribute("aria-label")) ?? "";
  return name.slice(before.length, name.length - (after?.length ?? 0));
}

/** The workspaces offered, by title, in the chooser's order. */
export async function list(target: Target): Promise<string[]> {
  await openMenu(target);
  const out = (await menuItems(target).allInnerTexts()).map((t) =>
    t.replace(/\s+/g, " ").trim(),
  );
  await closeMenu(target);
  return out;
}

/** Choose workspace `name` and wait until it is the one in use. */
export async function choose(target: Target, name: string): Promise<void> {
  await openMenu(target);
  await scopeOf(target)
    .page.getByRole("menuitemradio", { name, exact: true })
    .click();
  await expect(menuItems(target)).toHaveCount(0);
  await expect
    .poll(() => current(target), { message: `${name} is in use` })
    .toBe(name);
}
