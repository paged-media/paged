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

// THE DOCUMENT TABS DRIVER (editor ADR 1250). The open documents are a tab
// list named "Open documents", one tab a document, each named by the
// document and its save state ("Cover, Unsaved changes"). With one document
// open there is none. A tab is closed with Delete while it has the focus:
// its cross is for the pointer alone.

import { expect, type Locator } from "@playwright/test";

import { scopeOf, type Target } from "./scope";

export const TABS = "Open documents";

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The tab list. */
export function strip(target: Target): Locator {
  return scopeOf(target).root.getByRole("tablist", { name: TABS });
}

/** Every open document's tab, in their order. */
export function tabs(target: Target): Locator {
  return strip(target).getByRole("tab");
}

/** The tab of the document called `name`. */
export function tab(target: Target, name: string): Locator {
  return strip(target).getByRole("tab", {
    name: new RegExp(`^${escaped(name)},`),
  });
}

/** Expect these documents open, in this order, and `shown` on screen. */
export async function expectOpen(
  target: Target,
  names: readonly string[],
  shown: string,
): Promise<void> {
  await expect(tabs(target)).toHaveText([...names]);
  await expect(tab(target, shown)).toHaveAttribute("aria-selected", "true");
}

/** Expect `shown` on screen while a modal question is open. The question
 *  hides the page behind it from assistive technology, the tabs with it, so
 *  `expectOpen` finds none then. */
export async function expectShownBehindDialog(
  target: Target,
  shown: string,
): Promise<void> {
  await expect(
    scopeOf(target).root.getByRole("tab", {
      name: new RegExp(`^${escaped(shown)},`),
      includeHidden: true,
    }),
  ).toHaveAttribute("aria-selected", "true");
}

/** Expect that the file just opened took a tab of its own, the last of
 *  `count`, and is on screen: nothing was asked, for the document that was
 *  there is still open. Where an editor holds one document (the cockpit, a
 *  host's profile) an open asks about unsaved work instead. */
export async function expectOpenedBeside(
  target: Target,
  count: number,
): Promise<void> {
  await expect(tabs(target)).toHaveCount(count, { timeout: 45_000 });
  await expect(tabs(target).last()).toHaveAttribute("aria-selected", "true");
  await expect(
    scopeOf(target).page.getByTestId("replace-document-dialog"),
  ).toHaveCount(0);
}

/** Show the open document at `index` (from 0), whatever its name. */
export async function showAt(target: Target, index: number): Promise<void> {
  await tabs(target).nth(index).click();
  await expect(tabs(target).nth(index)).toHaveAttribute(
    "aria-selected",
    "true",
  );
}

/** Show the document called `name`, as a click on its tab does. */
export async function show(target: Target, name: string): Promise<void> {
  await tab(target, name).click();
  await expect(tab(target, name)).toHaveAttribute("aria-selected", "true");
}

/** Ask to close the document called `name` from the keyboard. Whether it
 *  goes is the save question's when it has unsaved work. */
export async function close(target: Target, name: string): Promise<void> {
  await tab(target, name).focus();
  await scopeOf(target).page.keyboard.press("Delete");
}
