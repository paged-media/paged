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

// Journey: one job of three artboards, in the full editor and in paged.draw
// on its own (publish ADR 658 and editor ADR 213, amended 2026-12-24).
// Importing an Illustrator file of three boards asks which one; the one
// chosen lands as artwork. Three boards are named, saved and opened again, and leave as SVG,
// PNG at 1x and 2x, and one PDF of three pages at the boards' sizes.

import { expect, test, type Page } from "@playwright/test";

import { openPanel } from "../../fidelity/canvas-driver";
import { zipEntryNames, readZipEntry } from "../../e2e/harness/read-zip";
import { boardsPdf } from "../../e2e/harness/vector-pdf";
import { Designer } from "../driver/designer";

type Canvas = {
  __canvas: {
    handle: { pageIds: string[]; pageSizesPt: [number, number][] } | null;
    client: {
      sceneTree(): Promise<{ children?: unknown[] }[]>;
      mutate(m: unknown): Promise<unknown>;
      exportPaged(): Promise<Uint8Array>;
      exportPdf(options: unknown): Promise<{ bytes: Uint8Array }>;
    };
    registries: { commands: { invoke(id: string): Promise<unknown> } };
  };
};

const NAMES = ["Front", "Back", "Spine"];
const SIZES: [number, number][] = [
  [300, 400],
  [300, 400],
  [60, 400],
];

const boards = (page: Page) =>
  page.evaluate(() => {
    const h = (globalThis as unknown as Canvas).__canvas.handle;
    return h?.pageSizesPt.map((s) => s.map(Math.round)) ?? [];
  });

const items = (page: Page) =>
  page.evaluate(async () => {
    let n = 0;
    const walk = (x: { children?: unknown[] }) => {
      n += 1;
      for (const c of x.children ?? []) walk(c as never);
    };
    for (const r of await (
      globalThis as unknown as Canvas
    ).__canvas.client.sceneTree())
      walk(r);
    return n;
  });

const open = (page: Page, name: string, bytes: Uint8Array | Buffer) =>
  page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(bytes),
    });

/** Bytes the page makes, brought here. */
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

