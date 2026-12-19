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

// Panel-gallery pass — the CONCEPT / PARTIAL panels (INDESIGN_PARITY.md:
// Table / Glyphs / Bullets & Numbering + Export Tagging; the Object
// Export Options concept became the live Asset Export panel, editor
// ADR 288, e2e/asset-export.spec.ts). Each one has since left the concept
// list for its own live coverage; Export tagging, the last, is checked
// here as what it is now.
//
// 2026-12-18: Export tagging is no longer a concept mock (ADR 207,
// amendment of 2026-12-17; Direct Layout 21.05). It reads the styles'
// mappings from the engine (the `exportTags` lookup) and writes the one an
// export reads, a paragraph style's PDF tag, as one undo step. Everything
// else is shown as stored, without controls. It is registered in
// development builds only, with the note saying so, and has no seams and
// no badge. Bullets & Numbering is live (bullets-panel.spec.ts).
//
// 2026-12-18: Glyphs left this list: Common characters has no seams
// (Direct Layout 17.08; glyphs-panel.spec.ts and the DOM tests).
//
// W2.4 (2026-06-06): Tabs flipped fully LIVE — its whole-list
// `paragraphTabStops` editor has no remaining seams, so it left this
// list and gained its own acceptance + op-sandwich coverage
// (tabs-panel.spec.ts / e2e/tabs-ops.spec.ts).
//
// W3.A2 (2026-06-06): the Table panel flipped fully LIVE against the
// v30 table surface (cell fill/insets/vert-justify/applied styles +
// table style + row-height/col-width + insert/delete row/column,
// driven by the table cell selection). It left this list and gained
// its own op-sandwich coverage (e2e/table-ops.spec.ts).

import { test, expect } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadViaFileInput,
  openCanvas,
  openPanel,
} from "./fidelity/canvas-driver";
import { undoOnce } from "./e2e/harness/objects";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/styles-cascade.idml`;

test.describe("Panel gallery — Export tagging (development only)", () => {
  // The panel reads the editor's open document: the fixture opens through
  // the file input, as a person opens it.
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadViaFileInput(page, FIXTURE);
  });

  test("AC-TAGGING-1 — Export tagging opens live: the development note, no badge or seams, the document's styles", async ({
    page,
  }) => {
    await openPanel(page, "paged.export-tagging");
    const root = page.locator('[data-export-tagging-panel="ready"]');
    await expect(root).toBeVisible();
    // Gated honestly: a note, not a concept badge or inert seams.
    await expect(root.locator("[data-export-tagging-gated]")).toBeVisible();
    await expect(root.locator("[data-panel-status]")).toHaveCount(0);
    await expect(root.locator("[data-seam]")).toHaveCount(0);
    // The document's paragraph styles, the placeholder style left out.
    const style = (id: string) =>
      root.locator(`[data-export-tagging-style="ParagraphStyle/${id}"]`);
    await expect(style("Title")).toHaveText(/^Title/);
    await expect(style("Body")).toHaveText(/^Body/);
    await expect(style("$ID/[No paragraph style]")).toHaveCount(0);
  });

  test("AC-CONCEPT-SCOPE — Export Tagging: a paragraph style's PDF tag is one undo step, the scope toggle swaps to character styles @feat:editor-shell.panels.bullets-numbering @feat:editor-shell.panels.export-tagging @feat:editor-shell.panels.table @feat:editor-shell.panels.tabs @level:happy", async ({
    page,
  }) => {
    await openPanel(page, "paged.export-tagging");
    const root = page.locator('[data-export-tagging-panel="ready"]');
    await root
      .locator('[data-export-tagging-style="ParagraphStyle/Title"]')
      .click();
    const selected = root.locator("[data-export-tagging-selected]");
    await expect(selected).toContainText(/^Title/);
    const pdf = selected.locator("[data-export-tagging-pdf]");
    const before = await pdf.inputValue();
    const pick = before === "H1" ? "H2" : "H1";
    await pdf.selectOption(pick);
    // Read back from the engine: the mapping, and what the PDF writes.
    await expect(pdf).toHaveValue(pick);
    await expect(selected.locator("[data-export-tagging-pdf-note]")).toHaveText(
      `Tagged PDF writes it as ${pick}.`,
    );
    await undoOnce(page);
    await expect(pdf).toHaveValue(before);

    // Character styles: shown as stored, no control.
    await root.locator('[data-scope="character"]').click();
    await expect(root.locator('[data-scope="character"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(root.locator("[data-export-tagging-pdf]")).toHaveCount(0);
  });
});
