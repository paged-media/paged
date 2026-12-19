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

// THE TOOL RAIL DRIVER. The rail is the `toolbar` named "Tools"; a tool is
// a toggle button named for the tool, its shortcut in parentheses
// ("Selection (V)"), pressed while it is the tool in hand. A tool that
// shares a slot with others sits in the slot's flyout, a `menu` the slot
// opens on Shift+F10 (or a secondary click); choosing it there puts it in
// the slot. A window too short for every slot leaves the rest to All tools,
// the `dialog` the rail's last button opens and whose count the button's
// name carries (editor ADR 1255); a tool chosen there shows in a slot of
// its own while it is in hand.

import { expect, type Locator } from "@playwright/test";

import {
  accessibleName,
  all,
  labelled,
  menuItemName,
  scopeOf,
  type Target,
} from "./scope";

/** The tool rail. */
export function toolbar(target: Target): Locator {
  const scope = scopeOf(target);
  return scope.root.getByRole("toolbar", {
    name: scope.names.tools,
    exact: true,
  });
}

/** The rail's slots: one button per tool family the rail shows now. */
export function slots(target: Target): Locator {
  return toolbar(target).getByRole("group").getByRole("button");
}

/** The rail's All tools button. Its name counts the slots a short window
 *  leaves off the rail: "All tools (5 more tools not on the rail)". */
export function allTools(target: Target): Locator {
  const scope = scopeOf(target);
  return toolbar(scope).getByRole("button", {
    name: labelled(scope.names.allTools),
  });
}

/** How many slots the rail leaves to All tools (0 when it shows them
 *  all). */
export async function hidden(target: Target): Promise<number> {
  const name = await accessibleName(allTools(target));
  return Number(/\((\d+)/u.exec(name)?.[1] ?? 0);
}

/** Open All tools; its dialog. */
export async function openAllTools(target: Target): Promise<Locator> {
  const scope = scopeOf(target);
  const dialog = scope.page.getByRole("dialog", {
    name: scope.names.allTools,
    exact: true,
  });
  if (!(await dialog.isVisible())) await allTools(scope).click();
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The rail button of tool `name` (shown in its slot now). */
export function tool(target: Target, name: string): Locator {
  return toolbar(target).getByRole("button", { name: labelled(name) });
}

/** The tool in hand: the pressed rail button's name, without its
 *  shortcut; null when no tool is pressed. */
export async function active(target: Target): Promise<string | null> {
  const pressed = toolbar(target).getByRole("button", { pressed: true });
  if ((await pressed.count()) === 0) return null;
  return (await accessibleName(pressed.first())).replace(/\s*\(.*\)$/, "");
}

/** Take tool `name` in hand: its button, its slot's flyout, or All
 *  tools. Two families may each have a tool of that name (the image tools'
 *  Rectangle beside the editor's): `family` ("Core · Frames and shapes")
 *  says whose, and the tool is then taken from that family in All tools. */
export async function select(
  target: Target,
  name: string,
  family?: string,
): Promise<void> {
  const scope = scopeOf(target);
  const shown = tool(scope, name);
  if (family !== undefined) {
    if (!(await fromAllTools(scope, name, family)))
      throw new Error(`no tool "${name}" under "${family}" in All tools`);
  } else if ((await shown.count()) === 1) {
    await shown.click();
  } else if (
    !(await fromFlyout(scope, name)) &&
    !(await fromAllTools(scope, name))
  ) {
    throw new Error(
      `no tool "${name}" on the rail, in its flyouts or in All tools`,
    );
  }
  await expect(
    toolbar(scope).getByRole("button", { name: labelled(name), pressed: true }),
    `${name} is the tool in hand`,
  ).toBeVisible();
}

/** Open each slot's flyout in turn until one lists `name`; choose it.
 *  The flyout opens from the keyboard (Shift+F10 on the focused slot),
 *  which moves focus into it, so Escape closes one that does not list
 *  the tool. */
async function fromFlyout(target: Target, name: string): Promise<boolean> {
  const { page } = scopeOf(target);
  const menus = page.getByRole("menu");
  for (const slot of await all(toolbar(target).getByRole("button"))) {
    const before = await menus.count();
    await slot.focus();
    await page.keyboard.press("Shift+F10");
    const opened = await expect
      .poll(() => menus.count(), { timeout: 1_000 })
      .toBeGreaterThan(before)
      .then(() => true)
      .catch(() => false);
    if (!opened) continue;
    const flyout = menus.nth((await menus.count()) - 1);
    // Its items load with it; the first takes focus when they are in.
    await expect(flyout.getByRole("menuitem").first()).toBeVisible();
    await expect
      .poll(() => flyout.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    const item = flyout.getByRole("menuitem", { name: labelled(name) });
    if ((await item.count()) === 1) {
      await item.click();
      return true;
    }
    await page.keyboard.press("Escape");
    await expect(menus).toHaveCount(before);
  }
  return false;
}

/** Open All tools and choose `name` there; closed again when it is not
 *  listed. A tool's row is named by its title and its key. Where a module
 *  has a tool of the same name (the image tools' Rectangle), the editor's
 *  own is listed first. */
export async function fromAllTools(
  target: Target,
  name: string,
  family?: string,
): Promise<boolean> {
  const scope = scopeOf(target);
  if ((await allTools(scope).count()) !== 1) return false;
  const dialog = await openAllTools(scope);
  const within =
    family === undefined
      ? dialog
      : dialog.getByRole("region", { name: family, exact: true });
  const item = within.getByRole("button", { name: menuItemName(name) }).first();
  if ((await item.count()) === 0) {
    // The button that opened it closes it.
    await allTools(scope).click();
    await expect(dialog).toHaveCount(0);
    return false;
  }
  await item.click();
  await expect(dialog).toHaveCount(0);
  return true;
}
