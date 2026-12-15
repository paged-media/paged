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

// Journey: a refresh from data is ONE undo step, and the saved session
// follows it back.
//
//   · BIND + LOWER — import a CSV, bind `name` and `role` (the data
//     workspace's Bind fields step), Place on page (its Validate step): two
//     fields with the first record's values.
//   · CHANGE THE QUERY — the workspace's Choose records step saves a new SQL
//     for the bindings' query (q_all): a session change no document write
//     carries.
//   · REFRESH — under Validate, Refresh data, Review refresh and Apply (data
//     ADR 570): both fields take the new first record's values in ONE write.
//   · UNDO — one Edit ▸ Undo puts BOTH old values back.
//   · LABEL (engine protocol 69) — the refresh's write carried the document
//     label naming the session version with the new query; the undo takes
//     the label back to the version the Lower wrote, whose saved part still
//     holds the old query. (Before 69 the session part does not follow undo;
//     the label checks are skipped.)
//
// Gate: under REQUIRE_REAL_ENGINE=1 a data engine that does not boot FAILS the
// journey (data-engine-gate.ts); otherwise it skips and says why.

import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { Designer } from "../driver/designer";
import { skipWithoutEngine } from "./data-engine-gate";
import {
  dataFields,
  partText,
  reviewAndApply,
  sessionLabel,
} from "./data-engine";
import { openDataStep } from "./data-workspace";

const CSV_FIXTURE = pathResolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../e2e/harness/data-people.csv",
);
const CMD = {
  importData: "media.paged.data.command.importData",
  undo: "paged.editor.undo",
} as const;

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
        { timeout: 45_000 },
      )
      .toBe("ready");
  } catch {
    const got =
      (await status.getAttribute("data-status").catch(() => null)) ?? "unknown";
    skipWithoutEngine(
      got,
      `the refresh-undo journey needs the data engine to boot (engine status "${got}")`,
    );
  }
}

async function bind(page: Page, field: string): Promise<void> {
  await page.locator("[data-data-bind-field]").fill(field);
  await page.locator("[data-data-bind-add]").click();
  await expect(page.locator("[data-data-bind-msg]")).toContainText(
    "Variable binding",
  );
}

const values = async (page: Page) =>
  (await dataFields(page)).map((f) => f.value).sort();

test.describe("journey · paged.data refresh and undo", () => {
  test("a refresh is one undo step; undo restores the values and the session label @feat:data.plugin.bundle @feat:data.bind.engine @level:happy", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // ── 1. BIND + LOWER ───────────────────────────────────────────────────
    await importCsv(page, designer);
    await openDataStep(page, "bind");
    await expect(page.locator("[data-data-bind-author]")).toBeVisible({
      timeout: 10_000,
    });
    await bind(page, "name");
    await bind(page, "role");
    // Place on page is a Validate step action (editor ADR 1245).
    await openDataStep(page, "validate");
    await page.getByRole("button", { name: /^place on page$/i }).click();
    await expect
      .poll(() => values(page), { timeout: 20_000 })
      .toEqual(["Ada Lovelace", "Author"]);
    const lowered = await sessionLabel(page);
    expect(lowered, "the Lower write carried the session label").not.toBeNull();

    // ── 2. CHANGE THE QUERY — a session change, no document write ────────
    await designer.runCommand("media.paged.data.command.editQuery");
    await openDataStep(page, "records");
    await page
      .locator("[data-data-query-sql]")
      .fill("SELECT * FROM data_people WHERE name <> 'Ada Lovelace'");
    await page.locator("[data-data-query-id]").fill("q_all");
    await page.locator("[data-data-query-save]").click();
    await expect(page.locator("[data-data-query-saved]")).toContainText(
      "q_all",
      { timeout: 20_000 },
    );
    expect(await values(page), "saving a query writes nothing").toEqual([
      "Ada Lovelace",
      "Author",
    ]);
    expect(await sessionLabel(page)).toBe(lowered);

    // ── 3. REFRESH — both fields in one write ─────────────────────────────
    await openDataStep(page, "validate");
    await page.getByRole("button", { name: /refresh data/i }).click();
    await expect(page.getByText(/Data refreshed from sources/)).toBeVisible({
      timeout: 30_000,
    });
    await reviewAndApply(page);
    // Record 1 without Ada is the file's next row, Grace Hopper (plugin-data
    // canary.16, DATA-1: a scan of one table keeps its file order; it read
    // Alan Turing under the old stabilized sort). `values` sorts.
    await expect
      .poll(() => values(page), { timeout: 20_000 })
      .toEqual(["Engineer", "Grace Hopper"]);
    // The label is read from the document a moment after the values show.
    await expect
      .poll(() => sessionLabel(page), {
        message: "the refresh carried a new session label",
        timeout: 10_000,
      })
      .not.toBe(lowered);
    const refreshed = await sessionLabel(page);
    expect(
      await partText(page, `paged/media.paged.data/sessions/${refreshed}.json`),
    ).toContain("WHERE");

    // ── 4. UNDO — one step takes both values back ─────────────────────────
    await designer.runCommand(CMD.undo);
    await expect
      .poll(() => values(page), { timeout: 20_000 })
      .toEqual(["Ada Lovelace", "Author"]);
    // The label went back with the write: it names the version the Lower
    // wrote, whose part holds the query as it was.
    expect(await sessionLabel(page)).toBe(lowered);
    const before = await partText(
      page,
      `paged/media.paged.data/sessions/${lowered}.json`,
    );
    expect(before).not.toBeNull();
    expect(before).not.toContain("WHERE");
  });
});
