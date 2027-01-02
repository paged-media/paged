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

// One look for every panel (editor ADR 1251): text is 14 px, a label or a
// note 13 px, 12 px only in a badge; a heading is 14 px bold in sentence
// case; a field is 32 px high and stands at the panel's inset. Every
// registered panel is opened over a real document and measured.
// PANEL_LOOK_OUT=<folder> also writes a picture and the numbers of each
// panel; PANEL_LOOK_ONLY, _THEME, _WIDTH and _LOCALE choose what is shown.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type Locator, test, type Page } from "@playwright/test";

import { openCanvas, openPanel } from "../fidelity/canvas-driver";
import { loadFixture, generatedFixture } from "./harness/fixtures";
import { selectElements } from "./harness/gesture-kit";
import { measurePanel, type PanelLook } from "./harness/panel-look";

const OUT = process.env.PANEL_LOOK_OUT;
const WIDTH = Number(process.env.PANEL_LOOK_WIDTH ?? 1440);
const ONLY = process.env.PANEL_LOOK_ONLY?.split(",");
const SHARDS = 4;

test.use({
  viewport: { width: WIDTH, height: 1800 },
  colorScheme: process.env.PANEL_LOOK_THEME === "light" ? "light" : "dark",
  locale: process.env.PANEL_LOOK_LOCALE ?? "en-US",
});

/** The panels a user can open, in the registry's order. */
const panelsOf = (page: Page) =>
  page.evaluate(() => {
    const { panels, features } = (
      globalThis as unknown as {
        __canvas: {
          registries: {
            panels: {
              list: () => Array<{ id: string; devOnly?: boolean }>;
            };
            features: { allows: (kind: "panel", id: string) => boolean };
          };
        };
      }
    ).__canvas.registries;
    return panels
      .list()
      .filter(
        (p) =>
          !p.devOnly &&
          p.id !== "paged.canvas" &&
          features.allows("panel", p.id),
      )
      .map((p) => p.id);
  });

/** Opens a document through the editor's own file input. */
async function openFile(page: Page, file: string): Promise<void> {
  const ready = () =>
    page.evaluate(
      () =>
        (globalThis as unknown as { __canvas: { ready: boolean } }).__canvas
          .ready,
    );
  await page.evaluate(() => {
    (globalThis as unknown as { __canvas: { ready: boolean } }).__canvas.ready =
      false;
  });
  await page.setInputFiles('input[type="file"]', file);
  await expect.poll(ready, { timeout: 60_000 }).toBe(true);
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur?.(),
  );
}

/** A panel loads its parts late: wait until what it draws stops changing. */
async function settled(panel: Locator): Promise<void> {
  let last = "";
  let same = 0;
  for (let i = 0; i < 80 && same < 3; i++) {
    const now = await panel
      .evaluate((el) =>
        // A panel that is still arriving is not settled.
        el.querySelector("[data-panel-loading]")
          ? ""
          : `${el.innerHTML.length}:${el.textContent}`,
      )
      .catch(() => "");
    const empty = now === "" || /^\d+:\s*$/.test(now);
    same = now === last && (!empty || i > 40) ? same + 1 : 0;
    last = now;
    await panel.page().waitForTimeout(120);
  }
}

for (let shard = 0; shard < SHARDS; shard++) {
  test(`every panel keeps the one look (${shard + 1} of ${SHARDS})`, async ({
    page,
  }) => {
    test.setTimeout(8 * 60_000);
    await openCanvas(page);
    // The first load names a frame to select; the second opens the document
    // as a user does, so the panels that follow the open file show it.
    const file = generatedFixture("fieldwork-issue-04");
    const doc = await loadFixture(page, { label: "issue", absPath: file });
    const target = doc.firstTextFrame!;
    await openFile(page, file);
    await selectElements(page, [target]);
    const looks: Record<string, PanelLook | null> = {};
    if (OUT) mkdirSync(OUT, { recursive: true });
    const ids = (await panelsOf(page)).filter(
      (id, i) => (ONLY ? ONLY.includes(id) : true) && i % SHARDS === shard,
    );
    for (const id of ids) {
      await openPanel(page, id);
      const panel = page.locator(`[data-dl-id="${id}"][data-dl-content]`);
      await panel
        .waitFor({ state: "visible", timeout: 5_000 })
        .catch(() => undefined);
      await settled(panel);
      looks[id] = await measurePanel(page, id);
      if (OUT && looks[id]) {
        await panel.screenshot({ path: join(OUT, `${id}.png`) });
      }
    }
    if (OUT)
      writeFileSync(
        join(OUT, `look-${shard}.json`),
        JSON.stringify(looks, null, 1),
      );
    expect(Object.keys(looks)).toHaveLength(ids.length);
    // No list of exceptions: whatever is found here is mended in its panel.
    expect(
      Object.entries(looks).flatMap(([id, look]) =>
        (look?.findings ?? []).map(
          (f) => `${id}: ${f.rule} ${f.found} ×${f.count}, first "${f.sample}"`,
        ),
      ),
    ).toEqual([]);
  });
}
