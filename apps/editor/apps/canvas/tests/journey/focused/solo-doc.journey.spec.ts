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

// A letter in an application of its own (editor ADR 1267, doc ADR 633), over
// the whole path: one types at once, over two pages, steps back and forward,
// sets a style, saves a Word file and finds text and style in it again. A save
// that fails costs nothing, and the file types each keep their word.

import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

import {
  pickNext,
  readFromDisk,
  saveDialogs,
  withDisk,
  writeToDisk,
} from "../driver/disk";
import { WordDocument } from "../driver/word-document";

type Page = import("@playwright/test").Page;

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../../../../modules/doc/packages/doc-bundle/test/fixtures/${name}`,
        import.meta.url,
      ),
    ),
  );

/** The answer that lets the open document go. */
const WITHOUT = /^(Don\u2019t save|Open without saving)/;

async function started(page: Page): Promise<WordDocument> {
  await withDisk(page);
  const letter = new WordDocument(page);
  await letter.open();
  return letter;
}

async function openFile(letter: WordDocument, name: string): Promise<void> {
  await pickNext(letter.page, name);
  await letter.chord("o");
}

test.describe("journey · a Word document of its own", () => {
  for (const delay of [0, 30])
    test(`what is pressed first takes effect first, at ${delay} ms a key @feat:stories-text.text.insert @feat:editor-shell.solo-mode @level:edge`, async ({
      page,
    }) => {
      const letter = await started(page);
      const { keyboard } = page;
      const word = (text: string) => keyboard.type(text, { delay });
      await word("plain ");
      for (const key of ["b", "i", "u"]) {
        await letter.chord(key);
        await word("ON ");
        await letter.chord(key);
        await word("off ");
      }
      // Three times is once; Enter takes it to the next line.
      for (let i = 0; i < 3; i++) await letter.chord("b");
      await word("LAST");
      await keyboard.press("Enter");
      await word("NEXT");
      await letter.reads("plain ON off ON off ON off LAST", "NEXT");
      const runs = (await letter.paragraphs()).map((p) =>
        p.runs.map((r) => [r.text, r.fontStyle ?? "Regular"]),
      );
      expect(runs[0]!.slice(0, 4)).toEqual([
        ["plain ", "Regular"],
        ["ON ", "Bold"],
        ["off ", "Regular"],
        ["ON ", "Italic"],
      ]);
      expect(runs[0]!.at(-1)).toEqual(["LAST", "Bold"]);
      expect(runs[1]).toEqual([["NEXT", "Bold"]]);
    });

  test("a letter is typed over two pages, styled, saved as .docx and found again @feat:editor-shell.solo-mode @feat:plugin-doc.edit-context @level:gesture", async ({
    page,
  }) => {
    const letter = await started(page);

    // 1. A blank page says nothing but that it is not saved.
    await expect(letter.saved()).toHaveText("Not saved yet");
    await expect(letter.notices()).toHaveCount(0);
    await expect(letter.status("page")).toHaveText("Page 1 of 1");
    await expect(page.locator("[data-word-font]")).toHaveValue("Calibri");

    // 2. No click before the first key. A style is the paragraph's, and the
    // next key is text again.
    await letter.type("Hello");
    await letter.reads("Hello");
    await expect(letter.status("words")).toHaveText("1 word");
    await letter.style().selectOption({ label: "heading 1" });
    await expect
      .poll(async () => (await letter.paragraphs())[0]!.style)
      .toBe("Heading1");
    await letter.caretAt(5);
    await letter.type(" you");
    await letter.reads("Hello you");

    // 3. After a heading comes normal text; bold is for what is typed next.
    await page.keyboard.press("Enter");
    await letter.type("Plain ");
    await letter.button("bold").click();
    await expect(letter.button("bold")).toHaveAttribute("aria-pressed", "true");
    await letter.type("bold");
    await expect
      .poll(async () => {
        const second = (await letter.paragraphs())[1];
        return [second?.style, second?.runs.map((r) => r.text)];
      })
      .toEqual(["Normal", ["Plain ", "bold"]]);
    await letter.button("bold").click();

    // 4. Page two: the view follows, and the status bar says so.
    await letter.chord("Enter");
    await letter.type("Second page");
    await expect(letter.status("page")).toHaveText("Page 2 of 2");
    await expect(letter.status("words")).toHaveText("6 words");
    const all = (await letter.texts()).join("\n");
    const end = (await letter.caret())!;

    // 5. Back and forward again, the caret with the text.
    await letter.chord("z");
    await expect.poll(async () => (await letter.texts()).at(-1)).toBe("");
    await letter.chord("Shift+z");
    await expect.poll(async () => (await letter.texts()).join("\n")).toBe(all);
    await expect.poll(() => letter.caret()).toEqual(end);

    // 6. A Word file, and in it the same.
    await expect(letter.saved()).toHaveText("Unsaved changes");
    await pickNext(page, "Letter.docx");
    await letter.chord("s");
    await expect(letter.saved()).toHaveText("Saved");
    expect((await saveDialogs(page))[0]).toMatch(/\.docx$/);
    const file = (await readFromDisk(page, "Letter.docx"))!;
    expect([...file.subarray(0, 2)]).toEqual([0x50, 0x4b]);
    await openFile(letter, "Letter.docx");
    await expect(letter.name()).toHaveText("Letter");
    await expect(letter.saved()).toHaveText("No changes");
    await letter.caretAt(0);
    const again = await letter.paragraphs();
    expect(again.map((p) => p.text).join("\n")).toBe(all);
    expect(again.map((p) => p.style).slice(0, 2)).toEqual([
      "Heading1",
      "Normal",
    ]);
    expect(again[1]!.runs.find((r) => r.text === "bold")?.fontStyle).toBe(
      "Bold",
    );
    await expect(letter.status("page")).toHaveText("Page 1 of 2");
  });

  test("Enter keeps the line's settings and the list; in an empty item it ends the list @feat:stories-text.text.insert @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const letter = await started(page);
    const pressed = (id: string, on: boolean) =>
      expect(letter.button(id)).toHaveAttribute("aria-pressed", String(on));
    await letter.chord("e");
    await letter.type("Centred");
    await page.keyboard.press("Enter");
    await letter.type("too");
    await pressed("alignCenter", true);
    await page.keyboard.press("Enter");
    await letter.chord("l");
    await letter.button("bullets").click();
    await pressed("bullets", true);
    await letter.type("one");
    await page.keyboard.press("Enter");
    await letter.type("two");
    await pressed("bullets", true);
    // Twice, at once: the list is over, and no empty item stays.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await pressed("bullets", false);
    await letter.type("after");
    await letter.reads("Centred", "too", "one", "two", "after");
    await pressed("alignCenter", false);
    // One step back is the list again, the next the line before it.
    await letter.chord("z");
    await letter.reads("Centred", "too", "one", "two", "");
    await letter.chord("z");
    await pressed("bullets", true);
  });

  test("the pointer and the keys stay in the text: beside it, in the header, with Escape @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const letter = await started(page);
    await letter.type("One line");
    await letter.reads("One line");

    // In the margin and below the text it is the line's.
    await letter.click(20, 80);
    await letter.caretAt(0);
    await letter.click(300, 250);
    await letter.caretAt(8);
    await page.keyboard.press("Escape");
    await letter.caretAt(8);
    expect(await letter.objects()).toBe(0);
    await letter.type(" more");
    await letter.reads("One line more");
    // What is typed right after a click goes where it was clicked.
    await letter.click(20, 80);
    await letter.type("My ");
    await letter.reads("My One line more");

    // A drag selects, in the margin too, and draws nothing.
    const from = await letter.at(20, 80);
    const to = await letter.at(400, 80);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, from.y);
    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
    await page.keyboard.press("End");
    await letter.caretAt(16);
    await page.keyboard.press("Shift+Home");
    await letter.caretAt(0, 16);
    expect(await letter.objects()).toBe(0);
    await page.keyboard.press("End");

    // A double-click above the text writes in the header; Escape comes back.
    await letter.doubleClick(200, 45);
    await expect
      .poll(async () => (await letter.caret())?.[0])
      .not.toBe("docx_s0");
    const header = (await letter.caret())![0];
    await letter.type("Letterhead");
    await expect
      .poll(async () => (await letter.paragraphs(header))[0]?.text)
      .toBe("Letterhead");
    await page.keyboard.press("Escape");
    await letter.caretAt(16);
    await letter.reads("My One line more");

    // And it is in the file.
    await pickNext(page, "Head.docx");
    await letter.chord("s");
    await expect(letter.saved()).toHaveText("Saved");
    await openFile(letter, "Head.docx");
    await expect(letter.saved()).toHaveText("No changes");
    await expect
      .poll(async () => (await letter.paragraphs(header))[0]?.text)
      .toBe("Letterhead");
  });

  test("a save that fails says so and the draft stays, unsaved @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const letter = await started(page);
    await letter.type("Hello");
    await letter.reads("Hello");
    await letter.writer("fails");
    await pickNext(page, "Lost.docx");
    await letter.chord("s");
    const said = letter.notices().filter({ hasText: /could not be saved/i });
    await expect(said.last()).toBeVisible();
    await expect(letter.saved()).not.toHaveText("Saved");
    await letter.reads("Hello");
    expect((await readFromDisk(page, "Lost.docx"))?.length ?? 0).toBe(0);

    // One types on, steps back, and the next save has it all.
    await letter.type(" again");
    await letter.reads("Hello again");
    await letter.writer("works");
    await pickNext(page, "Kept.docx");
    await letter.chord("s");
    await expect(letter.saved()).toHaveText("Saved");
    await openFile(letter, "Kept.docx");
    await expect(letter.name()).toHaveText("Kept");
    await letter.reads("Hello again");
  });

  test("a template gives an untitled document; a document with macros keeps them @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const letter = await started(page);
    for (const name of ["template-letter.dotx", "macro-letter.docm"])
      await writeToDisk(page, name, fixture(name));

    await openFile(letter, "template-letter.dotx");
    await expect
      .poll(async () => (await letter.texts())[0])
      .toBe("Quarterly letter");
    await expect(letter.name()).toHaveText("Untitled");
    await expect(letter.saved()).toHaveText("Not saved yet");
    await letter.type("Our ");
    await expect
      .poll(async () => (await letter.texts())[0])
      .toBe("Our Quarterly letter");
    // The template stays what it is: the document asks for a name.
    await pickNext(page, "Ours.docx");
    await letter.chord("s");
    await expect(letter.saved()).toHaveText("Saved");
    expect((await saveDialogs(page)).at(-1)).toMatch(/\.docx$/);
    expect(await readFromDisk(page, "template-letter.dotx")).toEqual(
      fixture("template-letter.dotx"),
    );

    await openFile(letter, "macro-letter.docm");
    await expect(letter.name()).toHaveText("macro-letter");
    await letter.type("New ");
    await expect(letter.saved()).toHaveText("Unsaved changes");
  });
});
