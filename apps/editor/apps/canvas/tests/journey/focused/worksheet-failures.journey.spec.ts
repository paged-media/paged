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

// Journey: what must not go wrong with a worksheet (the cases that block its
// release). Its work is never lost to a failed save, another window or a bad
// file, and the keyboard is enough.

import { expect, test, type Page } from "@playwright/test";

import { PNG } from "pngjs";

import { parts } from "../../headless/file-parts";
import { pickNext, readFromDisk, withDisk, writeToDisk } from "../driver/disk";
import {
  asTemplate,
  chartAsTab,
  firstHidden,
  withMacros,
} from "../driver/workbook-files";
import { Worksheet } from "../driver/worksheet";

const status = (page: Page) => page.locator("[data-save-status]");
const chip = (page: Page) => page.locator("[data-document-chip]");

/** What the disk does with the writes to come. */
type Disk = "works" | "refuses" | "waits";
const diskDoes = (page: Page, what: Disk) =>
  page.evaluate((what) => {
    const w = globalThis as unknown as {
      __write?: typeof FileSystemFileHandle.prototype.createWritable;
      __go?: () => void;
    };
    const proto = FileSystemFileHandle.prototype;
    w.__write ??= proto.createWritable;
    const real = w.__write;
    proto.createWritable = async function (...args) {
      if (what === "refuses")
        throw new DOMException("The request is not allowed", "NotAllowedError");
      if (what === "waits") await new Promise<void>((go) => (w.__go = go));
      return real.apply(this, args);
    };
  }, what);
const diskGoesOn = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { __go(): void }).__go());

/** The sheet of `name` on the disk, as the file has it. */
const cellsOf = async (page: Page, name: string) =>
  parts((await readFromDisk(page, name))!)
    .get("xl/worksheets/sheet1.xml")!
    .toString();

