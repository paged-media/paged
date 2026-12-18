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

// The document's outline (audit 17082026 B8/B9). Direct Layout PN-2
// retired the Outline panel: `paged.outline` is a deprecated alias of the
// document map, whose Structure lens lists the same STRUCTURE: the
// Tier-3 resolver's heading anchors (style name "Heading N" → level) with
// their resolved page numbers, in reading order. Loaded through the real
// file-input flow because the lens reads `useDocument().handle` +
// `resolution` — the fidelity driver's direct `client.loadDocument`
// bypasses that React state.

import { test, expect, type Page } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  openCanvas,
  openPanel,
  loadViaFileInput,
} from "./fidelity/canvas-driver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
// navigation.idml carries two "Heading"-styled paragraphs —
// "Getting Started" and "Going Further" — the fixture's real
// document structure.
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/navigation.idml`;

/** Load via the React file-input flow so `useDocument().handle`
 *  populates (same idiom as cockpit-panels.spec). */
async function loadViaInput(page: Page, fixture: string): Promise<void> {
  await loadViaFileInput(page, fixture);
}

test.describe("Outline: the document map's Structure lens", () => {
  test("AC-OUTLINE-1 — the document's heading structure renders with resolved page numbers @feat:editor-shell.panels.outline @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await loadViaInput(page, FIXTURE);
    await openPanel(page, "paged.document-map");
    const map = page.locator('[data-panel-host="paged.document-map"]').first();
    await map.locator('[data-page-lens="structure"]').click();

    // The fixture's REAL headings render as Structure rows, in reading
    // order, each with its level and the folio of the resolver's page
    // beside it (Direct Layout 22.14).
    const rows = map.locator(
      '[data-lens-body="structure"] [data-lens-row^="heading:"]',
    );
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Getting Started");
    await expect(rows.nth(1)).toContainText("Going Further");
    await expect(rows.nth(0)).toContainText(/p\. \S+/);
    await expect(rows.nth(1)).toContainText(/p\. \S+/);
    await expect(rows.nth(0)).toHaveAttribute("data-heading-level", /^[1-6]$/);
    await expect(rows.nth(0)).toHaveAttribute(
      "aria-label",
      /^Level \d heading /,
    );
  });
});
