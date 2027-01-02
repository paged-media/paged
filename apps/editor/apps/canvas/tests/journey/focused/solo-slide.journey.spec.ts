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

// What a person meets in the window of every application of its own: the
// document's name and whether it is saved, Undo, the menus, search, and the
// A presentation in an application of its own (editor ADR 1265, slide ADRs
// 730 and 731), over the whole path: one types at once, adds a slide with a
// transition, a comment and notes, presents it, saves a PowerPoint file and
// finds all of it again. A template makes an untitled presentation, and a
// file that is none leaves the open one alone.

import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import {
  pickNext,
  readFromDisk,
  saveDialogs,
  withDisk,
  writeToDisk,
} from "../driver/disk";
import { Presentation } from "../driver/presentation";

type Page = import("@playwright/test").Page;

const MAC = process.platform === "darwin";

async function started(page: Page): Promise<Presentation> {
  await withDisk(page);
  const deck = new Presentation(page);
  await deck.open();
  return deck;
}

test.describe("journey · a presentation of its own", () => {
  for (const delay of [0, 30])
    test(`what is pressed first takes effect first in a title, at ${delay} ms a key @feat:stories-text.text.insert @feat:editor-shell.solo-mode @level:edge`, async ({
      page,
    }) => {
      const deck = await started(page);
      const [title] = (await deck.caret())!;
      await deck.type("plain ", delay);
      for (const key of ["b", "i"]) {
        await deck.chord(key);
        await deck.type("ON ", delay);
        await deck.chord(key);
        await deck.type("off ", delay);
      }
      // The bar's button among the keys, as the chord.
      await deck.format("bold").click();
      await deck.type("LAST", delay);
      await expect
        .poll(async () =>
          (await deck.runs(title)).map(([text]) => text).join(""),
        )
        .toBe("plain ON off ON off LAST");
      const runs = await deck.runs(title);
      const plain = runs[0]![1];
      expect(runs).toEqual([
        ["plain ", plain],
        ["ON ", expect.stringMatching(/Bold/)],
        ["off ", plain],
        ["ON ", expect.stringMatching(/Italic/)],
        ["off ", plain],
        ["LAST", expect.stringMatching(/Bold/)],
      ]);
      await expect(deck.format("bold")).toHaveAttribute("aria-pressed", "true");
    });

  test("a deck is written, presented, saved as .pptx and found again @feat:editor-shell.solo-mode @feat:plugin-slide.pptx-export @level:gesture", async ({
    page,
  }) => {
    const deck = await started(page);

    // 1. A title slide that says what goes where, and nothing else.
    await expect(deck.saved()).toHaveText("Not saved yet");
    await expect(deck.notices()).toHaveCount(0);
    const onFirst = await deck.prompts(1);
    await expect(onFirst).toHaveText([
      "Click to add title",
      "Click to add subtitle",
    ]);
    await expect(deck.thumbs()).toHaveCount(1);
    const empty = await deck.thumb(1);

    // 2. No click before the first key: the prompt goes, the thumbnail follows.
    await deck.type("Annual report");
    await expect(onFirst).toHaveText(["Click to add subtitle"]);
    await expect
      .poll(async () => (await deck.texts(1)).title)
      .toBe("Annual report");
    await expect.poll(() => deck.thumb(1)).not.toBe(empty);

    // 3. A new slide asks for its own; a press on the words is a caret there.
    await page.keyboard.press("Control+m");
    await expect(deck.status("position")).toHaveText("Slide 2 of 2");
    await expect.poll(() => deck.caret()).toBeNull();
    const onSecond = await deck.prompts(2);
    await expect(onSecond).toHaveText([
      "Click to add title",
      "Click to add text",
    ]);
    await onSecond.first().locator("[data-slide-prompt-press]").click();
    await deck.type("Three reasons");
    await expect(onSecond).toHaveText(["Click to add text"]);
    await onSecond.locator("[data-slide-prompt-press]").click();
    await deck.type("Growth");
    await page.keyboard.press("Enter");
    await deck.type("Margin");
    await expect
      .poll(() => deck.texts(2))
      .toEqual({ title: "Three reasons", body: "Growth\nMargin" });
    await expect(onSecond).toHaveCount(0);

    // 4. A transition from the bar, notes beside the slide, a comment.
    await deck.nothingSelected();
    await page
      .locator(
        "[data-deck-bar=transition] select, select[data-deck-bar=transition]",
      )
      .first()
      .selectOption("fade");
    await expect.poll(() => deck.slide(2, "transitionKind")).toBe("fade");
    await deck.notes().fill("Pause after the second reason.");
    await deck.notes().blur();
    await expect
      .poll(() => deck.slide(2, "notes"))
      .toBe("Pause after the second reason.");
    await page.getByRole("tab", { name: "Comments" }).click();
    const comments = page.locator('[data-comments-panel="ready"]');
    await comments.locator("[data-comments-author]").fill("Ana Lima");
    await comments.locator("[data-new-comment-input]").fill("Which year?");
    await comments.locator("[data-new-comment-add]").click();
    await expect(comments.locator("[data-comment-text]")).toHaveText(
      "Which year?",
    );

    // 5. Present starts at the slide one is on, and Escape comes back to it.
    await page.getByRole("button", { name: "Present", exact: true }).click();
    await expect(deck.show()).toHaveAttribute("data-slide-number", "2", {
      timeout: 20_000,
    });
    await expect(deck.show()).toHaveAttribute("data-frame", "drawn");
    await page.keyboard.press("PageUp");
    await expect(deck.show()).toHaveAttribute("data-slide-number", "1");
    await page.keyboard.press("PageDown");
    await expect(deck.show()).toHaveAttribute("data-slide-number", "2");
    await page.keyboard.press("Escape");
    await expect(deck.show()).toHaveCount(0);
    await expect(deck.status("position")).toHaveText("Slide 2 of 2");

    // 6. Save asks for a name once and writes PowerPoint's file.
    await pickNext(page, "report.pptx");
    await deck.chord("s");
    await expect(deck.saved()).toHaveText("Saved", { timeout: 20_000 });
    expect((await saveDialogs(page))[0]).toMatch(/\.pptx$/);
    expect((await readFromDisk(page, "report.pptx"))!.slice(0, 2)).toEqual(
      new TextEncoder().encode("PK"),
    );

    // 7. The same after it is opened again, in an editor that never saw it.
    await page.reload();
    await expect(deck.status("position")).toHaveText("Slide 1 of 1", {
      timeout: 60_000,
    });
    await pickNext(page, "report.pptx");
    await deck.chord("o");
    await expect(deck.status("position")).toHaveText("Slide 1 of 2", {
      timeout: 20_000,
    });
    await expect(deck.name()).toHaveText("report");
    await expect.poll(() => deck.caret()).toBeNull();
    expect((await deck.texts(1)).title).toBe("Annual report");
    await expect(await deck.prompts(1)).toHaveText(["Click to add subtitle"]);
    expect(await deck.texts(2)).toEqual({
      title: "Three reasons",
      body: "Growth\nMargin",
    });
    expect(await deck.slide(1, "transitionKind")).not.toBe("fade");
    expect(await deck.slide(2, "transitionKind")).toBe("fade");
    await page.keyboard.press("PageDown");
    await expect(deck.status("position")).toHaveText("Slide 2 of 2");
    await expect(deck.notes()).toHaveValue("Pause after the second reason.");
    await page.getByRole("tab", { name: "Comments" }).click();
    await expect(comments.locator("[data-comment-text]")).toHaveText(
      "Which year?",
    );
    await expect(deck.notices()).toHaveCount(0);
  });

  test("a template makes an untitled presentation; a file that is none leaves the open one @feat:editor-shell.solo-mode @level:edge", async ({
    page,
  }) => {
    const deck = await started(page);
    await deck.type("House style");
    await expect
      .poll(async () => (await deck.texts(1)).title)
      .toBe("House style");
    const exported = page.waitForEvent("download");
    await deck.menu("File", /template…$/);
    const template = await exported;
    expect(template.suggestedFilename()).toMatch(/\.potx$/);
    await writeToDisk(
      page,
      "house.potx",
      new Uint8Array(await readFile(await template.path())),
    );
    await pickNext(page, "mine.pptx");
    await deck.chord("s");
    await expect(deck.saved()).toHaveText("Saved", { timeout: 20_000 });
    await expect(deck.name()).toHaveText("mine");

    // No presentation: said so, and the open one stays as it is.
    await writeToDisk(
      page,
      "broken.pptx",
      new TextEncoder().encode("this is no presentation"),
    );
    await pickNext(page, "broken.pptx");
    await deck.chord("o");
    await expect(
      deck.notices().filter({ hasText: /broken\.pptx could not be opened/ }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(deck.name()).toHaveText("mine");
    expect((await deck.texts(1)).title).toBe("House style");

    // The template: its slides, under no name and not saved.
    await pickNext(page, "house.potx");
    await deck.chord("o");
    await expect(deck.name()).not.toHaveText("mine", { timeout: 20_000 });
    await expect(deck.name()).not.toHaveText("house");
    await expect(deck.saved()).toHaveText("Not saved yet");
    expect((await deck.texts(1)).title).toBe("House style");
    const before = (await readFromDisk(page, "house.potx"))!;
    const asked = (await saveDialogs(page)).length;
    await pickNext(page, "new.pptx");
    await deck.chord("s");
    await expect(deck.saved()).toHaveText("Saved", { timeout: 20_000 });
    expect(await saveDialogs(page)).toHaveLength(asked + 1);
    expect(await readFromDisk(page, "house.potx")).toEqual(before);
  });

  test("the caret goes by words with the system's keys, and the text keeps its look @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const deck = await started(page);
    const [title] = (await deck.caret())!;
    await deck.type("one two three");
    await expect.poll(() => deck.caret()).toEqual([title, 13, 13]);
    const words = async () =>
      (await deck.runs(title)).map(([text]) => text).join("");
    await expect.poll(words).toBe("one two three");
    const runs = await deck.runs(title);
    const word = MAC ? "Alt" : "Control";
    await page.keyboard.press(`${word}+ArrowLeft`);
    await expect.poll(() => deck.caret()).toEqual([title, 8, 8]);
    await page.keyboard.press(`${word}+ArrowLeft`);
    await expect.poll(() => deck.caret()).toEqual([title, 4, 4]);
    await page.keyboard.press(`${word}+ArrowRight`);
    await expect.poll(() => deck.caret()).toEqual([title, 8, 8]);
    await page.keyboard.press("Shift+End");
    await expect.poll(() => deck.caret()).toEqual([title, 8, 13]);
    expect(await deck.runs(title)).toEqual(runs);

    // Bullets and a size on the bar, each one step back.
    await expect(deck.format("bullets")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await deck.format("bullets").click();
    await expect(deck.format("bullets")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await deck.undo("Undo").click();
    await expect(deck.format("bullets")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});
