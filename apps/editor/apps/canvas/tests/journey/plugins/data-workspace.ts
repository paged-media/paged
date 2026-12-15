// The data workspace for the paged.data journeys (editor ADR 1245): one
// panel whose tabs are the six steps of data ADR 566. The journeys open it
// at a step, as the panel rail, the Data menu and a step's command do; each
// part of the former data panels shows under the step that does its work:
//
//   connect   the sources (import, relink)
//   records   the output scope, the query, the locale, the rows, the
//             catalogue, the provider note
//   bind      the binding inspector, the builders, the field mapping, the
//             bindings list, record templates, template fields
//   preview   the record scrubber, the data sets and variables
//   validate  the review list, the refresh and its review, outliers, the
//             change report, the row diff
//   publish   the output check, Data Merge, Repeat with data, the batch plan,
//             pagination
//
// The Bindings part's empty state (no query yet) shows under every step but
// connect and records; its status line and diagnostics under every step but
// connect.
import { expect, type Page } from "@playwright/test";

import { openPanel } from "../../fidelity/canvas-driver";

export const WORKSPACE_PANEL = "media.paged.data.panel.workspace";

export type DataStep =
  "connect" | "records" | "bind" | "preview" | "validate" | "publish";

/** Open the data workspace at `step` (its tab) and wait until it shows. */
export async function openDataStep(page: Page, step: DataStep): Promise<void> {
  await openPanel(page, WORKSPACE_PANEL);
  const tab = page.locator(`[data-data-workspace] [data-data-step="${step}"]`);
  await expect(tab).toBeVisible({ timeout: 10_000 });
  await tab.click();
  await expect(page.locator(`[data-data-workspace="${step}"]`)).toBeVisible({
    timeout: 10_000,
  });
}
