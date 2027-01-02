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

// Journey: the commands of a worksheet, each run the way a person runs it
// (its key, the menu of a heading or of a tab, the menu bar) and seen in the
// sheet.

import { expect, test } from "@playwright/test";
import { covers } from "@paged-media/test-kit";

import { parts } from "../../headless/file-parts";
import { pickNext, readFromDisk, withDisk } from "../driver/disk";
import { Worksheet } from "../driver/worksheet";

test.describe("journey · the commands of a worksheet", () => {
  test("its keys set the look, the zoom, find and comment @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    covers(
      "keybinding:cmd+b→media.paged.sheet.command.toggleBold",
      "keybinding:cmd+i→media.paged.sheet.command.toggleItalic",
      "keybinding:cmd+u→media.paged.sheet.command.toggleUnderline",
      "keybinding:cmd+1→media.paged.sheet.command.formatCells",
      "keybinding:cmd+=→media.paged.sheet.command.zoomIn",
      "keybinding:cmd++→media.paged.sheet.command.zoomIn",
      "keybinding:cmd+-→media.paged.sheet.command.zoomOut",
      "keybinding:cmd+0→media.paged.sheet.command.zoom100",
      "keybinding:cmd+g→media.paged.sheet.command.findNext",
      "keybinding:ctrl+b→media.paged.sheet.command.toggleBold",
      "keybinding:ctrl+i→media.paged.sheet.command.toggleItalic",
      "keybinding:ctrl+u→media.paged.sheet.command.toggleUnderline",
      "keybinding:ctrl+1→media.paged.sheet.command.formatCells",
      "keybinding:ctrl+=→media.paged.sheet.command.zoomIn",
      "keybinding:ctrl++→media.paged.sheet.command.zoomIn",
      "keybinding:ctrl+-→media.paged.sheet.command.zoomOut",
      "keybinding:ctrl+0→media.paged.sheet.command.zoom100",
      "keybinding:ctrl+g→media.paged.sheet.command.findNext",
    );
    covers(
      "keybinding:shift+f2→media.paged.sheet.command.newComment",
      "command:media.paged.sheet.command.zoomIn",
      "command:media.paged.sheet.command.zoomOut",
      "command:media.paged.sheet.command.zoom100",
    );
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("apple", "pear", "apple pie");
    await sheet.goTo("A1");
    const pressed = (part: string) =>
      page.locator(`[data-format-bar="${part}"]`);
    for (const mod of ["Meta", "Control"]) {
      const on = mod === "Meta" ? "true" : "false";
      for (const [key, part] of [
        ["b", "bold"],
        ["i", "italic"],
        ["u", "underline"],
      ] as const) {
        await page.keyboard.press(`${mod}+${key}`);
        await expect(pressed(part)).toHaveAttribute("aria-pressed", on);
      }
      const zoom = page.getByTestId("sheet-zoom");
      await page.keyboard.press(`${mod}+=`);
      await expect(zoom).toHaveValue("1.25");
      await page.keyboard.press(`${mod}++`);
      await expect(zoom).toHaveValue("1.5");
      await page.keyboard.press(`${mod}+-`);
      await expect(zoom).toHaveValue("1.25");
      await page.keyboard.press(`${mod}+0`);
      await expect(zoom).toHaveValue("1");

      await sheet.goTo("A1");
      await page.keyboard.press(`${mod}+f`);
      await page.locator("[data-sheet-find-needle]").fill("apple");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await expect(sheet.field()).toBeFocused();
      await sheet.goTo("A1");
      await page.keyboard.press(`${mod}+g`);
      await expect(sheet.address()).toHaveValue("A3");

      await page.keyboard.press(`${mod}+1`);
      const dock = page.locator('[data-dl-dock="right"]');
      await expect(dock).toBeVisible();
      await sheet.goTo("A1");
    }
    await page.keyboard.press("Shift+F2");
    await page.getByTestId("sheet-comment-text").fill("Which apple?");
    await page.getByTestId("sheet-comment-author").fill("Reader");
    await page.getByTestId("sheet-comment-ok").click();
    await expect(sheet.field()).toBeFocused();
    await page.keyboard.press("Shift+F2");
    await expect(page.getByTestId("sheet-thread-comment")).toContainText(
      "Which apple?",
    );
  });

  test("the menus of its headings fit columns and rows to what is in them @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    covers(
      "menu:Context/AutoFit column width",
      "menu:Context/AutoFit row height",
      "command:media.paged.sheet.command.fitColumns",
      "command:media.paged.sheet.command.fitRows",
    );
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("a long entry that wants a wide column");
    const before = await sheet.box("B1");
    await sheet.headingMenu("column", "A1", "AutoFit column width");
    const wide = await sheet.box("B1");
    expect(wide.x).toBeGreaterThan(before.x + 80);

    await sheet.goTo("A1");
    await page.locator('[data-format-bar="size"]').selectOption("36");
    await sheet.headingMenu("row", "A1", "AutoFit row height");
    expect((await sheet.box("A2")).y).toBeGreaterThan(before.y + 30);
    // One step each.
    await sheet.chord("z");
    await sheet.chord("z");
    expect((await sheet.box("A2")).y).toBeLessThan(before.y + 25);
  });

  test("the menu of a tab adds, names, doubles, moves and deletes sheets @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    covers(
      "menu:Context/Add sheet",
      "menu:Context/Rename sheet",
      "menu:Context/Duplicate sheet",
      "menu:Context/Move sheet left",
      "menu:Context/Move sheet right",
      "menu:Context/Delete sheet",
      "command:media.paged.sheet.command.renameSheet",
    );
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("3");
    // A tab's menu is the sheet's, a cell's is the cells'.
    await sheet.tab("Sheet1").click({ button: "right" });
    const rows = page.getByRole("menu").getByRole("menuitem");
    await expect(rows.filter({ hasText: "Insert rows" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await sheet.field().click({ button: "right", force: true });
    await expect(rows.filter({ hasText: "Insert rows" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "Rename sheet" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await sheet.tabMenu("Sheet1", "Rename sheet");
    await page.getByTestId("sheet-tab-name").fill("Inputs");
    await page.keyboard.press("Enter");
    await expect.poll(() => sheet.names()).toEqual(["Inputs"]);
    await sheet.tabMenu("Inputs", "Duplicate sheet");
    await expect.poll(() => sheet.names()).toEqual(["Inputs", "Inputs (2)"]);
    await sheet.goTo("A1");
    await expect(sheet.cell("A1")).toHaveText("3");
    await sheet.tabMenu("Inputs (2)", "Move sheet left");
    await expect.poll(() => sheet.names()).toEqual(["Inputs (2)", "Inputs"]);
    await sheet.tabMenu("Inputs (2)", "Move sheet right");
    await expect.poll(() => sheet.names()).toEqual(["Inputs", "Inputs (2)"]);
    await sheet.tabMenu("Inputs (2)", "Add sheet");
    await expect.poll(() => sheet.names()).toHaveLength(3);
    await sheet.tabMenu("Inputs (2)", "Delete sheet");
    await expect.poll(() => sheet.names()).toHaveLength(2);
    await sheet.chord("z");
    await expect.poll(() => sheet.names()).toHaveLength(3);
    await sheet.tab("Inputs (2)").click();
    await expect(sheet.cell("A1")).toHaveText("3");
  });

  test("its file keys save under another name, and a print area goes with the file @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    covers(
      "keybinding:cmd+shift+s→paged.file.saveAs",
      "keybinding:ctrl+shift+s→paged.file.saveAs",
      "command:media.paged.sheet.command.printSelection",
      "command:media.paged.sheet.command.printWholeSheet",
    );
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("3", "4");
    /** Save as `name` by the keys; the parts of the file that says so. */
    const saveAs = async (keys: string, name: string) => {
      await pickNext(page, name);
      await page.keyboard.press(keys);
      await expect(page.locator("[data-document-chip]")).toHaveText(
        name.replace(".xlsx", ""),
      );
      const file = parts((await readFromDisk(page, name))!);
      return file.get("xl/workbook.xml")!.toString("utf8");
    };
    // The menu shows the key beside the command that has it, and there alone.
    await page
      .getByRole("menuitem", { name: "File", exact: true })
      .first()
      .click();
    const named = (item: RegExp) =>
      page.getByRole("menu").getByRole("menuitem", { name: item });
    await expect(named(/^Save as/)).toHaveText(/S$/);
    await expect(named(/^Save a copy/)).toHaveText("Save a copy…");
    await page.keyboard.press("Escape");
    await sheet.goTo("A1:B2");
    await sheet.submenu("File", "Print area", "Print only the selection");
    expect(await saveAs("Meta+Shift+s", "area.xlsx")).toMatch(
      /_xlnm\.Print_Area[^>]*>[^<]*\$A\$1:\$B\$2</,
    );
    await sheet.submenu("File", "Print area", "Print the whole sheet");
    expect(await saveAs("Control+Shift+s", "whole.xlsx")).not.toContain(
      "_xlnm.Print_Area",
    );
  });
});
