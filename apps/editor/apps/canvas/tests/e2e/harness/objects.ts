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

// ADR 323 (Wave 6) — the shared steps of the object-model panel specs:
// read a property THROUGH `host.objects` (`__canvas.objects`, the one
// shared registry), undo exactly once, and open "Bind to data…" on a
// field as a dry run (the bind popover opens over the data door and is
// cancelled, so nothing is bound).

import { expect, type Locator, type Page } from "@playwright/test";

interface ObjectsGlobal {
  __canvas: {
    objects: {
      get(
        address: string,
        path: string,
      ): Promise<{ kind: string; value?: unknown }>;
      query(selector: string): Promise<string[]>;
    } | null;
    client: { undo(): Promise<unknown> };
  };
}

/** One read through `host.objects`: the value, or the read's kind
 *  (`mixed` / `absent` / `refused`). */
export function objGet(
  page: Page,
  address: string,
  path: string,
): Promise<unknown> {
  return page.evaluate(
    async ({ address, path }) => {
      const o = (globalThis as unknown as ObjectsGlobal).__canvas.objects;
      if (!o) return "no-registry";
      const v = await o.get(address, path);
      return v.kind === "value" ? (v.value ?? null) : v.kind;
    },
    { address, path },
  );
}

export function objQuery(page: Page, selector: string): Promise<string[]> {
  return page.evaluate(
    (s) => (globalThis as unknown as ObjectsGlobal).__canvas.objects!.query(s),
    selector,
  );
}

/** ONE undo step. */
export async function undoOnce(page: Page): Promise<void> {
  await page.evaluate(() =>
    (globalThis as unknown as ObjectsGlobal).__canvas.client.undo(),
  );
}

/** Style options stage a change of a shared definition (Direct Layout
 *  16.06): a field's commit drafts into the open "Edit style…" review, and
 *  Update style writes the whole draft as ONE undo step. Press it in
 *  `scope` (the Style options panel) and wait for the review to close. */
export async function updateStyle(scope: Locator): Promise<void> {
  const update = scope.locator('[data-cockpit-action="style-review-update"]');
  await expect(update).toBeEnabled();
  await update.click();
  await expect(scope.locator("[data-style-options-draft]")).toHaveCount(0);
}

/** The `[data-property-field]` wrapper every object-model field renders
 *  (schema-driven or bespoke). */
export function fieldOf(scope: Locator | Page, path: string): Locator {
  return scope.locator(`[data-property-field="${path}"]`).first();
}

/** Right-click a field → "Bind to data…". With paged.data serving the data
 *  door (data@1) the bind popover opens naming the path and the durable
 *  target (nothing is bound until a query and an expression are given; it is
 *  cancelled here). Before a bundle serves it the editor's not-yet dialog
 *  shows the same request. Returns the target selector. */
export async function bindToData(
  page: Page,
  field: Locator,
  path: string,
): Promise<{ selector: string; routed: boolean }> {
  await expect(field).toHaveAttribute("data-value-type", /.+/);
  await field.click({ button: "right" });
  await page.locator('[data-menu-item="bind-to-data"]').click();
  const dialog = page.locator("[data-bind-to-data]");
  // The bind popover (editor ADR 292) when a bundle serves the document's
  // data (data@1): it binds through that service, so it counts as routed.
  const popover = page.locator("[data-bind-popover]");
  await expect(popover.or(dialog).first()).toBeVisible();
  if (await popover.isVisible()) {
    await expect(popover).toHaveAttribute("data-bind-path", path);
    const selector = (await popover.getAttribute("data-bind-selector")) ?? "";
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    return { selector, routed: true };
  }
  await expect(dialog.locator("[data-bind-path]")).toHaveText(path);
  const selector =
    (await dialog.locator("[data-bind-selector]").textContent()) ?? "";
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  return { selector, routed: false };
}

/** The panel specs' family check: Bind to data… on `field` reaches
 *  the data door (the data bundle is loaded in the editor). */
export async function bindDryRun(
  page: Page,
  field: Locator,
  path: string,
): Promise<string> {
  const r = await bindToData(page, field, path);
  expect(r.routed, "Bind to data… reached the data door").toBe(true);
  return r.selector;
}
