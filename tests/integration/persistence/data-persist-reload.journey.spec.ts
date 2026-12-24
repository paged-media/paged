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

// Journey: a paged.data session SURVIVES save and reopen.
//
// The data plugin keeps its sources, queries and bindings in a session. Since
// @paged-media/data 0.1.0-canary.10 (wave 4) the session is saved with the
// document as the plugin's `session` container part
// (paged/media.paged.data/session.json) and restored when a document opens.
// This journey drives that through the real editor:
//
//   · IMPORT + BIND — import a CSV under the data workspace's Connect source
//     step (editor ADR 1245; the engine boots), define a variable binding on
//     the `name` column under Bind fields, Place on page (Validate): a tagged
//     field with the first record's value lands in the document.
//   · SAVE — Save (.paged) through the real command; the will-save hook
//     writes the session part first, and the downloaded file carries it.
//   · REOPEN — File ▸ New (nothing of the document stays), then File ▸ Open
//     the saved file: Bind fields lists the binding again and Connect source
//     lists the source, with no re-import.
//   · REFRESH — Refresh data (Validate), then stepping the preview to record 2
//     (Preview variants) re-runs the query in the store (the restored CSV is
//     loaded into the store on first use) and writes the SAME field in place;
//     Place on page (Validate) again re-resolves it without placing a second
//     field.
//   · UNDO — Edit ▸ Undo puts the previous field value back; the session part
//     is container state and does not change with an undo that changes no
//     session.
//   · LABEL (engine protocol 69) — the Lower's write carried the document's
//     own label naming the session version it was made under; the saved file
//     holds that version as `sessions/<hash>.json`, and the reopened document
//     still names it. (Before 69 these checks are skipped.)
//
// Gate: under REQUIRE_REAL_ENGINE=1 a data engine that does not boot FAILS the
// journey (data-engine-gate.ts); otherwise it skips and says why.

import { readFileSync } from "node:fs";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import {
  readZipText,
  zipEntryNames,
} from "../../../apps/editor/apps/canvas/tests/e2e/harness/read-zip";
import { downloadPaged } from "../../../apps/editor/apps/canvas/tests/drivers/save";
import { Designer } from "../../../apps/editor/apps/canvas/tests/journey/driver/designer";
import { skipWithoutEngine } from "../../../apps/editor/apps/canvas/tests/journey/plugins/data-engine-gate";
import {
  dataFields as engineDataFields,
  sessionLabel,
} from "../../../apps/editor/apps/canvas/tests/journey/plugins/data-engine";
import { openDataStep } from "../../../apps/editor/apps/canvas/tests/journey/plugins/data-workspace";

const CSV_FIXTURE = pathResolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../apps/editor/apps/canvas/tests/e2e/harness/data-people.csv",
);

const SESSION_PART = "paged/media.paged.data/session.json";
const CMD = {
  importData: "media.paged.data.command.importData",
  undo: "paged.editor.undo",
  savePaged: "paged.file.savePaged",
  open: "paged.file.openIdml",
} as const;

interface Field {
  plugin: string;
  key: string;
  value: string | null;
}

/** This plugin's lowered fields (placeholder or text variable), freshly
 *  read from the engine. */
const dataFields = (page: Page): Promise<Field[]> => engineDataFields(page);

async function partText(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async (p) => {
    const paged = (
      globalThis as unknown as {
        __paged: { parts: { read(path: string): Promise<Uint8Array | null> } };
      }
    ).__paged;
    const b = await paged.parts.read(p);
    return b ? new TextDecoder().decode(b) : null;
  }, path);
}

async function importCsv(page: Page, designer: Designer): Promise<void> {
  await designer.runCommand(CMD.importData);
  await openDataStep(page, "connect");
  const importButton = page.locator("[data-data-import-csv]");
  await expect(importButton).toBeVisible({ timeout: 10_000 });
  const chooser = page.waitForEvent("filechooser");
  await importButton.click();
  await (await chooser).setFiles(CSV_FIXTURE);
  const status = page.locator("[data-status]").last();
  try {
    await expect
      .poll(
        async () =>
          (await status.getAttribute("data-status").catch(() => null)) ?? "?",
        {
          timeout: 45_000,
        },
      )
      .toBe("ready");
  } catch {
    const got =
      (await status.getAttribute("data-status").catch(() => null)) ?? "unknown";
    skipWithoutEngine(
      got,
      `the data-persist-reload journey needs the data engine to boot (engine status "${got}")`,
    );
  }
}

async function savePaged(designer: Designer, page: Page): Promise<Buffer> {
  const download = downloadPaged(
    page,
    () => designer.runCommand(CMD.savePaged),
    60_000,
  );
  return readFileSync(await (await download).path());
}

