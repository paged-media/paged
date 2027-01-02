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
// files that leave it. What is at a point of the document is read off the
// screen, and a hand that goes there goes there on the screen, so both hold
// whatever size the document is shown at.

import { expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PNG } from "pngjs";

const KEY = process.platform === "darwin" ? "Meta" : "Control";

interface Canvas {
  __canvas: {
    client: {
      camera: { read(): { scale: number; tx: number; ty: number } };
      collection(name: string): Promise<unknown[]>;
    };
  };
}

export class SoloWindow {
  constructor(readonly page: Page) {}

  readonly name = () => this.page.locator("[data-document-chip]");
  readonly saved = () => this.page.locator("[data-save-status]");
  readonly start = () => this.page.locator("[data-application-start]");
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

  /** Where a point of the document is on the screen: in points, or in the
   *  pixels of a picture. */
  async at(x: number, y: number): Promise<{ x: number; y: number }> {
    return this.page.evaluate(
      ([x, y]) => {
        const { client } = (globalThis as unknown as Canvas).__canvas;
        const camera = client.camera.read();
        const view = document
          .querySelector("[data-paged-viewport]")!
          .getBoundingClientRect();
        return {
          x: view.left + x! * camera.scale + camera.tx,
          y: view.top + y! * camera.scale + camera.ty,
        };
      },
      [x, y] as const,
    );
  }

  /** The view stands still: the document is fitted once it is open. */
  async still(): Promise<void> {
    const place = async () => JSON.stringify(await this.at(0, 0));
    let last = "";
    await expect
      .poll(async () => last === (last = await place()), { intervals: [150] })
      .toBe(true);
  }

  /** The colour the screen shows at a point of the document. */
  async colour(x: number, y: number): Promise<number[]> {
    const at = await this.at(x, y);
    const shot = await this.page.screenshot({
      clip: { x: Math.round(at.x), y: Math.round(at.y), width: 1, height: 1 },
    });
    return [...PNG.sync.read(shot).data.subarray(0, 3)];
  }

  async shows(x: number, y: number, colour: readonly number[]): Promise<void> {
    await expect
      .poll(() => this.colour(x, y), { timeout: 10_000 })
      .toEqual([...colour]);
  }

  /** Press and drag from one point of the document to another. */
  async drag(from: [number, number], to: [number, number]): Promise<void> {
    const a = await this.at(...from);
    const b = await this.at(...to);
    await this.page.mouse.move(a.x, a.y);
    await this.page.mouse.down();
    await this.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await this.page.mouse.move(b.x, b.y);
    await this.page.mouse.up();
  }

  /** What a row of the File menu hands over as a download. */
  async handedOver(
    ...path: (string | RegExp)[]
  ): Promise<{ name: string; bytes: Uint8Array }> {
    return this.download(() => this.menu("File", ...path));
  }

  /** The file `act` ends in. */
  async download(
    act: () => Promise<void>,
  ): Promise<{ name: string; bytes: Uint8Array }> {
    const given = this.page.waitForEvent("download");
    await act();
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

  async menu(top: string, ...path: (string | RegExp)[]): Promise<void> {
    await this.page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: top, exact: true })
      .click();
    for (const name of path)
      await this.page
        .getByRole("menuitem", { name, exact: typeof name === "string" })
        .first()
        .click();
  }
}