test.describe("journey · what must not go wrong with a worksheet", () => {
  test("a save that fails, is called off or is overtaken never says it is saved @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("12");

    // The dialog is called off: nothing is written, nothing is claimed.
    await page.evaluate(() => {
      const w = globalThis as unknown as Record<string, unknown>;
      const real = w.showSaveFilePicker;
      w.showSaveFilePicker = async () => {
        w.showSaveFilePicker = real;
        throw new DOMException("The user aborted a request.", "AbortError");
      };
    });
    await sheet.chord("s");
    await expect(status(page)).toHaveAttribute("data-save-state", "editing");

    await pickNext(page, "costs.xlsx");
    await sheet.chord("s");
    await expect(chip(page)).toHaveText("costs");
    await expect(status(page)).toHaveAttribute(
      "data-save-state",
      /^(saved-local|synced)$/,
    );

    // The right to write is taken back.
    await sheet.goTo("A2");
    await sheet.enter("13");
    await diskDoes(page, "refuses");
    await sheet.chord("s");
    await expect(status(page)).toHaveAttribute("data-save-state", "failed");
    await expect(sheet.cell("A2")).toHaveText("13");
    expect(await cellsOf(page, "costs.xlsx")).not.toContain("<v>13</v>");

    // It says where the work is, and offers a copy of the same sort.
    const problem = page.getByTestId("file-conflict-dialog");
    await expect(problem).toContainText("costs-copy.xlsx");

    // The right is given again: the same save goes through.
    await diskDoes(page, "works");
    await problem.getByRole("button", { name: "Retry access" }).click();
    await expect(status(page)).toHaveAttribute(
      "data-save-state",
      /^(saved-local|synced)$/,
    );
    expect(await cellsOf(page, "costs.xlsx")).toContain("<v>13</v>");

    // What is typed while the file is written is not in it.
    await diskDoes(page, "waits");
    await sheet.goTo("A3");
    await sheet.enter("14");
    await sheet.chord("s");
    await sheet.enter("15");
    await diskGoesOn(page);
    await expect.poll(() => cellsOf(page, "costs.xlsx")).toContain("<v>14</v>");
    expect(await cellsOf(page, "costs.xlsx")).not.toContain("<v>15</v>");
    await expect(status(page)).toHaveAttribute("data-save-state", "editing");
    await expect(sheet.cell("A4")).toHaveText("15");
  });

  test("two windows keep their own workbooks @feat:editor-shell.solo-mode @level:edge", async ({
    page,
    context,
  }) => {
    const first = new Worksheet(page);
    await first.open();
    await first.enter("one", "more");
    const window = await context.newPage();
    const second = new Worksheet(window);
    await second.open();
    // A new window is a new workbook.
    await expect(second.cell("A1")).toHaveText("");
    await second.enter("two");
    await second.chord("z");
    await expect(second.cell("A1")).toHaveText("");
    await page.bringToFront();
    await expect(first.cell("A1")).toHaveText("one");
    await first.chord("z");
    await expect(first.cell("A2")).toHaveText("");
    await expect(first.cell("A1")).toHaveText("one");
    await window.close();
  });

  test("files at the edge: hidden sheets, macros, a template, a damaged one @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.enter("7");
    await page.getByTestId("sheet-add").click();
    await sheet.goTo("B2");
    await sheet.enter("=Sheet1!A1*6");
    await pickNext(page, "made.xlsx");
    await sheet.chord("s");
    await expect(chip(page)).toHaveText("made");
    const made = parts((await readFromDisk(page, "made.xlsx"))!);
    await writeToDisk(page, "hidden.xlsx", firstHidden(made));
    await writeToDisk(page, "macros.xlsm", withMacros(made));
    await writeToDisk(page, "form.xltx", asTemplate(made));
    await writeToDisk(
      page,
      "broken.xlsx",
      (await readFromDisk(page, "made.xlsx"))!.slice(0, 900),
    );
    const open = async (name: string) => {
      await pickNext(page, name);
      await sheet.chord("o");
    };

    // The sheet on show is one that shows, and the hidden one still counts.
    await open("hidden.xlsx");
    await expect(chip(page)).toHaveText("hidden");
    await expect.poll(() => sheet.names()).toEqual(["Sheet2"]);
    await expect(sheet.cell("B2")).toHaveText("42");

    // A damaged file says so and leaves the workbook that is open.
    await open("broken.xlsx");
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(chip(page)).toHaveText("hidden");
    await expect(sheet.cell("B2")).toHaveText("42");
    await page.keyboard.press("Escape");

    // Macros stay in a macro workbook, and do not run.
    await open("macros.xlsm");
    await expect(chip(page)).toHaveText("macros");
    await sheet.goTo("A1");
    await sheet.enter("8");
    await sheet.chord("s");
    await expect.poll(() => cellsOf(page, "macros.xlsm")).toContain("<v>8</v>");
    expect(
      parts((await readFromDisk(page, "macros.xlsm"))!)
        .get("xl/vbaProject.bin")!
        .toString(),
    ).toBe("not a project that runs");

    // A template makes a workbook nobody named yet.
    await open("form.xltx");
    await expect(chip(page)).not.toHaveText(/macros|form/);
    await sheet.goTo("A1");
    await expect(sheet.cell("A1")).toHaveText("7");
    await pickNext(page, "filled.xlsx");
    await sheet.chord("s");
    await expect(chip(page)).toHaveText("filled");
    expect(
      parts((await readFromDisk(page, "filled.xlsx"))!)
        .get("[Content_Types].xml")!
        .toString(),
    ).toContain("sheet.main+xml");
  });

  test("a tab that is a chart shows it, takes no cells and is kept @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    await withDisk(page);
    const sheet = new Worksheet(page);
    await sheet.open();
    await sheet.goTo("A1");
    await sheet.enter("Rent", "Paper", "Travel");
    await sheet.goTo("B1");
    await sheet.enter("120", "80", "40");
    await sheet.goTo("B2");
    await sheet.menu("Insert", /^Insert chart/);
    await page.getByTestId("sheet-chart-title").fill("Office");
    await page.keyboard.press("Enter");
    await pickNext(page, "made.xlsx");
    await sheet.chord("s");
    await expect(chip(page)).toHaveText("made");
    const made = parts((await readFromDisk(page, "made.xlsx"))!);
    await writeToDisk(page, "tab.xlsx", chartAsTab(made, "first"));
    await pickNext(page, "tab.xlsx");
    await sheet.chord("o");
    await expect(chip(page)).toHaveText("tab");
    await expect.poll(() => sheet.names()).toEqual(["Chart1", "Sheet1"]);

    const chart = page.getByRole("img", { name: /^Office: Chart1/ });
    await expect(chart).toBeFocused();
    await expect(sheet.field()).toHaveCount(0);
    await expect
      .poll(async () => {
        const png = PNG.sync.read(await chart.screenshot());
        let bars = 0;
        // Neither grey nor white: the series.
        for (let i = 0; i < png.data.length; i += 4)
          if (Math.abs(png.data[i]! - png.data[i + 2]!) > 60) bars += 1;
        return bars;
      })
      .toBeGreaterThan(5000);
    await page.keyboard.type("7");
    await page.keyboard.press("Delete");
    await expect(status(page)).toHaveText("No changes");
    await expect(page.locator('[data-format-bar="bold"]')).toHaveCount(0);
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/chart-tab.png` });

    await sheet.menu("File", "Page setup…");
    const pages = page.getByRole("region", { name: "Print" });
    await expect(pages.getByTestId("sheet-print-page")).toHaveText(
      "Page 1 of 1",
    );
    await expect(
      pages.getByRole("combobox", { name: "Orientation" }),
    ).toHaveValue("landscape");
    await expect(
      pages.getByRole("checkbox", { name: "Grid lines" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(chart).toBeFocused();

    await page.keyboard.press("Control+PageDown");
    await expect(sheet.field()).toBeFocused();
    await sheet.goTo("B1");
    await sheet.enter("200");
    await page.getByRole("tab", { name: "Chart1" }).click();
    await expect(chart).toBeFocused();
    await sheet.chord("s");
    await expect(status(page)).toHaveText(/^Saved/);
    await expect.poll(() => cellsOf(page, "tab.xlsx")).toContain("<v>200</v>");
    const kept = parts((await readFromDisk(page, "tab.xlsx"))!);
    expect(
      [...kept.keys()].filter((k) => /chartsheets\/[^/]+\.xml$/.test(k)),
    ).toHaveLength(1);
  });

  test("the keyboard and an input method are enough @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const sheet = new Worksheet(page);
    await sheet.open();
    const active = () =>
      page.evaluate(() => {
        const id = document
          .querySelector('[data-testid="sheet-cell-editor"]')!
          .getAttribute("aria-activedescendant");
        const cell = id ? document.getElementById(id) : null;
        return cell
          ? `${cell.parentElement!.getAttribute("aria-rowindex")}:${cell.getAttribute("aria-colindex")} ${cell.textContent}`
          : null;
      });
    // Past the rows first drawn: the active cell is always one a reader
    // finds, under its own number.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("PageDown");
    const far = Number((await sheet.address().inputValue()).slice(1));
    expect(far).toBeGreaterThan(60);
    await page.keyboard.type("far");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowUp");
    await expect.poll(active).toBe(`${far + 1}:2 far`);
    // With the headers frozen too.
    await sheet.goTo("B2");
    await sheet.menu("View", /^Freeze/);
    await sheet.goTo(`A${far}`);
    await expect.poll(active).toBe(`${far + 1}:2 far`);

    // An input method's word is composed, then entered once.
    await sheet.goTo("C3");
    const keys = await page.context().newCDPSession(page);
    for (const text of ["に", "にほ", "日本"])
      await keys.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    await keys.send("Input.insertText", { text: "日本" });
    await expect(sheet.field()).toHaveValue("日本");
    await page.keyboard.press("Enter");
    await expect(sheet.cell("C3")).toHaveText("日本");
    await sheet.chord("z");
    await expect(sheet.cell("C3")).toHaveText("");
    await expect(sheet.cell(`A${far}`)).toHaveCount(0);

    // Esc takes an entry back; leaving Find returns to the cell it found.
    await sheet.goTo("C3");
    await page.keyboard.type("not this");
    await page.keyboard.press("Escape");
    await expect(sheet.cell("C3")).toHaveText("");
    await sheet.chord("f");
    await page.locator("[data-sheet-find-needle]").fill("far");
    await page.keyboard.press("Enter");
    await expect(sheet.address()).toHaveValue(`A${far}`);
    await page.keyboard.press("Escape");
    await expect(sheet.field()).toBeFocused();
    await expect.poll(active).toBe(`${far + 1}:2 far`);
  });
});
