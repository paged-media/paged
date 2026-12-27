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

// Several documents in one window (editor ADR 1250; Direct Layout MD-1), in
// the real browser: the render worker and its one engine, the camera and
// the canvas they share, and the browser's storage. What the DOM lane
// cannot show is here: the canvas draws the document that is on screen and
// comes back to the pixel, and a page that goes away with two documents'
// unsaved work offers both.

import { expect, test, type Page } from "@playwright/test";

import { buildFixtureIdml, covers, rect } from "@paged-media/test-kit";

import { menus } from "../../../drivers";
import * as documentTabs from "../../../drivers/document-tabs";
import { openCanvas } from "../../../fidelity/canvas-driver";
import { blurAll } from "../../harness/shell-surface";

const IDML_MIME = "application/vnd.adobe.indesign-idml-package";

/** Two documents with the same ids, as two copies of one template have:
 *  only which document they are in tells their items apart. */
const DOCUMENTS = {
  Cover: { box: [72, 72, 360, 288], fill: "Color/Black" },
  Insert: { box: [400, 120, 520, 500], fill: "Color/Black" },
} as const;

type Name = keyof typeof DOCUMENTS;

function bytesOf(name: Name): Uint8Array {
  const { box, fill } = DOCUMENTS[name];
  return buildFixtureIdml({
    name,
    pages: [{ id: "p1", items: [rect("box", [...box], { fill })] }],
  });
}

type Client = {
  mutate(m: unknown): Promise<{ kind: string }>;
  undo(): Promise<unknown>;
  undoLog(): Promise<{ undoLen: number }>;
  documentMeta(): Promise<{ pageCount: number; dirty: boolean }>;
  camera: { read(): { scale: number; tx: number; ty: number } };
};
type Win = {
  __canvas: {
    ready: boolean;
    snapshotsReady: boolean;
    client: Client;
    handle: { docId: string } | null;
    elementSelection?: { kind: string; id: string }[];
  };
};

const shownId = (page: Page) =>
  page.evaluate(() => {
    const c = (globalThis as unknown as Win).__canvas;
    return c?.ready && c.snapshotsReady ? (c.handle?.docId ?? null) : null;
  });

const choose = (page: Page, name: Name) =>
  page.setInputFiles('input[type="file"]', {
    name: `${name}.idml`,
    mimeType: IDML_MIME,
    buffer: Buffer.from(bytesOf(name)),
  });

async function open(page: Page, name: Name): Promise<void> {
  const before = await shownId(page);
  await choose(page, name);
  await expect
    .poll(
      async () => {
        const now = await shownId(page);
        return now !== null && now !== before;
      },
      { message: `${name} opens`, timeout: 60_000 },
    )
    .toBe(true);
}

/** An edit of the document on screen: a frame on its page. */
const edit = (page: Page) =>
  page.evaluate(async () => {
    const { client } = (globalThis as unknown as Win).__canvas;
    const reply = await client.mutate({
      op: "insertFrame",
      args: { pageId: "p1", bounds: [600, 72, 700, 200] },
    });
    return reply.kind;
  });

const undoSteps = (page: Page) =>
  page.evaluate(
    async () =>
      (await (globalThis as unknown as Win).__canvas.client.undoLog()).undoLen,
  );

const camera = (page: Page) =>
  page.evaluate(() => {
    const { scale, tx, ty } = (
      globalThis as unknown as Win
    ).__canvas.client.camera.read();
    return { scale, tx, ty };
  });

const selection = (page: Page) =>
  page.evaluate(() =>
    ((globalThis as unknown as Win).__canvas.elementSelection ?? []).map(
      (e) => e.id,
    ),
  );

const viewport = (page: Page) =>
  page.locator('[data-canvas-surface="viewport"]');

/** How long the canvas has to look the same to be finished. After a zoom it
 *  shows the page it has, stretched, and draws it sharp once the scale has
 *  held for 200 ms (`SETTLE_MS` in the render worker): two equal looks closer
 *  together than that can both be of the stretched one. */
const STILL_MS = 1_000;

/** The canvas as it stands once it has looked the same for `STILL_MS`. */
async function picture(page: Page): Promise<Buffer> {
  let last = await viewport(page).screenshot();
  let since = Date.now();
  await expect
    .poll(
      async () => {
        const next = await viewport(page).screenshot();
        if (!next.equals(last)) {
          last = next;
          since = Date.now();
        }
        return Date.now() - since >= STILL_MS;
      },
      { message: "the canvas settles", timeout: 20_000, intervals: [250] },
    )
    .toBe(true);
  return last;
}

/** Cover and Insert open, Insert on screen. */
async function both(page: Page): Promise<void> {
  await openCanvas(page, {
    answerReplacePrompts: false,
  });
  await open(page, "Cover");
  await expect(documentTabs.strip(page)).toHaveCount(0);
  await open(page, "Insert");
  await documentTabs.expectOpen(page, ["Cover", "Insert"], "Insert");
}

