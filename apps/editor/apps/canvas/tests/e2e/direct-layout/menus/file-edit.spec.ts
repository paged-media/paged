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

// The File and Edit menus over the editor as it ships, every module
// installed (the Direct Layout brief's 08.01 and 08.02):
//
//   08.01  a publication, then a deck: Export PDF… and Export IDML copy…
//          name their format, only the deck has Export presentation… and
//          Save as presentation template…, and an exported copy leaves
//          Save's destination where it was;
//   08.02  with Image installed, Select all follows Duplicate; inside a
//          photo Undo is the image's, and after leaving it Undo names the
//          document's step again.
//
// (A pixel edit inside the photo needs a GPU this run does not have; the
// unit test test/unit/commands/undo-label.test.ts follows an image step.)

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import * as menus from "../../../drivers/menus";
import { Designer } from "../../../journey/driver/designer";

const HERE = dirname(fileURLToPath(import.meta.url));
const DECK = resolve(HERE, "../../harness/slide-deck.pptx");

interface CanvasGlobal {
  __canvas: {
    registries: {
      importers: {
        resolve(name: string): {
          import(f: {
            name: string;
            bytes: Uint8Array;
            mimeType: string;
          }): Promise<unknown>;
        } | null;
      };
      commands: { invoke(id: string): Promise<unknown> };
    };
    client: { mutate(m: unknown): Promise<{ kind: string }> };
    debugContext?: () => { editContext?: { type?: string } | null };
  };
}

/** A row's label, its key column dropped ("Duplicate ⌥⇧D"). */
const label = (row: string) =>
  row.replace(/\s+(?:[⌘⌥⇧⌃]|Ctrl\b|Alt\b|Shift\b).*$/, "");

/** The File menu's Save row as it reads. */
async function saveRow(page: Page): Promise<string> {
  const { items } = await menus.list(page, ["File"]);
  const row = items.map(label).find((i) => /^Save( to | as \.paged|$)/.test(i));
  expect(row, `a Save row among ${items.join(" | ")}`).toBeDefined();
  return label(row!);
}

async function undoRow(page: Page): Promise<string> {
  const { items } = await menus.list(page, ["Edit"]);
  return label(items[0]!);
}

test.describe("Direct Layout 08 — File and Edit", () => {
  test("DL-08.01 — a publication and a deck in turn: the exports name their format, only the deck exports a presentation, and an exported copy leaves Save's destination", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    const file = (await menus.list(page, ["File"])).items;
    expect(file).toContainEqual(expect.stringMatching(/^Export PDF…/));
    expect(file).toContainEqual(expect.stringMatching(/^Export IDML copy…/));
    const publication = (await menus.list(page, ["File", "Other formats"]))
      .items;
    expect(publication.join("|")).not.toContain("Export presentation…");
    expect(publication.join("|")).not.toContain(
      "Save as presentation template…",
    );

    // An exported copy does not move the working destination.
    const before = await saveRow(page);
    const download = page.waitForEvent("download", { timeout: 20_000 });
    await menus.run(page, ["File", "Export IDML copy…"]);
    expect((await download).suggestedFilename()).toMatch(/\.idml$/);
    expect(await saveRow(page)).toBe(before);

    // The deck.
    const bytes = [...readFileSync(DECK)];
    await page.evaluate(
      async ({ bytes, name }) => {
        const r = (globalThis as unknown as CanvasGlobal).__canvas.registries;
        await r.importers
          .resolve(name)!
          .import({ name, bytes: new Uint8Array(bytes), mimeType: "" });
      },
      { bytes, name: "slide-deck.pptx" },
    );
    await expect
      .poll(async () => (await designer.handle()).pageCount, {
        timeout: 30_000,
      })
      .toBe(10);
    await expect
      .poll(async () =>
        (await menus.list(page, ["File", "Other formats"])).items.join("|"),
      )
      .toContain("Export presentation…");
    const deck = (await menus.list(page, ["File", "Other formats"])).items;
    expect(deck.join("|")).toContain("Save as presentation template…");
    expect((await menus.list(page, ["File"])).items).toContainEqual(
      expect.stringMatching(/^Export IDML copy…/),
    );
  });

  test("DL-08.02 — with Image installed Select all follows Duplicate, and after leaving a photo Undo names the document's step", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    const edit = (await menus.list(page, ["Edit"])).items.map(label);
    const at = edit.indexOf("Duplicate");
    expect(at, edit.join(" | ")).toBeGreaterThan(-1);
    expect(edit[at + 1]).toBe("Select all");

    // A photo: a frame holding PNG bytes, entered through Adjust image.
    const frame = await designer.drawRectangle({
      x0: 90,
      y0: 120,
      x1: 360,
      y1: 320,
    });
    const placed = await page.evaluate(async (elementId) => {
      const cv = new OffscreenCanvas(160, 120);
      const ctx = cv.getContext("2d")!;
      ctx.fillStyle = "#2050d0";
      ctx.fillRect(0, 0, 160, 120);
      const bytes = Array.from(
        new Uint8Array(
          await (await cv.convertToBlob({ type: "image/png" })).arrayBuffer(),
        ),
      );
      return (
        await (globalThis as unknown as CanvasGlobal).__canvas.client.mutate({
          op: "replaceImageBytes",
          args: { elementId, bytes },
        })
      ).kind;
    }, frame);
    expect(placed).toBe("mutationApplied");
    // Outside the photo, Undo names the step that put the picture in.
    await expect.poll(() => undoRow(page)).toBe("Undo Edit image");

    await designer.activate("select");
    await designer.selectElement("rectangle", frame);
    await designer.runCommand("media.paged.image.command.adjustSelected");
    const context = () =>
      page.evaluate(
        () =>
          (globalThis as unknown as CanvasGlobal).__canvas.debugContext?.()
            ?.editContext?.type ?? null,
      );
    await expect.poll(context, { timeout: 20_000 }).toBe("rasterImage");
    // Inside, Undo is the image's: its own history has no step yet, so it
    // names none, and it is not the document's.
    await expect.poll(() => undoRow(page)).toBe("Undo");

    // Leave it.
    await page.locator("body").focus();
    await page.keyboard.press("Escape");
    await expect.poll(context).toBe(null);
    // Outside again, Undo names the document's step: the last one is the
    // image's ownership marker, written when the photo was taken in.
    await expect.poll(() => undoRow(page)).toBe("Undo Change plugin data");
  });
});
