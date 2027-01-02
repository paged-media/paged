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

// Solo Data as a person sees it: the two choices it begins with, the panel's
// steps, the template on the canvas and the pages made of it. What the
// template holds is read from the engine, so "it has not changed" is checked
// where it would change.

import { unzip } from "@paged-media/helpers";
import { expect, type Locator } from "@playwright/test";

import { pickNext } from "./disk";
import { SoloWindow } from "./solo-window";

type Step = "Data" | "Bindings" | "Preview" | "Generate";

interface Engine {
  __canvas: {
    client: {
      collection(name: string): Promise<{ selfId: string }[]>;
      send(message: {
        kind: "requestStoryContent";
        payload: { storyId: string };
      }): Promise<{ kind: string; payload?: { content?: unknown } }>;
    };
  };
}

export class DataTemplate extends SoloWindow {
  readonly start = () => this.page.locator("[data-data-start]");
  readonly panel = () => this.page.locator("[data-data-steps-panel]");
  readonly view = () => this.page.locator("[data-data-pages-view]");
  /** The pictures of the pages that are drawn. */
  readonly drawn = (): Locator =>
    this.view().locator('[data-data-page-picture="drawn"]');
  readonly column = (field: string) =>
    this.page.getByRole("combobox", {
      name: `The column that fills ${field}`,
    });

  async open(): Promise<void> {
    await this.page.goto("/?solo=paged.data");
    await expect(this.start()).toBeVisible({ timeout: 60_000 });
  }

  async step(name: Step): Promise<void> {
    await this.panel().getByRole("tab", { name, exact: true }).click();
  }

  button(name: string | RegExp): Locator {
    return this.page.getByRole("button", {
      name,
      exact: typeof name === "string",
    });
  }

  /** Choose `text` as the data, from a file of this name. */
  async giveData(by: string, name: string, text: string): Promise<void> {
    const asked = this.page.waitForEvent("filechooser");
    await this.button(by).click();
    await (
      await asked
    ).setFiles({
      name,
      mimeType: "text/csv",
      buffer: Buffer.from(text, "utf8"),
    });
  }

  async openFile(name: string): Promise<void> {
    await pickNext(this.page, name);
    await this.chord("o");
  }

  /** The text of every story of the open document. */
  texts(): Promise<string> {
    return this.page.evaluate(async () => {
      const { client } = (globalThis as unknown as Engine).__canvas;
      const stories = await client.collection("stories");
      const all = await Promise.all(
        stories.map(async ({ selfId: storyId }) => {
          const reply = await client.send({
            kind: "requestStoryContent",
            payload: { storyId },
          });
          if (!reply.payload?.content) throw new Error(`no text: ${storyId}`);
          return reply.payload.content;
        }),
      );
      return JSON.stringify(all);
    });
  }

  /** The picture of the page on show, to tell two records apart. */
  async picture(): Promise<string> {
    await expect(this.drawn().first()).toBeVisible();
    return this.drawn()
      .first()
      .evaluate(async (place) => {
        const img = place.querySelector("img")!;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = 120;
        canvas.height = 170;
        canvas.getContext("2d")!.drawImage(img, 0, 0, 120, 170);
        return canvas.toDataURL();
      });
  }
}

/** The pages of a project as its files say them, and whether anything of the
 *  data is left in it. */
export async function readProject(
  project: Uint8Array,
): Promise<{ pages: number; words: string; data: string[] }> {
  const files = await unzip(project);
  const text = (pattern: RegExp) =>
    files
      .filter(([path]) => pattern.test(path))
      .map(([, bytes]) => new TextDecoder().decode(bytes))
      .join("\n");
  return {
    pages: text(/^Spreads\/.*\.xml$/).match(/<Page /g)?.length ?? 0,
    words: [
      ...text(/^Stories\/.*\.xml$/).matchAll(/<Content>([^<]*)<\/Content>/g),
    ]
      .map(([, words]) => words)
      .join("|"),
    data: files
      .map(([path]) => path)
      .filter((path) => path.startsWith("paged/media.paged.data/")),
  };
}
