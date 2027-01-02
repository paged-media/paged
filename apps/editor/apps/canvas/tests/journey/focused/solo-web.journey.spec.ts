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

// An HTML document in the application of its own (editor ADR 1270, web ADR
// 422), from outside: what is typed is on the pages, the pages come and go
// with it, a file keeps both, and what leaves the document takes nothing of
// it along.

import { expect, test } from "@playwright/test";

import {
  pickNext,
  readFromDisk,
  saveDialogs,
  withDisk,
  writeToDisk,
} from "../driver/disk";
import { HtmlDocument, inside, withEllipse } from "../driver/html-document";

type Page = import("@playwright/test").Page;

const LINES = "<p>One line of text on a page.</p>\n";
/** More than one page of A4, less than three. */
const LONG = LINES.repeat(45);
const A5_FILE = `<!doctype html>
<html><head><title>Flyer</title>
<style>@page { size: A5; margin: 10mm } .band { background: #ff0000; height: 120px }</style>
</head><body><div class="band"></div>${LINES.repeat(30)}</body></html>`;

const utf8 = (text: string) => new TextEncoder().encode(text);

test.use({ viewport: { width: 1440, height: 900 } });

async function started(page: Page): Promise<HtmlDocument> {
  await withDisk(page);
  const doc = new HtmlDocument(page);
  await doc.open();
  return doc;
}

