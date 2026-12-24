/*
 * This file is part of paged (https://paged.media).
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

// Journey: a CMYK picture keeps its four inks to the PDF (image ADR 493):
// as placed, after an edit is committed, and after the document is saved
// and opened again.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { Designer } from "../driver/designer";
import { FRAME, sourceReadout } from "./image-helpers";

type Canvas = {
  __canvas: {
    handle: { pageIds: string[] } | null;
    client: {
      exportPaged(): Promise<Uint8Array>;
      exportPdf(options: unknown): Promise<{ bytes: Uint8Array }>;
    };
  };
};

const FIXTURE = path.resolve(
  import.meta.dirname,
  "../../../../../../../modules/image/image-conformance/fixtures/photoshop/cmyk-stacks/patches.psd",
);

/** The PDF's objects by number, as latin-1. */
function objects(pdf: Buffer): Map<string, string> {
  const text = pdf.toString("latin1");
  const at = [...text.matchAll(/(?:^|\n)(\d+) 0 obj\b/g)];
  return new Map(
    at.map((m, i) => [m[1]!, text.slice(m.index, at[i + 1]?.index)]),
  );
}

const images = (pdf: Buffer) =>
  [...objects(pdf).values()].filter((o) =>
    /\/Subtype\s*\/Image\b/.test(o.slice(0, 1000)),
  );

/** The number of inks of each image, through its ICC profile. */
function imageInks(pdf: Buffer): number[] {
  const all = objects(pdf);
  return images(pdf).map((o) => {
    if (/\/ColorSpace\s*\/DeviceCMYK/.test(o)) return 4;
    const icc = /\/ColorSpace\s*\[\s*\/ICCBased\s+(\d+)/.exec(o)?.[1];
    return Number(/\/N\s+(\d+)/.exec(all.get(icc ?? "") ?? "")?.[1] ?? 0);
  });
}

/** The images' stored samples. */
const imageData = (pdf: Buffer) =>
  Buffer.from(
    images(pdf)
      .map((o) => o.slice(o.indexOf("stream"), o.lastIndexOf("endstream")))
      .join(""),
    "latin1",
  );

async function bytesOf(page: Page, what: "paged" | "pdf"): Promise<Buffer> {
  const b64 = await page.evaluate(async (kind) => {
    const { client } = (globalThis as unknown as Canvas).__canvas;
    const bytes =
      kind === "paged"
        ? await client.exportPaged()
        : (await client.exportPdf({})).bytes;
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }, what);
  return Buffer.from(b64, "base64");
}

test("journey · a CMYK picture is four inks in the PDF, before and after an edit and on reopening @feat:image.editor.commit @level:gesture", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const designer = new Designer(page);
  await designer.open();
  await designer.newDocument();
  const frame = await designer.drawRectangle(FRAME);
  await designer.selectElement("rectangle", frame);
  const input = page.locator('input[type="file"]').first();
  await input.setInputFiles({
    name: "patches.psd",
    mimeType: "application/octet-stream",
    buffer: readFileSync(FIXTURE),
  });
  await expect
    .poll(() => sourceReadout(page), { timeout: 60_000 })
    .toContain("patches");
  const keep = async (name: string) => {
    const pdf = await bytesOf(page, "pdf");
    if (process.env.PAGED_KEEP_PDF)
      writeFileSync(path.join(process.env.PAGED_KEEP_PDF, `${name}.pdf`), pdf);
    return pdf;
  };
  const placed = await keep("1-placed");
  expect(imageInks(placed)).toEqual([4]);

  const command = "media.paged.image.command";
  await designer.runCommand(`${command}.rotateCw`);
  // Nobody committed: the export does, so the turned picture is in its
  // inks, not in the RGB the screen shows.
  let turned = placed;
  await expect
    .poll(
      async () => {
        turned = await keep("2-turned");
        return imageData(turned).equals(imageData(placed));
      },
      { timeout: 30_000 },
    )
    .toBe(false);
  expect(imageInks(turned)).toEqual([4]);

  await designer.runCommand(`${command}.commitImage`);
  const committed = await keep("3-committed");
  expect(imageInks(committed)).toEqual([4]);
  expect(imageData(committed).equals(imageData(turned))).toBe(true);

  const saved = await bytesOf(page, "paged");
  await designer.open();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "job.paged",
    mimeType: "application/octet-stream",
    buffer: saved,
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (globalThis as unknown as Canvas).__canvas.handle?.pageIds.length ??
            0,
        ),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
  const reopened = await keep("4-reopened");
  expect(imageInks(reopened)).toEqual([4]);
  expect(imageData(reopened).equals(imageData(committed))).toBe(true);
});
