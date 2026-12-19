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

// ADR 240 — what the cockpit hides stays mounted in an <Activity>: the
// side columns under Tab / Shift+Tab, the left panel of a mode left
// behind, the dock tabs that are not on screen, and the document viewport
// under an export-style mode. Hidden, a panel keeps its state and its DOM
// (a typed query, a scroll position) and holds no subscription; shown
// again, it is the same panel, not a new one.

import { expect, test, type Page } from "@playwright/test";

import { covers } from "@paged-media/test-kit";

import { docks, legacyOnly, panels } from "../drivers";
import { blurAll, openShell, setMode } from "./harness/shell-surface";

const invoke = (page: Page, id: string) =>
  page.evaluate(
    (cmd) =>
      (
        globalThis as unknown as {
          __canvas: {
            registries: { commands: { invoke(id: string): Promise<unknown> } };
          };
        }
      ).__canvas.registries.commands.invoke(cmd),
    id,
  );

const openPanel = (page: Page, id: string) =>
  invoke(page, `paged.panel.show.${id}`);

/** The search field of the left dock's first panel. */
const leftSearch = (page: Page) =>
  docks.onSide(page, "left").getByRole("searchbox").first();

test.describe("hidden panels stay mounted (ADR 240)", () => {
  test("a query typed in the left panel survives the chrome toggle hiding the panels", async ({
    page,
  }) => {
    covers("command:paged.view.toggleChrome");
    await openShell(page, { doc: true });
    const search = leftSearch(page);
    await expect(search).toBeVisible();
    await search.fill("2");
    await blurAll(page);
    await invoke(page, "paged.view.toggleChrome");
    await expect(search).toBeHidden();
    await invoke(page, "paged.view.toggleChrome");
    await expect(search).toBeVisible();
    await expect(search).toHaveValue("2");
  });

  test("a mode's left panel keeps its state across a mode round trip", async ({
    page,
  }) => {
    await openShell(page, { doc: true });
    const search = leftSearch(page);
    await search.fill("2");
    await setMode(page, "content");
    await legacyOnly(
      test,
      "Content's one left panel takes the place of Design's (Direct Layout's reference groups stay in every workspace)",
      () => expect(search).toBeHidden(),
    );
    await setMode(page, "design");
    await expect(search).toBeVisible();
    await expect(search).toHaveValue("2");
  });

  test("a dock tab keeps its scroll position while another tab is on screen", async ({
    page,
  }) => {
    await openShell(page, { doc: true });
    await openPanel(page, "paged.keyboard-shortcuts");
    const shortcuts = panels.tab(page, "Keyboard shortcuts");
    const tabpanel = page.getByRole("tabpanel", {
      name: "Keyboard shortcuts",
      exact: true,
    });
    await expect(tabpanel).toBeVisible();
    // The element that scrolls: the tab panel, or the panel's own list
    // inside it (the shortcuts panel scrolls its list under a fixed
    // header).
    await expect
      .poll(() =>
        tabpanel.evaluate((root) => {
          for (const el of [root, ...root.querySelectorAll("*")]) {
            const { overflowY } = getComputedStyle(el);
            if (
              (overflowY === "auto" || overflowY === "scroll") &&
              el.scrollHeight > el.clientHeight + 400
            ) {
              el.setAttribute("data-test-scroller", "");
              return true;
            }
          }
          return false;
        }),
      )
      .toBe(true);
    const scroller = page.locator("[data-test-scroller]");
    const scrolled = await scroller.evaluate((el) => {
      el.scrollTop = 400;
      return el.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
    // Another tab of the same group.
    await shortcuts
      .locator("xpath=ancestor::*[@role='tablist'][1]")
      .getByRole("tab", { selected: false })
      .first()
      .click();
    await expect(tabpanel).toBeHidden();
    await shortcuts.click();
    await expect(tabpanel).toBeVisible();
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollTop))
      .toBe(scrolled);
  });

  test("the viewport is kept, not remounted, under the Export mode", async ({
    page,
  }) => {
    await openShell(page, { doc: true });
    const canvas = page.locator("[data-paged-canvas]");
    await expect(canvas).toBeVisible();
    await canvas.evaluate((el) => el.setAttribute("data-kept", "1"));
    await setMode(page, "export");
    await expect(canvas).toBeHidden();
    await setMode(page, "design");
    await expect(canvas).toBeVisible();
    // The same element: the transferred canvas and its camera stayed.
    await expect(canvas).toHaveAttribute("data-kept", "1");
  });
});