test.describe("journey · paged.data persistence", () => {
  test("import, bind, save, reload, refresh, undo: the data session comes back with the file @feat:data.plugin.bundle @feat:data.bind.authoring @level:happy", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // ── 1. IMPORT + BIND + LOWER ──────────────────────────────────────────
    await importCsv(page, designer);
    await openDataStep(page, "bind");
    await expect(page.locator("[data-data-bind-author]")).toBeVisible({
      timeout: 10_000,
    });
    await page.locator("[data-data-bind-field]").fill("name");
    await page.locator("[data-data-bind-add]").click();
    // The panel's words are sentence case since data ADR 566 (F-46): the
    // binding kinds are capitalised, and "Lower to document" is "Place on
    // page".
    await expect(page.locator("[data-data-bind-msg]")).toContainText(
      "Variable binding",
    );
    // Place on page is a Validate step action (editor ADR 1245).
    await openDataStep(page, "validate");
    await page.getByRole("button", { name: /^place on page$/i }).click();
    await expect
      .poll(async () => (await dataFields(page)).map((f) => f.value), {
        timeout: 20_000,
      })
      .toEqual(["Ada Lovelace"]);
    const key = (await dataFields(page))[0].key;
    const labelled = await sessionLabel(page);
    expect(labelled, "the Lower carried the session label").not.toBeNull();

    // ── 2. SAVE — the session part is in the file ─────────────────────────
    const saved = await savePaged(designer, page);
    expect(zipEntryNames(saved)).toContain(SESSION_PART);
    const part = JSON.parse(readZipText(saved, SESSION_PART) ?? "{}") as {
      v?: number;
      engine?: { bindings?: { id: string }[] };
      data?: { source: string }[];
    };
    expect(part.v).toBe(1);
    expect(part.engine?.bindings?.map((b) => b.id)).toEqual([key]);
    expect(part.data?.map((d) => d.source)).toEqual(["data_people"]);
    if (labelled) {
      // The labelled version travels with the file.
      expect(zipEntryNames(saved)).toContain(
        `paged/media.paged.data/sessions/${labelled}.json`,
      );
    }

    // ── 3. REOPEN — File ▸ New, then File ▸ Open the saved file ───────────
    await designer.newDocument();
    expect(
      await dataFields(page),
      "the new document has no data field",
    ).toEqual([]);
    await openDataStep(page, "bind");
    // The header carries a "Sync states" button between the label and the
    // list since the bundle's sync-state view; "None" is the empty list
    // (sentence case since data ADR 566).
    await expect(page.locator("[data-data-bindings]")).toContainText(
      /Bindings[\s\S]*None/,
    );
    const chooser = page.waitForEvent("filechooser", { timeout: 30_000 });
    const opening = designer.runCommand(CMD.open);
    await (
      await chooser
    ).setFiles({
      name: "data-persist-reload.paged",
      mimeType: "application/x-paged+zip",
      buffer: saved,
    });
    await opening;
    await expect
      .poll(async () => (await dataFields(page)).map((f) => f.value), {
        timeout: 30_000,
      })
      .toEqual(["Ada Lovelace"]);
    // Ask for Bind fields again: the workspace may have mounted afresh with
    // the reopened document, at another step.
    await openDataStep(page, "bind");
    await expect(page.locator("[data-data-bindings]")).toContainText(key, {
      timeout: 20_000,
    });
    await openDataStep(page, "connect");
    await expect(page.getByText(/data_people/).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.locator("[data-data-persistence]")).toHaveAttribute(
      "data-data-persistence",
      "saved",
    );
    if (labelled)
      expect(
        await sessionLabel(page),
        "the reopened document names the same version",
      ).toBe(labelled);

    // ── 4. REFRESH — step to record 2: the store re-runs the restored query ──
    await openDataStep(page, "validate");
    await page.getByRole("button", { name: /refresh data/i }).click();
    await expect(page.getByText(/Data refreshed from sources/)).toBeVisible({
      timeout: 30_000,
    });
    // The record scrubber's record number (data ADR 566), under Preview
    // variants, is the host's numeric field: Enter commits it.
    await openDataStep(page, "preview");
    const record = page
      .getByTestId("preview-stepper")
      .locator("[data-data-record-field] input");
    await record.fill("2");
    await record.press("Enter");
    await expect(page.getByTestId("preview-position")).toHaveText(
      "Record 2 of 3",
      { timeout: 20_000 },
    );
    // Data ADR 569: the record is drawn on a copy of the page; the document
    // keeps record 1 until Place this record writes record 2.
    await expect(page.locator("[data-data-preview-picture] img")).toBeVisible({
      timeout: 20_000,
    });
    expect((await dataFields(page)).map((f) => f.value)).toEqual([
      "Ada Lovelace",
    ]);
    await page.getByRole("button", { name: /^place this record$/i }).click();
    await expect
      .poll(async () => (await dataFields(page)).map((f) => f.value), {
        timeout: 30_000,
      })
      // A scan of one table defines its order, so record N is the file's
      // Nth row (plugin-data canary.16, DATA-1; as InDesign's Data Merge
      // numbers them): Ada, Grace, Alan. Before it, records were numbered in
      // a stabilized sort (Ada, Alan, Grace) and record 2 read Alan Turing.
      .toEqual(["Grace Hopper"]);
    // Place on page (Validate) re-resolves the same field (record 1); it
    // does not place a second.
    await openDataStep(page, "validate");
    await page.getByRole("button", { name: /^place on page$/i }).click();
    await expect
      .poll(async () => (await dataFields(page)).map((f) => f.value), {
        timeout: 20_000,
      })
      .toEqual(["Ada Lovelace"]);

    // ── 5. UNDO — the field write undoes; the session part does not ───────
    const partBefore = await partText(page, SESSION_PART);
    expect(
      partBefore,
      "the reopened document carries the session part",
    ).not.toBeNull();
    await designer.runCommand(CMD.undo);
    await expect
      .poll(async () => (await dataFields(page)).map((f) => f.value), {
        timeout: 20_000,
      })
      .toEqual(["Grace Hopper"]);
    expect(await partText(page, SESSION_PART)).toBe(partBefore);
  });
});
