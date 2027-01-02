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

// A template and its data in the application of its own (editor ADR 1271, data
// ADR 574), from outside: two choices, the bindings, a look at single
// records, and pages that are a result of their own. The template is the
// document: it is what Save writes, and nothing but the person changes it.

import { expect, test } from "@playwright/test";

import { DataTemplate, readProject } from "../driver/data-template";
import { pickNext, readFromDisk, saveDialogs, withDisk } from "../driver/disk";

type Page = import("@playwright/test").Page;

const LIST =
  "SKU,title,Category,unit price\nA1,Apple,Fruit,2.10\nA2,Pear,Fruit,3.20\nA3,Leek,Vegetables,1.10\n";
const AUTUMN =
  "SKU,title,Category,unit price\nB1,Quince,Fruit,4.00\nB2,Pumpkin,Vegetables,5.50\n";

test.use({ viewport: { width: 1440, height: 900 } });

async function started(page: Page): Promise<DataTemplate> {
  await withDisk(page);
  const app = new DataTemplate(page);
  await app.open();
  return app;
}

test.describe("journey · a template and its data", () => {
  test("a template, then its data, lead to pages of their own; the template stays @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const app = await started(page);

    // Two choices, one after the other, and nothing else to do.
    await expect(app.start()).toHaveAttribute("data-data-start", "template");
    await expect(page.locator("[data-data-start-step='2']")).toHaveAttribute(
      "data-state",
      "later",
    );
    await expect(app.button("Choose a file…")).toHaveCount(0);
    await app.button(/^Product sheets/).click();
    await expect(app.start()).toHaveAttribute("data-data-start", "data");
    await expect(app.start()).toContainText(
      "It has 4 fields: category, name, sku, price",
    );
    await app.giveData("Choose a file…", "list.csv", LIST);

    // The fields that have a column of their name are filled; the person
    // says which column fills the others.
    await expect(app.panel()).toHaveAttribute(
      "data-data-steps-panel",
      "bindings",
    );
    await expect(app.start()).toHaveCount(0);
    await expect(
      page.locator("[data-data-field='category'] [data-data-filled='name']"),
    ).toBeVisible();
    await expect(app.panel()).toContainText(
      "2 fields have no column and stay empty",
    );
    await app.column("name").selectOption("title");
    await expect(app.panel()).toContainText(
      "1 field has no column and stays empty",
    );
    await app.column("price").selectOption("unit price");
    await expect(app.panel()).not.toContainText("stays empty");
    const template = await app.texts();
    expect(template).toContain("<<name>>");

    // One record after the other, each on the page it makes.
    await app.step("Preview");
    await expect(app.view()).toContainText("Record 1 of 3");
    const apple = await app.picture();
    await app.button("Next").click();
    await expect(app.view()).toContainText("Record 2 of 3");
    await expect(page.locator("[data-data-values='2']")).toContainText("Pear");
    await expect.poll(() => app.picture()).not.toBe(apple);

    // The pages are made beside the template.
    await app.step("Generate");
    await expect(app.view()).toContainText("No pages yet");
    await app.button("Generate 3 records").click();
    await expect(app.panel()).toContainText("3 pages from 3 records");
    await expect(app.drawn()).toHaveCount(3);
    expect(await app.texts()).toBe(template);
    expect(await app.pages()).toBe(1);

    // They leave as files of their own, without the data.
    const project = await app.handedOver("Save the pages as a project…");
    expect(project.name).toBe("Untitled pages.paged");
    const made = await readProject(project.bytes);
    expect(made.pages).toBe(3);
    expect(made.data).toEqual([]);
    for (const word of ["Apple", "Pear", "Leek", "3.20"])
      expect(made.words).toContain(word);
    expect(made.words).not.toContain("&lt;&lt;");
    const pdf = await app.handedOver("Export the pages as PDF…");
    expect(pdf.name).toBe("Untitled pages.pdf");
    expect(new TextDecoder().decode(pdf.bytes.slice(0, 5))).toBe("%PDF-");
    expect(await app.texts()).toBe(template);
    await expect(app.saved()).toHaveText("Unsaved changes");
  });

  test("other data changes no page of the template, and only Generate makes new pages @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const app = await started(page);
    await app.button(/^Product sheets/).click();
    await app.giveData("Choose a file…", "list.csv", LIST);
    await app.column("name").selectOption("title");
    await app.column("price").selectOption("unit price");
    await expect(app.panel()).not.toContainText("empty");
    const template = await app.texts();

    // Save writes the template, its bindings and its data.
    await pickNext(page, "sheet.paged");
    await app.chord("s");
    await expect(app.saved()).toHaveText("Saved");
    expect(await saveDialogs(page)).toHaveLength(1);
    const first = await readProject((await readFromDisk(page, "sheet.paged"))!);
    expect(first.pages).toBe(1);
    expect(first.words).toContain("&lt;&lt;name&gt;&gt;");

    // Opened again it is the same, and there is nothing to save.
    await app.menu("File", "Close");
    await expect(app.start()).toHaveAttribute("data-data-start", "template");
    await app.openFile("sheet.paged");
    await expect(app.name()).toHaveText("sheet");
    await expect(app.column("name")).toHaveValue("title");
    await expect(app.column("price")).toHaveValue("unit price");
    await expect(app.saved()).toHaveText("No changes");
    expect(await app.texts()).toBe(template);

    await app.step("Generate");
    await app.button("Generate 3 records").click();
    await expect(app.drawn()).toHaveCount(3);

    // Other data: the template and the pages made stay as they are.
    await app.step("Data");
    await app.giveData("Replace the data…", "autumn.csv", AUTUMN);
    await expect(app.panel()).toContainText("autumn.csv: 2 records");
    expect(await app.texts()).toBe(template);
    await app.step("Generate");
    await expect(app.view()).toContainText(
      "These pages are the ones from before",
    );
    await expect(app.drawn()).toHaveCount(3);
    await app.button("Generate 2 records again").click();
    await expect(app.drawn()).toHaveCount(2);
    await expect(app.view()).not.toContainText("from before");
    expect(await app.texts()).toBe(template);

    // The other data is one step, which Undo takes back.
    await app.step("Data");
    await app.undo("Undo").click();
    await expect(app.panel()).toContainText("list.csv: 3 records");
    await expect(app.saved()).toHaveText("No changes");
    await app.undo("Redo").click();
    await expect(app.panel()).toContainText("autumn.csv: 2 records");

    // What was saved holds the template alone.
    await app.chord("s");
    await expect(app.saved()).toHaveText("Saved");
    const last = await readProject((await readFromDisk(page, "sheet.paged"))!);
    expect([last.pages, last.words]).toEqual([first.pages, first.words]);
  });

  test("a blank template takes its fields from the data @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const app = await started(page);
    await app.button(/^Blank page/).click();
    await expect(app.start()).toContainText("It has no fields yet");
    await app.button("Use sample products").click();
    await expect(app.panel()).toContainText("The template has no fields");

    // Nothing to fill yet: that is said, and nothing is made.
    await app.step("Generate");
    await app.button("Generate 8 records").click();
    await expect(app.panel()).toContainText("The template has no fields");
    await app.step("Bindings");

    await app.menu("Insert", "Text frame");
    await page.locator("[data-data-insert='name']").click();
    await expect.poll(() => app.texts()).toContain("<<name>>");
    await expect(page.locator("[data-data-field='name']")).toBeVisible();
    await app.step("Generate");
    await app.button("One").click();
    await app.button("Generate 8 records").click();
    await expect(app.panel()).toContainText("8 pages from 8 records");

    // Nothing that writes records into the template is offered.
    expect(await app.search("Generate")).toContain("Generate the pages");
    for (const word of ["Merge records", "Repeat the selected", "Place bind"])
      expect(await app.search(word)).not.toMatch(new RegExp(word, "i"));
  });
});
