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

// SDK Phase 3 — Paragraph panel acceptance.
//
// Mirrors the Character panel — declarative composition over the
// new ParagraphSpaceBefore / ParagraphSpaceAfter /
// ParagraphFirstLineIndent apply arms. Content-scope bindings.

import { test, expect } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { openSection } from "./e2e/harness/ui";
import { openCanvas, loadIdml, openPanel } from "./fidelity/canvas-driver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/geometry-groups.idml`;

test.describe("Phase 3 — Paragraph panel (declarative composition)", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadIdml(page, FIXTURE);
    await openPanel(page, "paged.paragraph");
  });

  test("AC-PARA-1 — Paragraph panel mounts with Indents and spacing open and the rules in their section @feat:editor-shell.panels.paragraph @level:smoke", async ({
    page,
  }) => {
    await expect(page.locator('[data-paragraph-panel="ready"]')).toBeVisible();
    await expect(
      page.locator(
        '[data-paragraph-panel="ready"] [data-section="Indents and spacing"] > [data-section-toggle]',
      ),
    ).toHaveAttribute("aria-expanded", "true");
    // W2.1 (2026-06-06): L/R indents, drop caps, hyphenation and keep
    // options flipped seam→live on protocol v28. "Align to baseline grid"
    // has no path on the wire, so Direct Layout (DL-D6, ADR 207 amended
    // 2026-12-17) omits it rather than showing a dead switch: no seam is
    // left.
    const seams = page.locator('[data-paragraph-panel="ready"] [data-seam]');
    await expect(seams).toHaveCount(0);
    await expect(
      page
        .locator('[data-paragraph-panel="ready"]')
        .getByText("Align to baseline grid"),
    ).toHaveCount(0);
    // The paragraph rules are live bespoke rows (whole-struct
    // `Value::ParagraphRule`), each with an on/off pill that clears to
    // null when toggled off, with the drop cap in a section of their own.
    await openSection(
      page,
      '[data-paragraph-panel="ready"]',
      "Rules and drop caps",
    );
    await expect(
      page.locator('[data-paragraph-panel="ready"] [data-rule-row]'),
    ).toHaveCount(2);
  });

  test("AC-PARA-2 — fields render em-dash placeholder when no content selection @feat:editor-shell.panels.paragraph @level:happy", async ({
    page,
  }) => {
    // W2.1: with the layout paths live, the mixed-control count grew
    // past the pre-flip 4 (alignment + L/R/1st indents + space ×2 +
    // drop caps ×2 all render the sentinel). Assert presence rather
    // than a brittle exact count. A low dock has the alignment in a menu
    // and the closed sections hide their fields: Indents and spacing,
    // open, shows its four.
    const mixed = page
      .locator('[data-paragraph-panel="ready"] [data-mixed]')
      .filter({ visible: true });
    await expect(mixed.first()).toBeVisible();
    expect(await mixed.count()).toBeGreaterThanOrEqual(4);
  });

  test("AC-PARA-4 — Keep options and Span columns open as collapsible sections with their v64 controls @feat:editor-shell.panels.paragraph @level:smoke", async ({
    page,
  }) => {
    const root = page.locator('[data-paragraph-panel="ready"]');
    for (const title of ["Keep options", "Span columns"]) {
      const toggle = root.locator(
        `[data-section="${title}"] > [data-section-toggle]`,
      );
      // Collapsed by default — the panel stays the gallery card's height.
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
    }
    const keep = root.locator('[data-section="Keep options"]');
    // (The mixed sentinel option is excluded: with no caret the selects
    // show "—".)
    // Keep with next is a line COUNT (a number field), not a switch.
    await expect(
      keep.locator(
        '.pg-field:has(> .pg-field-name:text-is("Keep with next")) input',
      ),
    ).toBeVisible();
    await expect(
      keep.locator('[data-check-row="Keep lines together"]'),
    ).toBeVisible();
    await expect(
      keep.locator('[data-check-row="All lines in paragraph"]'),
    ).toBeVisible();
    await expect(
      keep.locator(
        '.pg-field:has(> .pg-field-name:text-is("Start paragraph")) select option:not([value="__mixed__"])',
      ),
    ).toHaveCount(7);
    const span = root.locator('[data-section="Span columns"]');
    await expect(
      span.locator(
        '.pg-field:has(> .pg-field-name:text-is("Paragraph layout")) select option:not([value="__mixed__"])',
      ),
    ).toHaveCount(4);
    await expect(
      span.locator('.pg-field:has(> .pg-field-name:text-is("Columns")) select'),
    ).toBeVisible();
    // No caret yet: every v64 control is inert (no commit target).
    await expect(
      span.locator(
        '.pg-field:has(> .pg-field-name:text-is("Paragraph layout")) select',
      ),
    ).toBeDisabled();
  });
});