test.describe("journey · an HTML document of its own", () => {
  test("typing needs no click; pages come and go with the text, one undo each @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const doc = await started(page);

    // The caret is in the HTML, beside an empty page. Nothing was clicked.
    await expect(doc.html()).toBeFocused();
    await expect(doc.status()).toHaveText("1 page, 210 × 297 mm");
    await expect(doc.saved()).toHaveText("Not saved yet");
    await page.keyboard.type(
      '<div style="background:#00ff00;height:200px"></div>',
    );
    await doc.shows(100, 100, [0, 255, 0]);
    await expect(doc.saved()).toHaveText("Unsaved changes");

    // More text makes the second page, less takes it away.
    await doc.settled();
    await doc.add(LONG);
    await expect(doc.status()).toHaveText("2 pages, 210 × 297 mm");
    await expect.poll(() => doc.pages()).toBe(2);
    await doc.settled();
    const long = await doc.html().inputValue();
    await doc.html().fill("<p>Short again</p>");
    await expect(doc.status()).toHaveText("1 page, 210 × 297 mm");
    await expect.poll(() => doc.pages()).toBe(1);

    // One step back for each, source and pages together.
    await doc.chord("z");
    await expect(doc.html()).toHaveValue(long);
    await expect.poll(() => doc.pages()).toBe(2);
    await doc.chord("z");
    await expect(doc.html()).not.toHaveValue(/One line/);
    await expect.poll(() => doc.pages()).toBe(1);
    await doc.shows(100, 100, [0, 255, 0]);
    await doc.menu("Edit", /^Redo/);
    await expect(doc.html()).toHaveValue(long);
    await expect.poll(() => doc.pages()).toBe(2);

    // The paper is the CSS's, and a step like any other.
    await doc.tab("CSS").click();
    const css = await doc.css().inputValue();
    await doc.css().fill(css.replace("size: A4", "size: A5"));
    await expect(doc.status()).toHaveText(/^[3-9] pages, 148 × 210 mm$/);
    await doc.css().press("ControlOrMeta+z");
    await expect(doc.status()).toHaveText("2 pages, 210 × 297 mm");
    await expect(doc.css()).toHaveValue(css);

    // Nothing of a page layout program is offered.
    for (const word of ["Thread", "Type tool", "Rectangle tool", "Place"])
      expect(await doc.search(word)).not.toMatch(new RegExp(word, "i"));
  });

  test("an HTML file opens on its paper, and saved and opened again it is the same @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const doc = await started(page);
    await writeToDisk(page, "flyer.html", utf8(A5_FILE));
    await pickNext(page, "flyer.html");
    await doc.chord("o");
    await expect(doc.name()).toHaveText("flyer");
    await expect(doc.status()).toHaveText(/^[2-9] pages, 148 × 210 mm$/);
    await doc.shows(100, 60, [255, 0, 0]);
    const status = (await doc.status().textContent())!;

    // What was typed last is saved, without leaving the field.
    await doc.html().click();
    await page.keyboard.press("ControlOrMeta+ArrowDown");
    await page.keyboard.type("<p>The end</p>");
    await pickNext(page, "flyer.paged");
    await doc.chord("Shift+s");
    await expect(doc.saved()).toHaveText("Saved");
    expect((await saveDialogs(page)).at(-1)).toBe("flyer.paged");
    const source = await doc.source();
    expect(source.html).toContain("The end");

    await doc.make();
    await expect(doc.html()).toHaveValue("");
    await expect.poll(() => doc.pages()).toBe(1);
    await pickNext(page, "flyer.paged");
    await doc.chord("o");
    await expect(doc.name()).toHaveText("flyer");
    await expect(doc.status()).toHaveText(status);
    expect(await doc.source()).toEqual(source);
    await doc.shows(100, 60, [255, 0, 0]);
    await expect(doc.saved()).toHaveText("No changes");

    // A publication with more on its pages is no web document: it is refused
    // and the open one stays.
    const other = await withEllipse((await readFromDisk(page, "flyer.paged"))!);
    await writeToDisk(page, "other.paged", other);
    await pickNext(page, "other.paged");
    await doc.chord("o");
    await expect(
      page
        .locator("[data-feedback-headline]")
        .filter({ hasText: /other\.paged could not be opened/ })
        .last(),
    ).toBeVisible();
    expect(await doc.source()).toEqual(source);
  });

  test("the preview, the files and the flattened copy are four things, and the source stays @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const doc = await started(page);
    await page.keyboard.type("<h1>Poster</h1><p>Words</p>");
    await doc.settled();
    const source = await doc.source();

    // The preview is the browser's: one page without pages, and no script.
    await doc.menu("View", "Show the browser preview");
    const preview = page.locator("[data-web-document-preview]");
    await expect(preview).toHaveAttribute("sandbox", "");
    await expect(preview.contentFrame().locator("h1")).toHaveText("Poster");
    await doc.menu("View", "Draw the pages again");
    await expect(preview).toBeVisible();

    // The HTML leaves as a file that opens by itself.
    const web = await doc.handedOver("Export the HTML page…");
    expect(web.name).toMatch(/\.html$/);
    const html = new TextDecoder().decode(web.bytes);
    expect(html).toContain("<h1>Poster</h1><p>Words</p>");
    expect(html).toContain("size: A4");

    // The flattened copy holds objects and no source; the document keeps it.
    const flat = await doc.handedOver("Save a flattened copy…");
    expect(flat.name).toMatch(/\.paged$/);
    expect(await inside(flat.bytes)).toEqual({ stories: 2, sources: 0 });
    expect(await doc.source()).toEqual(source);
    await expect(doc.saved()).toHaveText("Unsaved changes");
    await expect(doc.undo("Redo")).toBeDisabled();

    // The PDF is the editor's own export.
    await doc.menu("File", /^Export PDF/);
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("New asks for the paper; Close leaves the start screen @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const doc = await started(page);
    await doc.menu("File", /^New web document/);
    const form = page.getByTestId("kind-new-dialog");
    await form.getByLabel("Width").fill("100");
    await form.getByLabel("Height").fill("50");
    await form.getByLabel("Margin").fill("30");
    await expect(form.getByRole("button", { name: "Create" })).toBeDisabled();
    await form.getByLabel("Margin").fill("5");
    await form.getByRole("button", { name: "Create" }).click();
    await expect(doc.status()).toHaveText("1 page, 100 × 50 mm");
    await expect(doc.html()).toBeFocused();
    await page.keyboard.type("<p>Small</p>");
    await expect(doc.saved()).toHaveText("Unsaved changes");

    await doc.menu("File", "Close");
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /^Don\u2019t save/ })
      .click();
    await expect(page.locator("[data-application-start]")).toBeVisible();
  });
});
