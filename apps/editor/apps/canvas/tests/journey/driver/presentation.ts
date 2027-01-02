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
// Solo Slide as a person meets it: the slide, its prompts, the thumbnails
// beside it and the show, and what the deck's model holds.

import { expect, type Locator } from "@playwright/test";

import { SoloWindow } from "./solo-window";

const DECK = "plugin:media.paged.slide";

interface Editor {
  __canvas: {
    objects: {
      query(selector: string): Promise<string[]>;
      get(
        address: string,
        path: string,
      ): Promise<{ kind: string; value?: unknown }>;
    };
    client: {
      send(m: unknown): Promise<{
        payload: {
          content: {
            paragraphs: Array<{
              runs: Array<{ text: string; fontStyle?: string }>;
            }>;
          } | null;
        };
      }>;
      camera: { read(): { scale: number; tx: number; ty: number } };
    };
    handle: { pageOriginsPt?: Array<[number, number]> };
  };
  __paged: {
    contentSelection: {
      contentSelection: { storyId: string; start: number; end: number } | null;
    };
  };
}

export class Presentation extends SoloWindow {
  readonly status = (item: "position" | "notes" | "zoom") =>
    this.page.locator(`[data-deck-status=${item}]`);
  readonly thumbs = () => this.page.locator("[data-slide-thumb]");
  readonly notices = () => this.page.locator("[data-feedback-headline]");
  readonly notes = () => this.page.locator("[data-notes-text]");
  readonly format = (verb: string) =>
    this.page.locator(`[data-slide-text=${verb}]`);
  readonly show = () =>
    this.page.locator('[data-paged-presentation="show"] [data-show-stage]');

  /** The application, with its one title slide and the caret in the title. */
  async open(): Promise<void> {
    await this.page.goto("/?solo=paged.slide");
    await expect(this.status("position")).toHaveText("Slide 1 of 1", {
      timeout: 60_000,
    });
    await expect
      .poll(async () => (await this.caret())?.slice(1))
      .toEqual([0, 0]);
  }

  type(text: string, delay = 0): Promise<void> {
    return this.page.keyboard.type(text, { delay });
  }

  /** The story, start and end of the caret or the selection. */
  caret(): Promise<[string, number, number] | null> {
    return this.page.evaluate(() => {
      const { contentSelection: s } = (globalThis as unknown as Editor).__paged
        .contentSelection;
      return s ? [s.storyId, s.start, s.end] : null;
    });
  }

  /** What `path` of the slide `at` (from 1) is. */
  slide(at: number, path: string): Promise<unknown> {
    return this.page.evaluate(
      async ([at, path, kind]) => {
        const { objects } = (globalThis as unknown as Editor).__canvas;
        const slides = await objects.query(`${kind}/slide`);
        const read = await objects.get(slides[at - 1]!, path);
        return read.value ?? null;
      },
      [at, path, DECK] as const,
    );
  }

  /** The texts of the slide's placeholders, by type. */
  texts(at: number): Promise<Record<string, string>> {
    return this.page.evaluate(
      async ([at, kind]) => {
        const { objects } = (globalThis as unknown as Editor).__canvas;
        const slide = (await objects.query(`${kind}/slide`))[at - 1];
        const out: Record<string, string> = {};
        for (const p of await objects.query(`${slide} > ${kind}/placeholder`)) {
          const text = (await objects.get(p, "content")).value;
          const type = (await objects.get(p, "type")).value;
          if (typeof text === "string") out[String(type)] = text;
        }
        return out;
      },
      [at, DECK] as const,
    );
  }

  /** The runs of the text the caret is in: their words and their face. */
  runs(story: string): Promise<[string, string][]> {
    return this.page.evaluate(async (storyId) => {
      const { client } = (globalThis as unknown as Editor).__canvas;
      const reply = await client.send({
        kind: "requestStoryContent",
        payload: { storyId },
      });
      return (reply.payload.content?.paragraphs ?? []).flatMap((p) =>
        p.runs.map((r): [string, string] => [r.text, r.fontStyle ?? "Regular"]),
      );
    }, story);
  }

  /** What the empty placeholders of the slide `at` (from 1) ask for. A
   *  neighbour that is in view asks too. */
  async prompts(at: number): Promise<Locator> {
    const page = await this.thumbs()
      .nth(at - 1)
      .getAttribute("data-slide-thumb");
    return this.page.locator(
      `[data-slide-prompts-of="${page}"] [data-slide-prompt]`,
    );
  }

  /** The picture of the slide `at` (from 1) in the list beside it. */
  async thumb(at: number): Promise<string> {
    const img = this.thumbs()
      .nth(at - 1)
      .locator("img");
    return (await img.getAttribute("src", { timeout: 10_000 })) ?? "";
  }

  /** The bar is the slide's: nothing is selected and no caret stands. */
  async nothingSelected(): Promise<void> {
    await this.thumbs()
      .nth(
        Number((await this.status("position").textContent())!.split(" ")[1]) -
          1,
      )
      .click();
    await expect.poll(() => this.caret()).toBeNull();
  }
}
