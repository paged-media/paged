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

// An HTML document in the application of its own, as a person sees it: the
// source beside its pages. The pages are read from the screen and counted in
// the engine, so what the panel says of them is checked against both.

import { unzip, zip } from "@paged-media/helpers";
import { expect, type Locator } from "@playwright/test";

import { Application } from "./application";

interface Canvas {
  __canvas: {
    client: {
      collection(name: string): Promise<unknown[]>;
    };
  };
}

export class HtmlDocument extends Application {
  readonly html = () =>
    this.page.getByRole("textbox", { name: "HTML of the document" });
  readonly css = () =>
    this.page.getByRole("textbox", { name: "CSS of the document" });
  readonly tab = (name: string) =>
    this.page.getByRole("tab", { name, exact: true });
  /** What the panel says of the pages. */
  readonly status = () => this.page.locator("[data-web-document-status]");
  readonly undo = (name: "Undo" | "Redo"): Locator =>
    this.page.getByRole("button", { name: new RegExp(`^${name}`) }).first();

  async open(): Promise<void> {
    await this.page.goto("/?solo=paged.web");
    await expect(this.status()).toHaveText(/page/, { timeout: 60_000 });
  }

  /** The person pauses: what comes next is an edit of its own. */
  settled(): Promise<void> {
    return this.page.waitForTimeout(1500);
  }

  /** Paste `text` at the end of the HTML. */
  async add(text: string): Promise<void> {
    await this.html().evaluate((field: HTMLTextAreaElement, text) => {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
      document.execCommand("insertText", false, text);
    }, text);
  }

  /** New, with the usual paper. */
  async make(): Promise<void> {
    await this.menu("File", /^New web document/);
    await this.page
      .getByTestId("kind-new-dialog")
      .getByRole("button", { name: "Create" })
      .click();
  }

  async source(): Promise<{ html: string; css: string }> {
    await this.tab("CSS").click();
    const css = await this.css().inputValue();
    await this.tab("HTML").click();
    return { html: await this.html().inputValue(), css };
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
}

/** How many stories and how many HTML sources a project holds. */
export async function inside(
  project: Uint8Array,
): Promise<{ stories: number; sources: number }> {
  const paths = (await unzip(project)).map(([path]) => path);
  return {
    stories: paths.filter((p) => /^Stories\/.*\.xml$/.test(p)).length,
    sources: paths.filter((p) => /(^|\/)sources\/[0-9a-f]{16}\.json$/.test(p))
      .length,
  };
}

/** The project with an ellipse drawn on its first page. */
export async function withEllipse(project: Uint8Array): Promise<Uint8Array> {
  let drawn = false;
  const entries = (await unzip(project)).map(([path, bytes]) => {
    if (drawn || !/^Spreads\/.*\.xml$/.test(path))
      return [path, bytes] as const;
    drawn = true;
    const xml = new TextDecoder().decode(bytes);
    const more = xml.replace("</Spread>", '<Oval Self="oval"/></Spread>');
    return [path, new TextEncoder().encode(more)] as const;
  });
  return zip(entries.map(([path, bytes]) => [path, bytes]));
}
