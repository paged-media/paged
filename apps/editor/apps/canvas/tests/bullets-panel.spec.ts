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

// W2.4 (2026-06-06) — Bullets & Numbering panel acceptance. List
// type + bullet glyph + numbering format flipped seam→live on
// protocol v28's list-authoring text paths
// (`paragraphListType` / `paragraphBulletCharacter` /
// `paragraphNumberingFormat`, all `Value::Text`). The list-definition
// rows (List / Level / Restart / Position) were honest seams until
// Direct Layout PN-2h read them from the engine's numbering (ADR 207,
// amended 2026-12-18): no seam is left, so no Partial badge. The
// op-level round-trip is e2e/bullets-ops.spec.ts; this proves the live
// controls render.

import { test, expect } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { openCanvas, loadIdml, openPanel } from "./fidelity/canvas-driver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/text.idml`;
const NUMBERING_FIXTURE = `${REPO_ROOT}/corpus/idml/generated/numbering.idml`;

test.describe("W2.4 — Bullets & Numbering panel (live)", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadIdml(page, FIXTURE);
    await openPanel(page, "paged.bullets-numbering");
  });

  test("AC-BN-1 — panel mounts live, with no Partial badge, and its controls @feat:editor-shell.panels.bullets-numbering @level:smoke", async ({
    page,
  }) => {
    const root = page.locator('[data-bullets-panel="ready"]');
    await expect(root).toBeVisible();
    // Direct Layout PN-2h (ADR 207, amended 2026-12-18): the list rows read
    // the engine's numbering, so no seam is left and the Partial badge is
    // gone with them.
    await expect(root.locator("[data-panel-status]")).toHaveCount(0);
    await expect(root.locator("[data-seam]")).toHaveCount(0);
    // The current list above the proposed assignment (a draft: Numbers,
    // Bullets or None), then the named lists.
    await expect(root.locator("[data-current-list]")).toBeVisible();
    await expect(root.locator("[data-bullets-kinds]")).toBeVisible();
    await expect(root.locator("[data-list-definitions]")).toBeVisible();
  });
});

test.describe("W2.10 — Bullets & Numbering list definitions (live CRUD)", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadIdml(page, NUMBERING_FIXTURE);
    await openPanel(page, "paged.bullets-numbering");
  });

  test("AC-BN-LD-1 — the list-definitions manager renders the document's named lists", async ({
    page,
  }) => {
    const defs = page.locator('[data-list-definitions="ready"]');
    await expect(defs).toBeVisible();
    // The numbering fixture ships one named list (`Shared`).
    const rows = defs.locator("[data-list-def]");
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator("[data-list-def-name]")).toHaveText(
      "Shared",
    );
    // Continuity reads the fixture's ContinueNumbersAcrossStories=true.
    await expect(
      rows.first().locator("[data-list-def-continuity]"),
    ).toHaveAttribute("data-list-def-continuity", "continue");
  });

  test("AC-BN-LD-3 — continuity toggle flips and re-reads from the model @feat:editor-shell.panels.bullets-numbering @level:happy", async ({
    page,
  }) => {
    const row = page
      .locator('[data-list-definitions="ready"] [data-list-def]')
      .first();
    const continuity = row.locator("[data-list-def-continuity]");
    await expect(continuity).toHaveAttribute(
      "data-list-def-continuity",
      "continue",
    );
    // Named list options: the switch is a draft, Save writes it.
    await row.locator("[data-list-def-options]").click();
    await row.locator("[data-named-list-across-stories]").click();
    await row.locator('[data-cockpit-action="named-list-save"]').click();
    // The collection re-fetches after the editNumberingList mutation.
    await expect(continuity).toHaveAttribute(
      "data-list-def-continuity",
      "restart",
    );
  });
});
