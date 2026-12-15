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

// Journey: paged.data RECORD-PREVIEW STEPPER + CHANGE-REPORT through the
// data workspace (editor ADR 1245) — the §9 "walk the records before a batch
// run" stepper and the §8 "what changed since last sync" diff.
//
// data.bind.preview-step — `resolve_at(binding, record)` evaluates the
// per-record kinds against records[record] instead of always row 0, committing
// through the SAME lower lanes a normal lower uses (so preview == output). The
// workspace's Preview variants step renders a prev/next/jump stepper ("N / M")
// bound to `session.recordCount` + `session.previewRecord`.
//
// data.bind.change-report — `diff_resolved(before, after)` fingerprints every
// binding's resolved content and reports per-binding changed/unchanged/added/
// removed (+ counts) WITHOUT driving the sync-state machine. The Validate
// step's "What changed?" button refreshes the data then renders the change
// list.
//
// This journey drives both surfaces THROUGH the workspace: import a CSV
// (Connect source), add a variable binding over "All rows of data_people"
// (Bind fields; it defines the query the stepper walks), refresh (Validate),
// step the preview across records (Preview variants) and assert the "N / M"
// position advances, then find outliers and run the change report (Validate)
// and assert it surfaces (the first diff reports the bindings as the
// baseline). the data engine boot is the unblocked gateway; this SKIPS with
// the engine status only if it does not boot.

import { expect, test, type Page } from "@playwright/test";

import { Designer } from "../driver/designer";

import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skipWithoutEngine } from "./data-engine-gate";
import { addBindingThroughPanel } from "./data-engine";
import { openDataStep } from "./data-workspace";

const CSV_FIXTURE = pathResolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../e2e/harness/data-people.csv",
);

const IMPORT_COMMAND = "media.paged.data.command.importData";

const invoke = (page: Page, id: string) =>
  page.evaluate(
    (c) =>
      (
        globalThis as unknown as {
          __canvas: {
            registries: {
              commands: { invoke: (i: string) => Promise<unknown> };
            };
          };
        }
      ).__canvas.registries.commands.invoke(c),
    id,
  );

async function importCsv(page: Page): Promise<boolean> {
  await invoke(page, IMPORT_COMMAND);
  await openDataStep(page, "connect");
  // data canary.6: the sources part imports through the shell.pickFile@1
  // door (programmatic input.click -> Playwright filechooser, the
  // doc.journey idiom); the raw <input> survives only in the SDK harness.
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
    return true;
  } catch {
    return false;
  }
}

test.describe("journey · paged.data preview stepper + change report", () => {
  test("a designer steps the record preview and reads the change report @feat:data.bind.preview-step @feat:data.bind.change-report @feat:data.plugin.bundle @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // ── 1. IMPORT — registers the source through the store. ──
    const ready = await importCsv(page);
    if (!ready) {
      const got =
        (await page
          .locator("[data-status]")
          .last()
          .getAttribute("data-status")
          .catch(() => null)) ?? "unknown";
      skipWithoutEngine(
        got,
        `preview stepper needs the data engine to boot (engine status "${got}"). It boots on the ` +
          "standard editor dev server; this skip only " +
          "fires if the package shipped no bin/data_js_bg.wasm.",
      );
    }
    await expect(page.getByText(/data_people/).first()).toBeVisible({
      timeout: 6_000,
    });

    // ── 2. WIRE — add a variable binding through the authoring row (it
    //    defines the all-rows query the stepper walks on first use), then
    //    refresh the data (a Validate step action) so the records are
    //    ingested (the stepper's "of N" bound). ──
    await openDataStep(page, "bind");
    await expect(page.locator("[data-data-bind-author]")).toBeVisible({
      timeout: 10_000,
    });
    await addBindingThroughPanel(page, "variable", "name");
    await openDataStep(page, "validate");
    await page.getByRole("button", { name: /refresh data/i }).click();
    await page.waitForTimeout(500);

    // ── 3. RECORD SCRUBBER (data ADR 566) — the fixture has 3 records. Jump
    //    to record 2 through the scrubber's record number (which reads `recordCount` for the
    //    of-N bound + resolves every binding against the chosen record), then
    //    assert the position label reflects the stepped-to record of the total.
    //    The scrubber is the Preview variants step's. ──
    await openDataStep(page, "preview");
    const stepper = page.locator('[data-testid="preview-stepper"]');
    await expect(stepper).toBeVisible();
    const position = page.locator('[data-testid="preview-position"]');

    // The record number is the host's numeric field: Enter commits.
    const jump = stepper.locator("[data-data-record-field] input");
    await jump.fill("2");
    await jump.press("Enter");
    // The fixture ingests 3 records → "Record 2 of 3". The scrubber resolved
    // every binding against record index 1 through the engine's resolve_at
    // lane.
    await expect(position).toHaveText("Record 2 of 3", { timeout: 8_000 });

    // Step back one with Previous (now enabled) → record 1.
    await stepper.locator('[data-data-scrub="previous"]').click();
    await expect(position).toHaveText("Record 1 of 3", { timeout: 6_000 });

    // Step forward with Next → record 2.
    await stepper.locator('[data-data-scrub="next"]').click();
    await expect(position).toHaveText("Record 2 of 3", { timeout: 6_000 });

    // ── 3b. OUTLIER FINDER (data ADR 566) — reading every bound field over
    //    the records writes nothing; the people fixture has no missing or
    //    unusually long name, so nothing stands out and Validate (the
    //    workspace's tab) is done. ──
    const undoLen = () =>
      page.evaluate(
        async () =>
          (
            await (
              globalThis as unknown as {
                __canvas: {
                  client: { undoLog(): Promise<{ undoLen: number }> };
                };
              }
            ).__canvas.client.undoLog()
          ).undoLen,
      );
    const before = await undoLen();
    await openDataStep(page, "validate");
    await page.locator("[data-data-outliers-scan]").click();
    await expect(page.locator("[data-data-outliers-none]")).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.locator('[data-data-step="validate"]')).toHaveAttribute(
      "data-state",
      "done",
    );
    expect(await undoLen()).toBe(before);

    // ── 4. CHANGE REPORT — "What changed?" refreshes the data then diffs every
    //    binding's resolved content vs the prior snapshot (still under
    //    Validate). The first report is the baseline (every wired binding
    //    reported as `added`); the workspace renders the rolled-up "changed
    //    since last sync" headline + entries. ──
    await page.getByRole("button", { name: /what changed/i }).click();
    const report = page.locator('[data-testid="change-report"]');
    await expect(report).toBeVisible({ timeout: 8_000 });
    await expect(report).toContainText(/changed since last sync/i);
    // The baseline diff reports the wired bindings as `added` entries (a
    // data-change-kind the panel tags) — proof the diff engine ran end to end.
    await expect(
      report.locator('[data-change-kind="added"]').first(),
    ).toBeVisible({
      timeout: 6_000,
    });
  });
});
