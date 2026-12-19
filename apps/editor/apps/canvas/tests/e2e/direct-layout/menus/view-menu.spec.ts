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

// The View menu (the brief's 08.07) at release check 5's size: 1280 × 720
// in German with the browser's text enlarged. The keyboard reaches its
// final row, Focus workspace options…, which says how to come back before
// it enters Focus; coming back restores the view as it was. No command
// that deletes a picture is filed under View (the image guides moved to
// Image, the brief's chapter 33).

import { expect, test, type Page } from "@playwright/test";

import { editorScope, matrix, menus } from "../../../drivers";
import { openCanvas } from "../../../fidelity/canvas-driver";
import { loadShellFixture } from "../../harness/shell-surface";

/** The camera, the canvas's box and the docks: what "the same view" is. */
function viewState(page: Page) {
  return page.evaluate(() => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            camera: { read(): { scale: number; tx: number; ty: number } };
          };
          elementSelection?: Array<{ kind: string; id: string }>;
        };
      }
    ).__canvas;
    const viewport = document
      .querySelector('[data-canvas-surface="viewport"]')
      ?.getBoundingClientRect();
    const docks = [...document.querySelectorAll("[data-dl-dock]")].map(
      (d) =>
        `${d.getAttribute("data-dl-dock")} ${Math.round(d.getBoundingClientRect().width)}`,
    );
    const cam = c.client.camera.read();
    return {
      cam: { scale: cam.scale, tx: Math.round(cam.tx), ty: Math.round(cam.ty) },
      viewport: viewport
        ? [Math.round(viewport.width), Math.round(viewport.height)]
        : null,
      docks,
      selection: (c.elementSelection ?? []).map((e) => `${e.kind}:${e.id}`),
    };
  });
}

test.describe("Direct Layout · View menu", () => {
  test.use(
    matrix.compose(matrix.browserZoom(125, "1280x720"), matrix.locale("de-AT")),
  );

  test("DL-08.07 — at 1280 × 720 in German with enlarged text, F10 and the arrows reach View's final row; Focus says how to come back, and coming back restores the same view; no picture deletion under View", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openCanvas(page, { search: "?workspace=direct" });
    await loadShellFixture(page);
    const scope = editorScope(page, { locale: "de-AT" });
    await expect
      .poll(() => viewState(page).then((s) => s.docks.length))
      .toBeGreaterThan(0);
    const before = await viewState(page);

    // The menus move the focus after the key's event: read it once it has
    // moved, or the next key goes one row too far.
    const step = async (key: string) => {
      const from = await page.evaluateHandle(() => document.activeElement);
      await page.keyboard.press(key);
      await page.waitForFunction(
        (el) =>
          document.activeElement !== el &&
          document.activeElement !== document.body,
        from,
      );
      await from.dispose();
    };
    const focusInMenu = () =>
      page.evaluate(() => {
        const open = [...document.querySelectorAll('[role="menu"]')].pop();
        return open?.contains(document.activeElement) ?? false;
      });

    // F10 enters the bar; ArrowRight walks it to View, or to More when
    // the enlarged German bar nests View there.
    const triggers = menus.bar(scope).locator("[data-menu-trigger]");
    await page.locator('[data-canvas-surface="viewport"]').focus();
    await page.keyboard.press("F10");
    await expect(triggers.first()).toBeFocused();
    const onTrigger = () =>
      page.evaluate(() =>
        document.activeElement?.getAttribute("data-menu-trigger"),
      );
    for (
      let i = 0;
      i < 12 && !["View", "More", "Menu"].includes((await onTrigger()) ?? "");
      i++
    )
      await step("ArrowRight");
    const top = await onTrigger();
    expect(["View", "More", "Menu"]).toContain(top);

    // ArrowDown opens it (and ArrowRight View inside More); the arrows
    // reach View's final row, on screen.
    await page.keyboard.press("ArrowDown");
    const menu = page.getByRole("menu");
    await expect(menu).toHaveCount(1);
    await expect.poll(focusInMenu).toBe(true);
    const focusedName = () =>
      page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
    if (top !== "View") {
      for (let i = 0; i < 20 && !/^Ansicht/u.test(await focusedName()); i++)
        await step("ArrowDown");
      expect(await focusedName()).toMatch(/^Ansicht/u);
      await page.keyboard.press("ArrowRight");
      await expect(menu).toHaveCount(2);
      await expect.poll(focusInMenu).toBe(true);
    }
    const isLast = () =>
      page.evaluate(() => {
        const open = [...document.querySelectorAll('[role="menu"]')].pop();
        const rows = open?.querySelectorAll(
          '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
        );
        const last = rows?.[rows.length - 1];
        return last !== undefined && last === document.activeElement;
      });
    for (let i = 0; i < 80 && !(await isLast()); i++) await step("ArrowDown");
    expect(await isLast()).toBe(true);
    const last = page.locator(":focus");
    await expect(last).toHaveText(/Fokus-Arbeitsbereich/u);
    // Whole, to a sub-pixel of the scaled layout.
    await expect(last).toBeInViewport({ ratio: 0.99 });

    // Its options say how to come back before Focus is entered.
    await page.keyboard.press("Enter");
    const options = page.locator("[data-focus-options]");
    await expect(options).toBeVisible();
    await expect(options.locator("[data-focus-return-key]")).toContainText(
      /\./u,
    );
    await options.locator("[data-focus-enter]").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-focus-exit]")).toBeVisible();
    // The docks step aside (kept mounted): the canvas takes the room.
    await expect
      .poll(() => viewState(page).then((s) => s.viewport?.[0] ?? 0))
      .toBeGreaterThan(before.viewport?.[0] ?? 0);

    // Coming back with the key it named: the same view.
    await page.keyboard.press("ControlOrMeta+.");
    await expect(page.locator("[data-focus-exit]")).toHaveCount(0);
    await expect.poll(() => viewState(page)).toEqual(before);

    // No command that deletes a picture is filed under View.
    const underView = await page.evaluate(() =>
      (
        globalThis as unknown as {
          __canvas: {
            registries: {
              menus: { list(): Array<{ path: string; command: string }> };
            };
          };
        }
      ).__canvas.registries.menus
        .list()
        .filter((m) => m.path === "View" || m.path.startsWith("View/"))
        .map((m) => `${m.path} ${m.command}`),
    );
    expect(underView.length).toBeGreaterThan(10);
    expect(
      underView.filter(
        (row) =>
          /image|picture/iu.test(row) &&
          /delete|remove|clear|discard/iu.test(row),
      ),
    ).toEqual([]);
  });
});
