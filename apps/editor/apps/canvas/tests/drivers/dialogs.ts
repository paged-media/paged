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

// THE DIALOG DRIVER. A dialog is a `dialog` or an `alertdialog` named by
// its title; its answers are buttons named by what they do. Escape
// dismisses a dialog that may be dismissed (the safe choice).

import { expect, type Locator } from "@playwright/test";

import { scopeOf, type Target } from "./scope";

/** The dialog titled `name` (modal or not). */
export function dialog(target: Target, name: string | RegExp): Locator {
  const { page } = scopeOf(target);
  return page
    .getByRole("dialog", { name, exact: true })
    .or(page.getByRole("alertdialog", { name, exact: true }));
}

/** Expect dialog `name` on screen; return it. */
export async function expectOpen(
  target: Target,
  name: string | RegExp,
): Promise<Locator> {
  const d = dialog(target, name);
  await expect(d, `the ${name} dialog`).toBeVisible();
  return d;
}

/** Expect dialog `name` gone. */
export async function expectClosed(
  target: Target,
  name: string | RegExp,
): Promise<void> {
  await expect(dialog(target, name), `the ${name} dialog closed`).toHaveCount(
    0,
  );
}

/** Answer dialog `name` with its button `answer`. By default the dialog
 *  must close; pass `{ closes: false }` for an answer that keeps it. */
export async function answer(
  target: Target,
  name: string | RegExp,
  answer: string,
  options: { closes?: boolean } = {},
): Promise<void> {
  const d = await expectOpen(target, name);
  await d.getByRole("button", { name: answer, exact: true }).click();
  if (options.closes !== false) await expectClosed(target, name);
}

/** Dismiss dialog `name` with Escape. */
export async function dismiss(
  target: Target,
  name: string | RegExp,
): Promise<void> {
  const d = await expectOpen(target, name);
  if (!(await d.evaluate((el) => el.contains(document.activeElement)))) {
    await d.focus();
  }
  await scopeOf(target).page.keyboard.press("Escape");
  await expectClosed(target, name);
}
