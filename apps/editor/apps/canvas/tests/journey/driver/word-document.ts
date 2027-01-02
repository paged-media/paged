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

// Solo Doc as a person meets it: the page, its bar and its status bar, and
// what the engine holds of the text.

import { expect, type Page } from "@playwright/test";

const KEY = process.platform === "darwin" ? "Meta" : "Control";

/** The story of a Word document's text. */
const BODY = "docx_s0";

interface Paragraph {
  text: string;
  style: string;
  runs: Array<{ text: string; fontStyle?: string }>;
}

interface Editor {
  __canvas: {
    client: {
      send(m: unknown): Promise<{
        payload: {
          content: {
            paragraphs: Array<{
              paragraphStyle?: string;
              runs: Array<{ text: string; fontStyle?: string }>;
            }>;
          } | null;
        };
      }>;
      exportPaged(): Promise<Uint8Array>;
    };
  };
  __saveState: { current(): { running: unknown } };
  __paged: {
    contentSelection: {
      contentSelection: { storyId: string; start: number; end: number } | null;
      caret: { pageId: string; xPt: number; topPt: number } | null;
    };
    selection: { elementSelection: unknown[] };
  };
}

export class WordDocument {
  constructor(readonly page: Page) {}

  readonly status = (item: "page" | "words" | "zoom") =>
    this.page.locator(`[data-word-status=${item}]`);
  readonly name = () => this.page.locator("[data-document-chip]");
  readonly saved = () => this.page.locator("[data-save-status]");
  readonly notices = () => this.page.locator("[data-feedback-headline]");
  readonly style = () => this.page.locator("[data-word-style]");
  readonly button = (id: string) =>
    this.page.locator(`[data-word-button=${id}]`);

  /** The application, with its blank document and the caret in it. */
  async open(): Promise<void> {
    await this.page.goto("/?solo=paged.doc");
    await expect(this.status("words")).toHaveText("0 words", {
      timeout: 60_000,
    });
    await expect.poll(() => this.caret()).toEqual([BODY, 0, 0]);
  }

  chord(key: string): Promise<void> {
    return this.page.keyboard.press(`${KEY}+${key}`);
  }

  type(text: string): Promise<void> {
    return this.page.keyboard.type(text);
  }

  /** The paragraphs of the document's text, or of another story. */
  paragraphs(story = BODY): Promise<Paragraph[]> {
    return this.page.evaluate(async (storyId) => {
      const { client } = (globalThis as unknown as Editor).__canvas;
      const reply = await client.send({
        kind: "requestStoryContent",
        payload: { storyId },
      });
      return (reply.payload.content?.paragraphs ?? []).map((p) => ({
        text: p.runs.map((r) => r.text).join(""),
        style: (p.paragraphStyle ?? "").replace("ParagraphStyle/docx-", ""),
        runs: p.runs,
      }));
    }, story);
  }

  async texts(): Promise<string[]> {
    return (await this.paragraphs()).map((p) => p.text);
  }

  async reads(...texts: string[]): Promise<void> {
    await expect.poll(() => this.texts()).toEqual(texts);
  }

  /** The story, start and end of the caret or the selection. */
  caret(): Promise<[string, number, number] | null> {
    return this.page.evaluate(() => {
      const { contentSelection: s } = (globalThis as unknown as Editor).__paged
        .contentSelection;
      return s ? [s.storyId, s.start, s.end] : null;
    });
  }

  async caretAt(offset: number, end = offset): Promise<void> {
    await expect.poll(() => this.caret()).toEqual([BODY, offset, end]);
  }

  /** How many objects are selected: a text that is the document has none. */
  objects(): Promise<number> {
    return this.page.evaluate(
      () =>
        (globalThis as unknown as Editor).__paged.selection.elementSelection
          .length,
    );
  }

  /** A point of the page on the screen, in points of the page. */
  async at(x: number, y: number, page = 0): Promise<{ x: number; y: number }> {
    return this.page.evaluate(
      ([x, y, page]) => {
        const canvas = (
          globalThis as unknown as {
            __canvas: {
              handle: { pageOriginsPt?: Array<[number, number]> };
              client: {
                camera: {
                  read(): { scale: number; tx: number; ty: number };
                };
              };
            };
          }
        ).__canvas;
        const camera = canvas.client.camera.read();
        const [left, top] = canvas.handle.pageOriginsPt?.[page!] ?? [0, 0];
        const view = document
          .querySelector("[data-paged-viewport]")!
          .getBoundingClientRect();
        return {
          x: view.left + (left + x!) * camera.scale + camera.tx,
          y: view.top + (top + y!) * camera.scale + camera.ty,
        };
      },
      [x, y, page] as const,
    );
  }

  async click(x: number, y: number): Promise<void> {
    const at = await this.at(x, y);
    await this.page.mouse.click(at.x, at.y);
  }

  async doubleClick(x: number, y: number): Promise<void> {
    const at = await this.at(x, y);
    await this.page.mouse.dblclick(at.x, at.y);
  }

  /** Every save from here on fails in the writer, or none does. The copy
   *  kept for a crash, which runs between saves, works all the time. */
  async writer(does: "fails" | "works"): Promise<void> {
    await this.page.evaluate((fails) => {
      const page = globalThis as unknown as Editor;
      const { client } = page.__canvas;
      delete (client as Partial<typeof client>).exportPaged;
      if (!fails) return;
      const write = client.exportPaged.bind(client);
      client.exportPaged = () =>
        page.__saveState.current().running
          ? Promise.reject(new Error("the writer ran out of room"))
          : write();
    }, does === "fails");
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
