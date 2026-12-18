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

// SDK Phase 5 — Gradients acceptance, in the Fill and stroke picker's
// Gradients tab (`paged.color`, Direct Layout 19.07; it was the Gradients
// panel, `paged.gradients`). The tab lists the DOCUMENT's gradients in the
// shell's one chooser, and a press lands the gradient on the destination:
// the selected frame's fill.

import { test, expect } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { openCanvas, loadIdml, openPanel } from "./fidelity/canvas-driver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/gradients.idml`;

test.describe("Phase 5 — Gradients", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
    await loadIdml(page, FIXTURE);
    await openPanel(page, "paged.color");
    await page.locator('[data-color-picker-tab-button="gradients"]').click();
  });

  // Coverage campaign P3 (Tier-1 depth): the tab's PRIMARY action driven
  // through the REAL chooser — not a mutate() that merely mirrors what the
  // press would do (the AC-SWATCH-2 shortcut this deliberately avoids).
  test("AC-GRAD-2 — the Gradients tab lists the DOCUMENT's gradients and a press lands frameFillColor on the selection @feat:color-swatches.gradients @feat:editor-shell.panels.color @level:happy", async ({
    page,
  }) => {
    const list = page.locator('[data-gradients-list="ready"]');
    await expect(list).toBeVisible();

    // The rows derive from the loaded document, not a canned list: the
    // gradients fixture ships real <Gradient> resources.
    const rows = list.locator('[data-chooser-option^="Gradient/"]');
    await expect(rows.first()).toBeVisible();
    const gradientIds = await rows.evaluateAll((rs) =>
      rs.map((r) => r.getAttribute("data-chooser-option")!),
    );
    expect(gradientIds.length).toBeGreaterThan(0);

    // Select a frame the way the app does (worker + React context), then
    // press the tab's row itself.
    const target = await page.evaluate(async () => {
      type DebugCanvas = {
        client: {
          executeScript(
            src: string,
          ): Promise<{ output: string[]; error: string | null }>;
          setElementSelection(ids: unknown[], mode: string): Promise<unknown[]>;
        };
        setElementSelection?(ids: unknown[]): void;
      };
      const dbg = (window as unknown as { __canvas?: DebugCanvas }).__canvas;
      if (!dbg?.client) throw new Error("__canvas client not available");
      const treeJson = await dbg.client
        .executeScript("paged.tree()")
        .then((r) => r.output[0] ?? "[]");
      type Node = {
        id?: { kind: string; id: string } | null;
        children?: Node[];
      };
      const walk = (nodes: Node[] | undefined): Node["id"] => {
        if (!nodes) return null;
        for (const n of nodes) {
          if (n.id && (n.id.kind === "rectangle" || n.id.kind === "textFrame"))
            return n.id;
          const found = walk(n.children);
          if (found) return found;
        }
        return null;
      };
      const target = walk(JSON.parse(treeJson) as Node[]);
      if (!target) throw new Error("gradients fixture has no selectable frame");
      const applied = await dbg.client.setElementSelection([target], "replace");
      dbg.setElementSelection?.(applied);
      return target;
    });

    const picked = gradientIds[0]!;
    await list.locator(`[data-chooser-option="${picked}"]`).click();

    // The write landed in the MODEL (elementProperties readback), not just
    // in the widget.
    await expect
      .poll(
        () =>
          page.evaluate(async (t) => {
            type DebugCanvas = {
              client: {
                elementProperties(id: unknown): Promise<{
                  entries: Array<{
                    path: string;
                    value: {
                      type: string;
                      value: string | number | null;
                    } | null;
                  }>;
                } | null>;
              };
            };
            const dbg = (window as unknown as { __canvas?: DebugCanvas })
              .__canvas;
            const props = await dbg?.client.elementProperties(t);
            return (
              props?.entries.find((e) => e.path === "frameFillColor")?.value
                ?.value ?? null
            );
          }, target),
        { timeout: 5_000 },
      )
      .toBe(picked);
  });
});
