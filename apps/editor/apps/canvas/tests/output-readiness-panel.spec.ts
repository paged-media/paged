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

// Output readiness panel behaviour (audit 17082026 B8/B9 — this panel
// was green via the panel-sweep mount smoke only). Every row is
// honest-or-live: the LIVE checks read the real W0.6 wire summaries
// (missing links off `LinkSummary.status`, fonts, CMYK working
// space), the bleed row is a declared seam. A document with broken
// links must FAIL the links check with the exact wire count, and the
// header X-4 verdict must be the AND of the live checks.

import { test, expect, type Page } from "@playwright/test";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { openCanvas, loadIdml, openPanel } from "./fidelity/canvas-driver";
import { Designer } from "./journey/driver/designer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = pathResolve(__dirname, "..", "..", "..");
// links-broken.idml ships placements whose link targets are missing —
// the real not-ready document.
const FIXTURE = `${REPO_ROOT}/corpus/idml/generated/links-broken.idml`;

/** Count missing links straight off the wire (the panel's own read). */
async function wireMissingLinks(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            collection: (n: string) => Promise<{ status: string }[]>;
          };
        };
      }
    ).__canvas;
    const links = await c.client.collection("links");
    return links.filter((l) => l.status === "missing").length;
  });
}

test.describe("Output readiness panel", () => {
  test("AC-READY-1 — broken links fail the live links check with the wire's count; the X-4 verdict reads Not ready @feat:editor-shell.panels.output-readiness @level:happy", async ({
    page,
  }) => {
    await openCanvas(page);
    await loadIdml(page, FIXTURE);
    await openPanel(page, "paged.output-readiness");
    await expect(page.locator("[data-output-readiness-panel]")).toBeVisible();

    // The fixture really is broken on the wire.
    const missing = await wireMissingLinks(page);
    expect(missing).toBeGreaterThan(0);

    // LIVE row: the links check runs and FAILS, detail = the exact
    // wire count.
    const linksRow = page.locator('[data-readiness-row="links"]');
    await expect(linksRow).toHaveAttribute("data-readiness-pass", "false");
    await expect(linksRow).toContainText(`${missing} missing`);

    // HONEST row: no engine accessor measures artwork at the bleed — a
    // visible seam, never a fabricated verdict, with Inspect to look.
    const bleedRow = page.locator('[data-readiness-row="bleed"]');
    await expect(bleedRow).toHaveAttribute("data-seam", "");
    await expect(bleedRow).toContainText("Inspect");

    // The X-4 verdict is the AND of the live checks — a failing links
    // check makes the document Not ready.
    await expect(page.locator('[data-status-pill="readiness-x4"]')).toHaveText(
      "Not ready",
    );
  });
});

// ED-16 — a placement made in the editor (bytes replaced into a frame, the
// way every showcase photo arrives) carries no `<Image EffectivePpi>`. The
// check used to count only KNOWN low-res placements, so a document whose
// every image was unmeasured read "Images ≥ 150 PPI: ok" and the X-4
// verdict went green on a check that never ran. The engine works the
// resolution out from the picture's pixels and its size now (engine ADR
// 1397); a picture whose pixels it does not know stays UNVERIFIED
// (cockpit-mode-inspectors.dom.test.tsx).
test.describe("Output readiness — a placement's resolution", () => {
  test("AC-READY-2 — an image placed in the editor has its PPI worked out, and one below the target fails the check @feat:editor-shell.panels.output-readiness @level:edge", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();
    const frame = await designer.drawRectangle({
      x0: 80,
      y0: 80,
      x1: 380,
      y1: 280,
    });
    expect(await designer.placeImageLink(frame), "placed a link").toBe(true);
    const replaced = await page.evaluate(async (elementId) => {
      const cv = new OffscreenCanvas(64, 48);
      const ctx = cv.getContext("2d")!;
      ctx.fillStyle = "#3060c0";
      ctx.fillRect(0, 0, 64, 48);
      const blob = await cv.convertToBlob({ type: "image/png" });
      const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: { mutate: (m: unknown) => Promise<{ kind: string }> };
          };
        }
      ).__canvas;
      return (
        await c.client.mutate({
          op: "replaceImageBytes",
          args: { elementId, bytes },
        })
      ).kind;
    }, frame);
    expect(replaced).toBe("mutationApplied");

    // On the wire: a resolved placement whose PPI is worked out, 64 pixels
    // over a frame several inches wide.
    await expect
      .poll(async () =>
        (await wireLinks(page))
          .filter((l) => l.status !== "missing")
          .map((l) => (l.effectivePpi ?? 0) > 0 && l.effectivePpi! < 150),
      )
      .toEqual([true]);

    await openPanel(page, "paged.output-readiness");
    const ppiRow = page.locator('[data-readiness-row="ppi"]');
    await expect(ppiRow).toHaveAttribute("data-readiness-pass", "false");
    await expect(ppiRow).toContainText("1 low-res");
    await expect(ppiRow).not.toContainText(/\bok\b/);
    // A failing check cannot make the document ready.
    await expect(
      page.locator('[data-status-pill="readiness-x4"]'),
    ).not.toHaveText("PDF/X-4 ready");
  });
});

async function wireLinks(
  page: Page,
): Promise<Array<{ status?: string; effectivePpi?: number | null }>> {
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            collection: (
              n: string,
            ) => Promise<
              Array<{ status?: string; effectivePpi?: number | null }>
            >;
          };
        };
      }
    ).__canvas;
    return c.client.collection("links");
  });
}
