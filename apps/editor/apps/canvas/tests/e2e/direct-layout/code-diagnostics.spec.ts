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

// Code and diagnostics (Direct Layout 11.29), in the real editor at 200 %
// browser zoom: the web frame's HTML source, in the host's code editor.
// Its problems are buttons named by line and message; activating one puts
// the focus in the source with the problem's own text selected. A locked
// frame shows its source read-only: the same problem still reaches the
// same place, and typing there changes nothing.

import { expect, test, type Locator, type Page } from "@playwright/test";

import { matrix } from "../../drivers";
import { openCanvas } from "../../fidelity/canvas-driver";
import { buildRectAndPolygonIdml } from "../harness/build-min-idml";

const INSERT_WEB_FRAME = "media.paged.web.command.insertWebFrame";
const LOCK = "paged.object.lock";

/** A heading closed with the wrong tag on line 2. */
const SOURCE =
  "<article>\n  <h2>Fold guide</h3>\n  <p>Crease first.</p>\n</article>";

async function invoke(page: Page, id: string): Promise<void> {
  await page.evaluate(async (commandId) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          registries: {
            commands: { invoke: (id: string) => Promise<unknown> };
          };
        };
      }
    ).__canvas;
    await c.registries.commands.invoke(commandId);
  }, id);
}

/** The text the source's selection covers. */
const selectedText = (source: Locator) =>
  source.evaluate((el) => {
    const ta = el as HTMLTextAreaElement;
    return ta.value.slice(ta.selectionStart, ta.selectionEnd);
  });

test.describe("Code and diagnostics", () => {
  test.use(matrix.browserZoom(200));

  test("DL-11.29 — the problem on line 2, activated at 200 % zoom, focuses the wrong closing tag; read-only, the same place is reached and nothing is edited", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openCanvas(page);
    await page.setInputFiles('input[type="file"]', {
      name: "shapes.idml",
      mimeType: "application/vnd.adobe.indesign-idml-package",
      buffer: Buffer.from(buildRectAndPolygonIdml()),
    });
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (globalThis as unknown as { __canvas: { ready: boolean } })
                .__canvas.ready,
          ),
        { timeout: 30_000 },
      )
      .toBe(true);

    await invoke(page, INSERT_WEB_FRAME);
    const html = page.getByRole("textbox", { name: "Web frame HTML" });
    await expect(html).toBeVisible({ timeout: 10_000 });
    await html.fill(SOURCE);

    const problems = page
      .locator("[data-web-html]")
      .getByRole("group", { name: "Problems" });
    const wrongClose = problems.getByRole("button", {
      name: "Line 2: </h3> has no matching open tag",
    });

    await test.step("activating the problem selects </h3> in the source", async () => {
      await wrongClose.focus();
      await expect(wrongClose).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(html).toBeFocused();
      expect(await selectedText(html)).toBe("</h3>");
    });

    await test.step("locked, the source is read-only and the problem still reaches </h3>", async () => {
      await invoke(page, LOCK);
      await expect(html).toHaveAttribute("readonly", "");
      await expect(page.locator("[data-web-locked]")).toBeVisible();
      // Away from the place, then back through the problem.
      await html.evaluate((el) =>
        (el as HTMLTextAreaElement).setSelectionRange(0, 0),
      );
      await wrongClose.focus();
      await expect(wrongClose).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(html).toBeFocused();
      expect(await selectedText(html)).toBe("</h3>");
      // Typing over the selection changes nothing.
      await page.keyboard.type("h2>");
      await page.keyboard.press("Backspace");
      await expect(html).toHaveValue(SOURCE);
      expect(await selectedText(html)).toBe("</h3>");
    });
  });
});
