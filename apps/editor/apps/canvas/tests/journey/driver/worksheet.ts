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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The worksheet of a workbook application, as a person meets it: the keys go
// to the grid without a click, and what a cell shows is read where a screen
// reader reads it, in the accessible grid.

import { expect, type Page } from "@playwright/test";

const KEY = process.platform === "darwin" ? "Meta" : "Control";

/** "B2" as the grid's row and column index, its headings counted first. */
function place(a1: string): { row: number; col: number } {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(a1)!;
  let col = 0;
  for (const c of letters!) col = col * 26 + c.charCodeAt(0) - 64;
  return { row: Number(digits) + 1, col: col + 1 };
}

export class Worksheet {
  constructor(readonly page: Page) {}

  readonly root = () => this.page.getByTestId("sheet-worksheet");
  readonly field = () => this.page.getByTestId("sheet-cell-editor");
  readonly address = () => this.page.getByTestId("sheet-address");
  readonly formula = () => this.page.getByTestId("sheet-bar-formula");
  readonly stats = () => this.page.getByTestId("sheet-status-stats");
  readonly tab = (name: string) =>
    this.page.getByTestId("sheet-tab").filter({ hasText: name });

  async open(search = "?profile=solo:sheet-next"): Promise<void> {
    await this.page.goto(`/${search}`);
    await this.ready();
  }

  /** The cells are drawn and the grid takes keys. */
  async ready(): Promise<void> {
    await expect(this.root()).toHaveAttribute("data-worksheet-state", "ready", {
      timeout: 60_000,
    });
    await expect(this.field()).toBeFocused();
  }

  cell(a1: string) {
    const { row, col } = place(a1);
    return this.page
      .getByTestId("sheet-accessible-grid")
      .locator(
        `[role=row][aria-rowindex="${row}"] [role=gridcell][aria-colindex="${col}"]`,
      );
  }

  /** What is typed and entered, as from a keyboard: Enter goes down. */
  async enter(...entries: string[]): Promise<void> {
    for (const entry of entries) {
      await this.page.keyboard.type(entry);
      await this.page.keyboard.press("Enter");
    }
  }

  async goTo(ref: string): Promise<void> {
    await this.address().fill(ref);
    await this.address().press("Enter");
    await expect(this.field()).toBeFocused();
  }

  async renameTab(from: string, to: string): Promise<void> {
    await this.tab(from).dblclick();
    await this.page.getByTestId("sheet-tab-name").fill(to);
    await this.page.keyboard.press("Enter");
    await expect(this.tab(to)).toBeVisible();
  }

  /** A command of the menu bar, by what the person reads. */
  async menu(top: string, item: string | RegExp): Promise<void> {
    await this.page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: top, exact: true })
      .click();
    await this.page
      .getByRole("menu")
      .getByRole("menuitem", { name: item })
      .first()
      .click();
  }

  chord(key: string): Promise<void> {
    return this.page.keyboard.press(`${KEY}+${key}`);
  }

  /** Text another program copied. */
  async copied(text: string): Promise<void> {
    await this.page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await this.page.evaluate((t) => navigator.clipboard.writeText(t), text);
  }
}