for (const [where, search] of [
  ["the full editor", ""],
  ["paged.draw on its own", "?solo=paged.draw"],
] as const) {
  test(`journey · three artboards in ${where}: choose one, name, save, reopen, export @feat:layout-model.artboards @feat:editor-shell.import-svg-pdf-vectors @level:gesture`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designer = new Designer(page);
    await designer.open({ search });
    if (!search) await designer.newDocument();
    await expect.poll(async () => (await boards(page)).length).toBe(1);

    // ── Import artwork: which board? Nothing lands until that is answered. ──
    const before = await items(page);
    await page.evaluate(() =>
      (globalThis as unknown as Canvas).__canvas.registries.commands.invoke(
        "media.paged.pdf.command.importVectors",
      ),
    );
    const picker = page.locator("[data-pdf-vectors-panel]");
    const chooser = page.waitForEvent("filechooser");
    await picker.locator("[data-pdf-vectors-choose]").click();
    await (
      await chooser
    ).setFiles({
      name: "job.ai",
      mimeType: "application/illustrator",
      buffer: Buffer.from(boardsPdf(SIZES)),
    });
    const choice = picker.locator("[data-pdf-vectors-page]");
    await expect(choice.locator("option")).toHaveCount(3, { timeout: 60_000 });
    await expect(picker.locator("[data-pdf-vectors-file]")).toHaveText(
      "job.ai",
    );
    expect(await items(page)).toBe(before);
    // Three ways to arrive, artwork first.
    await expect(picker.locator("[data-pdf-vectors-as] option")).toHaveCount(3);
    await choice.selectOption("3");
    await expect(
      picker.locator('[data-pdf-vectors-dry-run="ready"]'),
    ).toBeVisible({ timeout: 60_000 });
    await picker.locator("[data-pdf-vectors-place]").click();
    await expect(picker.locator("[data-pdf-vectors-report]")).toBeVisible({
      timeout: 60_000,
    });
    await expect.poll(() => items(page)).toBeGreaterThan(before);

    // ── Three boards, sized and named in the Artboards panel. ──
    await openPanel(page, "paged.artboards");
    const panel = page.locator('[data-artboards-panel="ready"]');
    await expect(panel).toBeVisible();
    for (const n of [2, 3]) {
      await panel.locator('[data-toolbar-btn="artboard-new"]').click();
      await expect.poll(async () => (await boards(page)).length).toBe(n);
    }
    const ids = await page.evaluate(
      () => (globalThis as unknown as Canvas).__canvas.handle!.pageIds,
    );
    for (const [i, id] of ids.entries()) {
      await panel.locator(`[data-list-row="${id}"]`).click();
      const name = panel.locator("[data-artboard-name]");
      await name.fill(NAMES[i]!);
      await name.press("Enter");
      await expect(panel.locator(`[data-list-row="${id}"]`)).toContainText(
        NAMES[i]!,
      );
      for (const [side, value] of [
        ["width", SIZES[i]![0]],
        ["height", SIZES[i]![1]],
      ] as const) {
        const field = panel.locator(`[data-artboard-${side}] input`);
        await field.fill(`${value} pt`);
        await field.press("Enter");
        await expect
          .poll(async () => (await boards(page))[i]![side === "width" ? 0 : 1])
          .toBe(value);
      }
    }

    // ── Saved and opened again: names and sizes are the job's. ──
    const saved = await bytesOf(page, "paged");
    await designer.open({ search });
    await expect
      .poll(async () => (await boards(page)).length)
      .toBe(search ? 1 : 0);
    await open(page, "job.paged", saved);
    await expect.poll(() => boards(page), { timeout: 60_000 }).toEqual(SIZES);
    await openPanel(page, "paged.artboards");
    for (const name of NAMES)
      await expect(page.locator("[data-artboard-list]")).toContainText(name);

    // ── SVG, PNG at 1x and at 2x, one file each per board. ──
    await openPanel(page, "paged.object-export");
    const out = page.locator('[data-asset-export-panel="ready"]');
    await out.locator('[data-asset-lead="pages"]').click();
    await expect(out.locator("[data-asset-row]")).toHaveCount(3);
    await out.locator("[data-asset-add-scale]").click();
    await out.locator("[data-asset-add-scale]").click();
    await out
      .locator("[data-asset-setting]")
      .nth(1)
      .locator("[data-asset-scale] select")
      .selectOption("2");
    await out
      .locator("[data-asset-setting]")
      .nth(2)
      .locator("[data-asset-format] select")
      .selectOption("svg");
    await out
      .locator("[data-asset-setting]")
      .nth(2)
      .locator("[data-asset-suffix]")
      .fill("");
    const download = page.waitForEvent("download");
    await out.locator("[data-asset-export-all]").click();
    const chunks: Buffer[] = [];
    for await (const c of await (await download).createReadStream())
      chunks.push(c as Buffer);
    const zip = Buffer.concat(chunks);
    expect(zipEntryNames(zip).sort()).toEqual(
      NAMES.flatMap((n) => [`${n}.png`, `${n}.svg`, `${n}@2x.png`]).sort(),
    );
    const widthOf = (name: string) => readZipEntry(zip, name)!.readUInt32BE(16);
    expect(widthOf("Spine@2x.png")).toBe(2 * widthOf("Spine.png"));

    // ── One PDF, a page per board at its size. ──
    const pdf = (await bytesOf(page, "pdf")).toString("latin1");
    const media = [...pdf.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map((m) =>
      m[1]!
        .trim()
        .split(/\s+/)
        .map((v) => Math.round(Number(v)))
        .slice(2),
    );
    expect(media).toEqual(SIZES);
  });
}
