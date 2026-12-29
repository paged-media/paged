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

// THE CONTROL BAR DRIVER. The bar is the group named "Control bar" (a
// `toolbar` or a `region` of that name in the Direct Layout shell). Its
// fields are named by what they set, with the unit after it in
// parentheses ("Leading (pt)"); a spec names the field ("Leading"). Its
// first field says what the controls edit (the brief's "Target first"):
// `target` reads it. While an edit context is entered, the bar shows the
// trail of contexts entered (`trail`, a `navigation` whose current entry
// is the context's own name), in the bar or floating over the work area.

import { expect, type Locator } from "@playwright/test";

import { labelled, scopeOf, type Target } from "./scope";

const FIELD_ROLES = ["spinbutton", "textbox", "combobox", "slider"] as const;

/** The control bar. */
export function region(target: Target): Locator {
  const scope = scopeOf(target);
  const name = scope.names.controlBar;
  return scope.root
    .getByRole("group", { name, exact: true })
    .or(scope.root.getByRole("toolbar", { name, exact: true }))
    .or(scope.root.getByRole("region", { name, exact: true }));
}

/** The bar's field named `label`. */
export function field(target: Target, label: string): Locator {
  const bar = region(target);
  const name = labelled(label);
  const [first, ...rest] = FIELD_ROLES.map((role) =>
    bar.getByRole(role, { name }),
  );
  return rest.reduce((acc, l) => acc.or(l), first);
}

/** What field `label` shows: an input's text, a list's chosen option. */
export async function read(target: Target, label: string): Promise<string> {
  const f = field(target, label);
  await expect(f, `the bar's ${label} field`).toBeVisible();
  return f.evaluate((el) =>
    el instanceof HTMLSelectElement
      ? (el.selectedOptions[0]?.text ?? "")
      : el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value
        : (el.textContent ?? "").trim(),
  );
}

/** Type `value` into field `label` and commit it with Enter. */
export async function write(
  target: Target,
  label: string,
  value: string,
): Promise<void> {
  const f = field(target, label);
  await f.fill(value);
  await f.press("Enter");
}

/** What the bar edits ("Text frame", "Headline"), or null when it names
 *  no target (nothing selected). */
export async function target(target: Target): Promise<string | null> {
  const scope = scopeOf(target);
  const bar = region(scope);
  const name = scope.names.target;
  const named = bar
    .getByRole("status", { name, exact: true })
    .or(bar.getByRole("button", { name, exact: true }))
    .or(bar.getByRole("combobox", { name, exact: true }))
    .or(bar.getByRole("textbox", { name, exact: true }));
  if ((await named.count()) === 0) return null;
  const text = await named
    .first()
    .evaluate((el) =>
      el instanceof HTMLInputElement || el instanceof HTMLSelectElement
        ? el.value
        : (el.textContent ?? ""),
    );
  return text.replace(/\s+/g, " ").trim();
}

/** The bar's control of `role` and `name`, where the bar shows it: on the
 *  bar itself, or in the "More controls" panel that takes what the
 *  window's width leaves no room for (the Direct Layout bar), opened. */
export async function control(
  target: Target,
  role: "button" | "combobox" | "spinbutton" | "radio" | "checkbox",
  name: RegExp,
): Promise<Locator> {
  const scope = scopeOf(target);
  const onBar = region(scope).getByRole(role, { name }).first();
  const more = region(scope).getByRole("button", { name: scope.names.more });
  // The bar is laid out once it offers either.
  await expect(onBar.or(more).first(), `${name} or More`).toBeVisible();
  if (await onBar.isVisible()) return onBar;
  const panel = scope.page.getByRole("dialog", {
    name: scope.names.moreControls,
    exact: true,
  });
  if (!(await panel.isVisible())) await more.click();
  await expect(panel).toBeVisible();
  const inMore = panel.getByRole(role, { name }).first();
  // A group the bar shows in its short form is not in More until that form
  // is pressed.
  for (const short of await region(scope)
    .locator("[data-bar-label-open]")
    .all()) {
    if (await inMore.isVisible()) break;
    await short.click();
    await inMore.waitFor({ timeout: 1_000 }).catch(() => {});
  }
  return inMore;
}

/** The trail of the entered edit contexts and groups; its current entry
 *  (`aria-current`) names the context the bar edits. */
export function trail(target: Target): Locator {
  const scope = scopeOf(target);
  return scope.root.getByRole("navigation", {
    name: scope.names.editContext,
    exact: true,
  });
}

/** The name of the edit context the bar is in, or null outside one. */
export async function context(target: Target): Promise<string | null> {
  const here = trail(target).locator('[aria-current="location"]');
  if ((await here.count()) === 0) return null;
  return ((await here.first().textContent()) ?? "").trim();
}
