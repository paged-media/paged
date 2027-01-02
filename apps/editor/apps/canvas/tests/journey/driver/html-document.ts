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
import { expect } from "@playwright/test";
import { PNG } from "pngjs";

import { SoloWindow } from "./solo-window";

interface Canvas {
  __canvas: {
    client: {
      camera: { read(): { scale: number; tx: number; ty: number } };
    };
  };
}

export class HtmlDocument extends SoloWindow {
  readonly html = () =>
    this.page.getByRole("textbox", { name: "HTML of the document" });
  readonly css = () =>
    this.page.getByRole("textbox", { name: "CSS of the document" });
  readonly tab = (name: string) =>
    this.page.getByRole("tab", { name, exact: true });
  /** What the panel says of the pages. */
  readonly status = () => this.page.locator("[data-web-document-status]");

  async open(): Promise<void> {
    await this.page.goto("/?solo=paged.web");
    await expect(this.status()).toHaveText(/page/, { timeout: 60_000 });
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

  /** The colour the screen shows at a point of the first page (pt). */
  async shows(x: number, y: number, colour: readonly number[]): Promise<void> {
    await expect
      .poll(
        async () => {
          const at = await this.page.evaluate(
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
          const shot = await this.page.screenshot({
            clip: {
              x: Math.round(at.x),
              y: Math.round(at.y),
              width: 1,
              height: 1,
            },
          });
          return [...PNG.sync.read(shot).data.subarray(0, 3)];
        },
        { timeout: 10_000 },
      )
      .toEqual([...colour]);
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
