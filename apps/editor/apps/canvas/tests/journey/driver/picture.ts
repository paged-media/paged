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

// The picture of an image application, as a person meets it: what is at a
// pixel is read off the screen, and a hand that goes to a pixel goes there on
// the screen, so both hold whatever size the picture is shown at.

import { crc32 } from "@paged-media/helpers";
import { expect } from "@playwright/test";
import { deflateSync } from "node:zlib";

import { Application } from "./application";

export const RED = [255, 0, 0];
export const GREEN = [0, 255, 0];
export const BLUE = [0, 0, 255];
export const YELLOW = [255, 255, 0];
export const WHITE = [255, 255, 255];
export const BLACK = [0, 0, 0];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A PNG with a square of its own colour in each corner (red, green, blue,
 *  yellow in reading order) and nothing between them. */
export function cornersPng(
  width: number,
  height: number,
  ppi: number,
  side = 20,
): Uint8Array {
  const raw = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const column = x < side ? 0 : x >= width - side ? 1 : null;
      const row = y < side ? 0 : y >= height - side ? 1 : null;
      if (column === null || row === null) continue;
      const colour = [RED, GREEN, BLUE, YELLOW][row * 2 + column]!;
      raw.set([...colour, 255], y * (width * 4 + 1) + 1 + x * 4);
    }
  const size = new Uint8Array(13);
  const of = new DataView(size.buffer);
  of.setUint32(0, width);
  of.setUint32(4, height);
  size.set([8, 6], 8);
  const resolution = new Uint8Array(9);
  const per = new DataView(resolution.buffer);
  per.setUint32(0, Math.round(ppi / 0.0254));
  per.setUint32(4, Math.round(ppi / 0.0254));
  resolution[8] = 1;
  return new Uint8Array(
    Buffer.concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", size),
      chunk("pHYs", resolution),
      chunk("IDAT", new Uint8Array(deflateSync(raw))),
      chunk("IEND", new Uint8Array()),
    ]),
  );
}

export class Picture extends Application {
  readonly size = () => this.page.locator("[data-picture-status=size]");
  readonly zoom = () => this.page.locator("[data-picture-status=zoom]");
  readonly layers = () => this.page.locator("[data-list-row]");

  readonly eye = (name: string) =>
    this.page.getByRole("button", {
      name: new RegExp(`^(Hide|Show): ${name}$`),
    });

  async open(search = "?solo=paged.image"): Promise<void> {
    await this.page.goto(`/${search}`);
    await expect(this.size()).toBeVisible({ timeout: 60_000 });
  }

  async tool(name: string): Promise<void> {
    await this.page.evaluate(
      (id) =>
        (
          globalThis as unknown as {
            __canvas: {
              registries: { commands: { invoke(id: string): unknown } };
            };
          }
        ).__canvas.registries.commands.invoke(id),
      `paged.tool.activate.media.paged.image.tool.${name}`,
    );
  }

  /** One dab of the tool in hand. */
  async dab(x: number, y: number): Promise<void> {
    const at = await this.at(x, y);
    await this.page.mouse.move(at.x, at.y);
    await this.page.mouse.down();
    await this.page.mouse.up();
  }

  /** The layers as the panel lists them, the top one first. */
  async stack(): Promise<string[]> {
    return this.layers().evaluateAll((rows) =>
      rows.map((row) => {
        const hidden = (row as HTMLElement).dataset.hidden !== undefined;
        return `${row.textContent!.trim()}${hidden ? " (hidden)" : ""}`;
      }),
    );
  }

  async rename(row: number, name: string): Promise<void> {
    await this.layers().nth(row).dblclick();
    const field = this.page.locator("[data-list-rename]");
    await field.fill(name);
    await field.press("Enter");
    await expect(this.layers().nth(row)).toContainText(name);
  }
}
