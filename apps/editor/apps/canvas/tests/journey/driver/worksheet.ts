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
import { PNG } from "pngjs";

import { cellOfA1 } from "@paged-media/sheet-host-model/a1";

const KEY = process.platform === "darwin" ? "Meta" : "Control";

/** "B2" as the grid's row and column index, its headings counted first. */
function place(a1: string): { row: number; col: number } {
  const { row, col } = cellOfA1(a1)!;
  return { row: row + 2, col: col + 2 };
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

  async open(search = "?profile=solo:sheet"): Promise<void> {
    await this.page.goto(`/${search}`);
    await this.ready();
    await expect.poll(() => this.inked()).toBeGreaterThan(1000);
  }

  /** How many pixels at the top left of the cells are not white: lines,
   *  headings, values. The whole canvas would count the scroll bars over
   *  it, and a sheet that never appeared would pass. */
  async inked(): Promise<number> {
    const canvas = this.page.getByTestId("sheet-worksheet-canvas");
    const { x, y } = (await canvas.boundingBox())!;
    const clip = { x, y, width: 400, height: 200 };
    const png = PNG.sync.read(await this.page.screenshot({ clip }));
    let n = 0;
    for (let i = 0; i < png.data.length; i += 4)
      if (png.data[i]! < 250 || png.data[i + 1]! < 250) n += 1;
    return n;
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
    await this.choose(item);
  }

  /** Where a cell is on the screen; it becomes the active one. */
  async box(a1: string) {
    await this.goTo(a1);
    // The field stands where the cell is once the sheet has been drawn.
    const at = async () => JSON.stringify(await this.field().boundingBox());
    let box = "";
    await expect
      .poll(async () => box === (box = await at()), { intervals: [120] })
      .toBe(true);
    return JSON.parse(box) as { x: number; y: number };
  }

  /** Right-click the heading of a cell's column or row, and choose. */
  async headingMenu(
    of: "column" | "row",
    a1: string,
    item: string | RegExp,
  ): Promise<void> {
    const cell = await this.box(a1);
    const area = (await this.page
      .getByTestId("sheet-worksheet-area")
      .boundingBox())!;
    await this.page.mouse.click(
      of === "column" ? cell.x + 12 : area.x + 12,
      of === "column" ? area.y + 8 : cell.y + 6,
      { button: "right" },
    );
    await this.choose(item);
  }

  /** Right-click a tab, and choose. */
  async tabMenu(name: string, item: string | RegExp): Promise<void> {
    await this.tab(name).click({ button: "right" });
    await this.choose(item);
  }

  /** A command of a menu in the menu bar's menu. */
  async submenu(
    top: string,
    under: string,
    item: string | RegExp,
  ): Promise<void> {
    await this.page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: top, exact: true })
      .click();
    await this.page.getByRole("menuitem", { name: under }).click();
    await this.choose(item);
  }

  /** The entry of the open menu. */
  async choose(item: string | RegExp): Promise<void> {
    await this.page
      .getByRole("menu")
      .getByRole("menuitem", { name: item })
      .first()
      .click();
    await expect(this.page.getByRole("menu")).toHaveCount(0);
  }

  /** The sheets' names, in the order of their tabs. */
  names(): Promise<string[]> {
    return this.page.getByTestId("sheet-tab").allInnerTexts();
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

  /** How many pages the engine holds: none, since a workbook lives in the
   *  module. */
  async enginePages(): Promise<number> {
    return this.page.evaluate(
      async () =>
        (
          await (
            globalThis as unknown as {
              __canvas: {
                client: { documentMeta(): Promise<{ pageCount: number }> };
              };
            }
          ).__canvas.client.documentMeta()
        ).pageCount,
    );
  }
}
