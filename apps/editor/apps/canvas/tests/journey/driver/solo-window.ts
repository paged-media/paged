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
// files that leave it.

import type { Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const KEY = process.platform === "darwin" ? "Meta" : "Control";

interface Canvas {
  __canvas: {
    client: { collection(name: string): Promise<unknown[]> };
  };
}

export class SoloWindow {
  constructor(readonly page: Page) {}

  readonly name = () => this.page.locator("[data-document-chip]");
  readonly saved = () => this.page.locator("[data-save-status]");
  readonly undo = (name: "Undo" | "Redo"): Locator =>
    this.page.getByRole("button", { name: new RegExp(`^${name}`) }).first();

  chord(key: string): Promise<void> {
    return this.page.keyboard.press(`${KEY}+${key}`);
  }

  /** The person pauses: what comes next is an edit of its own. */
  settled(): Promise<void> {
    return this.page.waitForTimeout(1500);
  }

  /** How many pages the document has. */
  pages(): Promise<number> {
    return this.page.evaluate(
      async () =>
        (
          await (globalThis as unknown as Canvas).__canvas.client.collection(
            "pages",
          )
        ).length,
    );
  }

  /** What a row of the File menu hands over as a download. */
  async handedOver(row: string): Promise<{ name: string; bytes: Uint8Array }> {
    const given = this.page.waitForEvent("download");
    await this.menu("File", row);
    const file = await given;
    return {
      name: file.suggestedFilename(),
      bytes: new Uint8Array(await readFile(await file.path())),
    };
  }

  /** What search lists for `words`. */
  async search(words: string): Promise<string> {
    await this.chord("k");
    const field = this.page.getByRole("combobox").last();
    await field.fill(words);
    await this.page.waitForTimeout(300);
    const list = await this.page.getByRole("option").allTextContents();
    await this.page.keyboard.press("Escape");
    return list.join("\n");
  }

  async menu(top: string, name: string | RegExp): Promise<void> {
    await this.page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: top, exact: true })
      .click();
    await this.page
      .getByRole("menuitem", { name, exact: typeof name === "string" })
      .first()
      .click();
  }
}
