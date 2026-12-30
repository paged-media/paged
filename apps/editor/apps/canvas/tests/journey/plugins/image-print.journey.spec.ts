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

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";

import { expect, test, type Page } from "@playwright/test";

import { Designer } from "../driver/designer";
import { FRAME, sourceReadout } from "./image-helpers";

const command = "media.paged.image.command";

type Canvas = {
  __canvas: {
    handle: { pageIds: string[] } | null;
    client: {
      mutate(mutation: unknown): Promise<{ kind: string }>;
      exportPaged(): Promise<Uint8Array>;
      exportPdf(options: unknown): Promise<{ bytes: Uint8Array }>;
      sceneTree(): Promise<unknown[]>;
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

/** The images' stored samples, as a digest: a failure stays readable. */
const imageData = (pdf: Buffer) => {
  const all = images(pdf).map((o) =>
    o.slice(o.indexOf("stream"), o.lastIndexOf("endstream")),
  );
  return createHash("sha256").update(all.join(""), "latin1").digest("hex");
};

/** The color and image operators of the page content, in order. */
function pageOperators(pdf: Buffer): string[] {
  const streams = [...objects(pdf).values()]
    .filter(
      (o) => !/\/Subtype|\/N |\/Length1/.test(o.slice(0, o.indexOf("stream"))),
    )
    .map((o) => /stream\r?\n([\s\S]*?)\r?\nendstream/.exec(o)?.[1])
    .filter((d): d is string => d !== undefined)
    .map((d) => {
      const raw = Buffer.from(d, "latin1");
      try {
        return inflateSync(raw).toString("latin1");
      } catch {
        return d;
      }
    });
  return streams.flatMap(
    (s) => s.match(/^.*\b(k|K|scn|sc|cs|rg|g|gs|Do)$/gm) ?? [],
  );
}

async function bytesOf(page: Page, what: "paged" | "pdf"): Promise<Buffer> {
  const made = await page.evaluate(async (kind) => {
    const { client } = (globalThis as unknown as Canvas).__canvas;
    const bytes =
      kind === "paged"
        ? await client.exportPaged()
        : (await client.exportPdf({})).bytes;
    return Array.from(bytes);
  }, what);
  return Buffer.from(made);
}

/** Open the CMYK picture as a document of its own, and its frame in Image. */
async function openCmyk(page: Page, designer: Designer): Promise<void> {
  const input = page.locator('input[type="file"]').first();
  await input.setInputFiles({
    name: "patches.psd",
    mimeType: "application/octet-stream",
    buffer: readFileSync(FIXTURE),
  });
  const frame = () =>
    page.evaluate(async () => {
      type Node = {
        id?: { kind: string; id: unknown } | null;
        children?: Node[];
      };
      const { client } = (globalThis as unknown as Canvas).__canvas;
      const find = (nodes: Node[]): string | null => {
        for (const n of nodes) {
          if (n.id?.kind === "rectangle") return String(n.id.id);
          const inner = find(n.children ?? []);
          if (inner) return inner;
        }
        return null;
      };
      return find((await client.sceneTree()) as Node[]);
    });
  await expect.poll(frame, { timeout: 60_000 }).not.toBeNull();
  await designer.selectElement("rectangle", (await frame())!);
  await designer.runCommand(`${command}.adjustSelected`);
  await expect
    .poll(() => sourceReadout(page), { timeout: 60_000 })
    .toContain("64×64");
}

test("journey · a CMYK picture is four inks in the PDF, before and after an edit and on reopening @feat:image.cms.print @level:gesture", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const designer = new Designer(page);
  await designer.open();
  await designer.newDocument();
  await openCmyk(page, designer);
  const keep = async (name: string) => {
    const pdf = await bytesOf(page, "pdf");
    if (process.env.PAGED_KEEP_PDF)
      writeFileSync(path.join(process.env.PAGED_KEEP_PDF, `${name}.pdf`), pdf);
    return pdf;
  };
  const placed = await keep("1-placed");
  expect(imageInks(placed)).toEqual([4]);

  await designer.runCommand(`${command}.rotateCw`);
  // Nobody committed: the export does, so the turned picture is in its
  // inks, not in the RGB the screen shows.
  let turned = placed;
  await expect
    .poll(
      async () => {
        turned = await keep("2-turned");
        return imageData(turned) === imageData(placed);
      },
      { timeout: 30_000 },
    )
    .toBe(false);
  expect(imageInks(turned)).toEqual([4]);

  await designer.runCommand(`${command}.commitImage`);
  const committed = await keep("3-committed");
  expect(imageInks(committed)).toEqual([4]);
  expect(imageData(committed)).toBe(imageData(turned));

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
  expect(imageData(reopened)).toBe(imageData(committed));
});

test("journey · an image commit and a recolor elsewhere leave the other plates alone @feat:image.cms.print @level:gesture", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const designer = new Designer(page);
  await designer.open();
  await designer.newDocument();
  const mutate = (op: string, args: unknown) =>
    page.evaluate(
      async (mutation) => {
        const { client } = (globalThis as unknown as Canvas).__canvas;
        const reply = await client.mutate(mutation);
        if (reply.kind !== "mutationApplied")
          throw new Error(JSON.stringify(reply));
      },
      { op, args },
    );
  const swatch = (name: string, model: "Spot" | "Process", value: number[]) =>
    mutate("createSwatch", {
      spec: {
        selfId: `Color/${name}`,
        name,
        space: "CMYK",
        value,
        model,
        alternateSpace: null,
        alternateValue: [],
        tint: null,
        alpha: null,
      },
    });
  await swatch("Poster", "Spot", [0, 80, 100, 0]);
  await swatch("Leaf", "Process", [60, 0, 90, 10]);
  await swatch("Sky", "Process", [80, 20, 0, 0]);
  const box = async (y0: number, color: string) => {
    const rect = { x0: 60, y0, x1: 160, y1: y0 + 40 };
    const id = await designer.drawRectangle(rect);
    await designer.applyFill("rectangle", id, color);
    return id;
  };
  const spot = await box(500, "Color/Poster");
  await mutate("setElementProperty", {
    elementId: { kind: "rectangle", id: spot },
    path: "frameFillTint",
    value: { type: "length", value: 40 },
  });
  const other = await box(560, "Color/Leaf");
  const { storyId } = await designer.addTextFrame({
    x0: 200,
    y0: 500,
    x1: 400,
    y1: 560,
  });
  await designer.placeCaret(storyId!, 0);
  await designer.typeText("Black type");
  await mutate("setElementProperty", {
    elementId: {
      kind: "storyRange",
      id: { story_id: storyId, start: 0, end: 10 },
    },
    path: "characterFillColor",
    value: { type: "colorRef", value: "Color/Black" },
  });
  const frame = await designer.drawRectangle(FRAME);
  await mutate("replaceImageBytes", {
    elementId: frame,
    bytes: [...readFileSync(FIXTURE)],
  });
  await designer.selectElement("rectangle", frame);
  await designer.runCommand(`${command}.adjustSelected`);
  await expect
    .poll(() => sourceReadout(page), { timeout: 30_000 })
    .toContain("64×64");
  const before = await bytesOf(page, "pdf");
  const inks = pageOperators(before);
  expect(imageInks(before)).toEqual([4]);
  expect(inks).toContain("0 0 0 1 k");
  expect(inks).toContain("0.6 0 0.9 0.1 k");
  // The spot keeps its own plate, at 40%.
  expect(/\/Separation\s*\/Poster\b/.test(before.toString("latin1"))).toBe(
    true,
  );
  expect(inks.join("\n")).toMatch(/\/\S+ cs\n0\.4\d* scn/);

  // A commit with nothing edited writes nothing: the same PDF.
  await designer.runCommand(`${command}.commitImage`);
  expect(imageData(await bytesOf(page, "pdf"))).toEqual(imageData(before));

  await designer.runCommand(`${command}.rotateCw`);
  await expect
    .poll(async () => imageData(await bytesOf(page, "pdf")), {
      timeout: 30_000,
    })
    .not.toEqual(imageData(before));
  await designer.applyFill("rectangle", other, "Color/Sky");
  const after = await bytesOf(page, "pdf");
  expect(imageInks(after)).toEqual([4]);
  expect(pageOperators(after)).toEqual(
    inks.map((o) => (o === "0.6 0 0.9 0.1 k" ? "0.8 0.2 0 0 k" : o)),
  );
});