test.describe("several documents in one window", () => {
  test.setTimeout(180_000);

  test("each keeps its edits, its undo, its view and its selection, and the canvas draws the one on screen @level:happy", async ({
    page,
  }) => {
    await both(page);
    expect(await edit(page)).toBe("mutationApplied");
    expect(await edit(page)).toBe("mutationApplied");
    await documentTabs.show(page, "Cover");
    expect(await undoSteps(page)).toBe(0);
    expect(await edit(page)).toBe("mutationApplied");

    // Cover, its box selected, zoomed in on.
    await viewport(page).click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+a");
    await expect.poll(() => selection(page)).toHaveLength(2);
    const selected = await selection(page);
    await page.keyboard.press("ControlOrMeta+=");
    await page.mouse.move(2, 2);
    const left = await picture(page);
    const view = await camera(page);

    // Insert is drawn in its place, at its own view, nothing selected.
    await documentTabs.show(page, "Insert");
    expect(await undoSteps(page)).toBe(2);
    expect(await selection(page)).toEqual([]);
    expect(await camera(page)).not.toEqual(view);
    await blurAll(page);
    await page.mouse.move(2, 2);
    expect((await picture(page)).equals(left)).toBe(false);

    // Cover comes back as it was left, to the pixel.
    await documentTabs.show(page, "Cover");
    expect(await camera(page)).toEqual(view);
    expect(await selection(page)).toEqual(selected);
    await blurAll(page);
    await page.mouse.move(2, 2);
    expect((await picture(page)).equals(left)).toBe(true);
    expect(await undoSteps(page)).toBe(1);
  });

  test("the keyboard goes round the documents; closing one with unsaved work asks, and Cancel keeps it @level:edge", async ({
    page,
  }) => {
    await both(page);
    await edit(page);
    await page.keyboard.press("ControlOrMeta+F6");
    await documentTabs.expectOpen(page, ["Cover", "Insert"], "Cover");
    await page.keyboard.press("ControlOrMeta+Shift+F6");
    await documentTabs.expectOpen(page, ["Cover", "Insert"], "Insert");
    covers(
      "command:paged.document.next",
      "command:paged.document.previous",
      "menu:Window/Documents/Next document",
      "menu:Window/Documents/Previous document",
    );
    await menus.run(page, ["Window", "Documents", "Next document"]);
    await documentTabs.expectOpen(page, ["Cover", "Insert"], "Cover");
    await menus.run(page, ["Window", "Documents", "Previous document"]);
    await documentTabs.expectOpen(page, ["Cover", "Insert"], "Insert");

    // Insert is closed from behind Cover: it is shown, then asked about.
    await documentTabs.show(page, "Cover");
    await documentTabs.close(page, "Insert");
    const question = page.getByTestId("replace-document-dialog");
    await expect(question).toBeVisible();
    await expect(question).toContainText("Insert");
    await documentTabs.expectShownBehindDialog(page, "Insert");
    await page.getByTestId("replace-document-keep").click();
    await expect(question).toBeHidden();
    await documentTabs.expectOpen(page, ["Cover", "Insert"], "Insert");
    expect(await undoSteps(page)).toBe(1);

    await documentTabs.close(page, "Insert");
    await page.getByTestId("replace-document-discard").click();
    await expect(documentTabs.strip(page)).toHaveCount(0);
    expect(await undoSteps(page)).toBe(0);
  });

  test("an editor that holds one document asks before another takes its place: Cancel keeps it and its work, Discard opens the other @level:edge", async ({
    page,
  }) => {
    await openCanvas(page, {
      search: "?profile=embed-anonymous",
      answerReplacePrompts: false,
    });
    await open(page, "Cover");
    const cover = await shownId(page);
    await edit(page);

    await choose(page, "Insert");
    const question = page.getByTestId("replace-document-dialog");
    await expect(question).toBeVisible();
    await expect(page.getByTestId("replace-document-current")).toContainText(
      "Cover",
    );
    await expect(page.getByTestId("replace-document-next")).toContainText(
      "Insert",
    );
    await page.getByTestId("replace-document-keep").click();
    await expect(question).toBeHidden();
    expect(await shownId(page)).toBe(cover);
    expect(await undoSteps(page)).toBe(1);

    await choose(page, "Insert");
    await page.getByTestId("replace-document-discard").click();
    await expect.poll(() => shownId(page), { timeout: 60_000 }).not.toBe(cover);
    await expect(page.locator("[data-document-chip]")).toContainText("Insert");
    // It took Cover's place: there is no second tab, and nothing to undo.
    await expect(documentTabs.strip(page)).toHaveCount(0);
    expect(await undoSteps(page)).toBe(0);
  });

  test("a page that goes away with two documents' unsaved work offers both, and each comes back as its own tab @level:edge", async ({
    page,
  }) => {
    await both(page);
    const checkpoint = () =>
      page.evaluate(
        () =>
          (
            globalThis as unknown as {
              __saveState: { current(): { checkpointAt: number | null } };
            }
          ).__saveState.current().checkpointAt,
      );
    for (const name of ["Insert", "Cover"] as const) {
      await documentTabs.show(page, name);
      await edit(page);
      await expect
        .poll(checkpoint, { message: `${name} has a copy`, timeout: 30_000 })
        .not.toBeNull();
    }

    await openCanvas(page);
    for (let i = 0; i < 2; i++) {
      await expect(page.getByTestId("recovery-dialog")).toBeVisible({
        timeout: 30_000,
      });
      const body = await page.getByTestId("recovery-body").textContent();
      await page.getByTestId("recovery-restore").click();
      // The next question is about the other document.
      if (i === 0)
        await expect(page.getByTestId("recovery-body")).not.toHaveText(body!, {
          timeout: 30_000,
        });
    }
    await expect(page.getByTestId("recovery-dialog")).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(documentTabs.tabs(page)).toHaveCount(2);
    for (const name of ["Cover", "Insert"])
      await expect(documentTabs.tab(page, `${name} (recovered)`)).toBeVisible();
  });
});
