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

// The menus' release checks (the Direct Layout brief's chapter 33, RC1–RC5;
// editor ADR 1218 and 232 as amended 2026-12-17, ADR 1248), in a browser
// over the editor as it ships:
//
//   RC1  the offered command and panel ids: every row of the bar names a
//        command the editor has, every address a row had leads to a row
//        that is there, nothing on the bar the inventory does not list,
//        and the same ids in English and German and in every context but
//        one: an open slide deck adds its two rows to File ▸ Other formats
//        (`DECK_ROWS`), and nothing else;
//   RC2  every old path, searched, reveals its command where it is now,
//        and the reveal leaves the document, the toggles and the
//        selection as they were (a deck's rows with the deck open);
//   RC3  Shift+F10 builds the menu for the target it opens over (objects,
//        text, a page, a picture, a cell), and says why a row does not
//        apply;
//   RC5  the bar fits at 1280 × 720 in German, with enlarged text (125 %,
//        200 %) and in a narrow editor, nesting menus under More or Menu
//        before it clips, and keeps F10, the arrows, Escape, the submenus
//        and the way back to the caret.
//
// (RC4, the profiles' exclusions across search, recents, keys and saved
// layouts, is not here yet.)

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { browserGestures, type BrowserPage } from "@paged-media/test-kit";

import { documents, editorScope, matrix, menus } from "../../../drivers";
import { openCanvas } from "../../../fidelity/canvas-driver";
import { REPO_ROOT } from "../../harness/fixtures";
import { expectHistoryUnchanged } from "../../harness/history";
import { selectedIds } from "../../harness/gesture-kit";
import {
  SHELL,
  loadShellFixture,
  select,
  setCaret,
} from "../../harness/shell-surface";

const CANVAS = join(REPO_ROOT, "apps", "canvas");

/** The boot query for the Direct Layout workspace (a test build honours
 *  `?workspace=direct`, editor ADR 1251), with the matrix's choices. */
function boot(options: Parameters<typeof matrix.bootSearch>[0] = {}): string {
  const query = matrix.bootSearch(options);
  return query ? `${query}&workspace=direct` : "?workspace=direct";
}

interface Ids {
  commands: string[];
  panels: string[];
  routes: Array<{ address: string; command: string; seam: boolean }>;
}

/** The ids the editor offers now: its commands, its panels and the rows
 *  of the bar (a host feature can leave any of them out). */
function offered(page: Page): Promise<Ids> {
  return page.evaluate(() => {
    type Registry<T> = { list(): T[] };
    const r = (
      globalThis as unknown as {
        __canvas: {
          registries: {
            commands: Registry<{ id: string }> & {
              offered?(id: string): boolean;
              get(id: string): unknown;
            };
            panels: Registry<{ id: string }>;
            menus: Registry<{
              path: string;
              command: string;
              disabled?: boolean;
            }>;
            features: { allows(kind: string, id: string): boolean };
          };
        };
      }
    ).__canvas.registries;
    const isOffered = (id: string) => r.commands.offered?.(id) !== false;
    return {
      commands: r.commands
        .list()
        .map((c) => c.id)
        .filter(isOffered)
        .sort(),
      panels: r.panels
        .list()
        .map((p) => p.id)
        .filter((id) => r.features.allows("panel", id))
        .sort(),
      routes: r.menus
        .list()
        .filter(
          (m) => r.features.allows("menu", m.path) && isOffered(m.command),
        )
        .map((m) => ({
          address: m.path,
          command: m.command,
          seam: Boolean(m.disabled),
        }))
        .sort((a, b) => a.address.localeCompare(b.address)),
    };
  });
}

const json = (file: string) =>
  JSON.parse(readFileSync(join(CANVAS, file), "utf8")) as {
    features?: Array<{ id: string }>;
    deprecated?: Array<{ id: string; replacement?: string }>;
  };

/** The bar's own menus (shell chrome/menu/tree.ts CORE_MENUS); every
 *  other top-level address is a module's menu, folded into Plugins. */
const CORE_MENUS = [
  "File",
  "Edit",
  "Insert",
  "Object",
  "Type",
  "Layout",
  "View",
  "Plugins",
  "Window",
  "Help",
];

/** The rows whose old `menu:` ids are still deprecated, and the address
 *  each moved to. */
const DEPRECATED = (json("deprecated-menu-ids.json").deprecated ?? []).filter(
  (d) => d.id.startsWith("menu:") && d.replacement?.startsWith("menu:"),
);

/** The rows that moved: each old address and the address it moved to. The
 *  0.91 moves' ids left with 0.93 (PM-0013, amendment 2); their old paths
 *  are still found by search, so they stay in the check. */
const MOVED: Array<{ id: string; replacement?: string }> = [
  ...DEPRECATED,
  ...Object.entries(
    (
      JSON.parse(
        readFileSync(new URL("./moved-rows.json", import.meta.url), "utf8"),
      ) as { moved: Record<string, string> }
    ).moved,
  ).map(([from, to]) => ({
    id: `menu:${from}`,
    replacement:
      DEPRECATED.find((d) => d.id === `menu:${to}`)?.replacement ??
      `menu:${to}`,
  })),
];
const RC2_PART = 70;

/** The rows the inventory (feature-ids.json) does not list one by one:
 *  the families it lists by pattern. */
const inFamily = (r: { address: string; command: string }) =>
  (r.command.startsWith("paged.panel.show.") &&
    (r.address.startsWith("Window/") || r.address.startsWith("Plugins/"))) ||
  /^Object\/Effects\/[^/]+\/[^/]+$/.test(r.address) ||
  r.address.startsWith("Context/") ||
  r.command.startsWith("paged.workspace.choose.");

/** The rows an open slide deck adds to the bar: File ▸ Other formats ▸
 *  Export presentation… and Save as presentation template… are the deck's,
 *  on the menu while a deck is open and absent from a publication's (the
 *  brief's 08.01, slide's `output/commands.ts`). Every other row is there
 *  in every context. */
const DECK_ROWS: readonly string[] = [
  "File/Other formats/Export presentation…",
  "File/Other formats/Save as presentation template…",
];
const isDeckRow = (address: string) => DECK_ROWS.includes(address);
const DECK = join(CANVAS, "tests", "e2e", "harness", "slide-deck.pptx");

/** Open the harness's slide deck (the PowerPoint importer, as File ▸ Open
 *  does) and wait until the bar holds the deck's rows. */
async function openDeck(page: Page): Promise<void> {
  const bytes = [...readFileSync(DECK)];
  await page.evaluate(
    async ({ bytes, name }) => {
      const r = (
        globalThis as unknown as {
          __canvas: {
            registries: {
              importers: {
                resolve(name: string): {
                  import(f: {
                    name: string;
                    bytes: Uint8Array;
                    mimeType: string;
                  }): Promise<unknown>;
                } | null;
              };
            };
          };
        }
      ).__canvas.registries;
      await r.importers
        .resolve(name)!
        .import({ name, bytes: new Uint8Array(bytes), mimeType: "" });
    },
    { bytes, name: "slide-deck.pptx" },
  );
  await expect
    .poll(
      async () =>
        (await offered(page)).routes
          .map((r) => r.address)
          .filter(isDeckRow)
          .sort(),
      { timeout: 60_000 },
    )
    .toEqual([...DECK_ROWS].sort());
}

/**
 * RC2's reveal over the editor as it stands: each old path searched, its
 * command found where it is now and shown in the menu, the document, the
 * toggles and the selection left as they were, and nothing run.
 */
async function revealMoved(page: Page, moved: typeof MOVED): Promise<void> {
  const ids = await offered(page);
  const at = new Map(ids.routes.map((r) => [r.address, r.command]));
  // What a reveal must not change: the selection, the rows' checks (the
  // toggles) and the commands run.
  const state = () =>
    page.evaluate(async () => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            elementSelection?: Array<{ id: string }>;
            registries: {
              commands: {
                register(c: unknown): { dispose(): void };
                invoke(id: string): Promise<unknown>;
              };
              menus: {
                list(): Array<{ path: string; checked?: unknown }>;
              };
            };
          };
        }
      ).__canvas;
      const probe = c.registries.commands.register({
        id: "test.rc2.probeEditor",
        title: "probe",
        handler: (paged: unknown) => paged,
      });
      const editor = await c.registries.commands.invoke("test.rc2.probeEditor");
      probe.dispose();
      const checks = c.registries.menus
        .list()
        .filter((m) => typeof m.checked === "function")
        .map((m) => {
          try {
            return [m.path, (m.checked as (s: unknown) => unknown)(editor)];
          } catch {
            return [m.path, null];
          }
        });
      return JSON.stringify({
        selection: (c.elementSelection ?? []).map((e) => String(e.id)),
        checks,
      });
    });
  await page.evaluate(() => {
    const w = globalThis as unknown as {
      __rc2Invoked: string[];
      __canvas: {
        registries: {
          commands: {
            observe(
              fn: (e: { phase: string; invocation: { id: string } }) => void,
            ): unknown;
          };
        };
      };
    };
    w.__rc2Invoked = [];
    w.__canvas.registries.commands.observe((e) => {
      if (e.phase === "started") w.__rc2Invoked.push(e.invocation.id);
    });
  });
  const before = await state();
  const misses: string[] = [];
  await expectHistoryUnchanged(page, async () => {
    for (const d of moved) {
      const old = d.id.slice("menu:".length);
      const now = d.replacement!.slice("menu:".length);
      const command = at.get(now);
      if (!command) {
        misses.push(`${old}: ${now} is not on the bar`);
        continue;
      }
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.locator("[data-palette-footer]")).toBeVisible();
      await page.locator("[cmdk-input]").fill(old.split("/").join(" › "));
      // Found as a row to run, or as one that says why it does not
      // apply here (Go back with no view to go back to): both show it
      // in the menu.
      const row = page.locator(
        `[cmdk-item][data-value="${command}"], [cmdk-item][data-value="why ${command}"]`,
      );
      const found = await row
        .first()
        .waitFor({ state: "visible", timeout: 4_000 })
        .then(() => true)
        .catch(() => false);
      if (!found) {
        misses.push(`${old}: search does not find ${command}`);
        await page.keyboard.press("Escape");
        continue;
      }
      // A "why" row's Show in menu is clicked as a pointer would; the
      // keyboard reaches it too (Shift+Enter on the greyed row).
      const clicked = await row
        .first()
        .locator("[data-palette-show-in-menu]")
        .click({ force: true, timeout: 4_000 })
        .then(() => true)
        .catch(() => false);
      if (!clicked) {
        misses.push(`${old}: no Show in menu on ${command}`);
        await page.keyboard.press("Escape");
        continue;
      }
      const revealed = page.locator("[data-menu-revealed]");
      const shown = await expect(revealed)
        .toBeFocused({ timeout: 4_000 })
        .then(() => true)
        .catch(() => false);
      if (!shown) {
        misses.push(`${old}: Show in menu reveals no row for ${command}`);
      } else {
        // The row revealed runs the command (the bar marks only that
        // row), in the menu its new address names: a module's own menu
        // sits in Plugins; a narrow bar nests it under More or Menu.
        const first = now.split("/")[0]!;
        const top = CORE_MENUS.includes(first) ? first : "Plugins";
        const open = await page
          .locator('[data-menu-trigger][aria-expanded="true"]')
          .first()
          .getAttribute("data-menu-trigger", { timeout: 4_000 })
          .catch(() => null);
        if (open !== top && open !== "More" && open !== "Menu")
          misses.push(`${old}: ${open} is the menu open, not ${top}`);
      }
      await menus.close(page);
    }
  });
  expect(misses).toEqual([]);
  expect(await state()).toBe(before);
  // Nothing ran but the search's own door (Ctrl+K toggles the
  // palette) and this test's probe.
  const invoked = await page.evaluate(
    () => (globalThis as unknown as { __rc2Invoked: string[] }).__rc2Invoked,
  );
  expect(
    invoked.filter(
      (id) => id !== "paged.palette.toggle" && id !== "test.rc2.probeEditor",
    ),
  ).toEqual([]);
}

test.describe("the menus' release checks (chapter 33)", () => {
  test("DL-RC1 — the offered command and panel ids: no row lost, none added, the same in English and German and in every context", async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const inventory = new Set(
      (json("feature-ids.json").features ?? []).map((f) => f.id),
    );
    const moved = MOVED;
    expect(moved.length).toBeGreaterThan(100);

    const cells: Array<{ cell: string; ids: Ids }> = [];
    for (const locale of ["en-US", "de-AT"] as const) {
      await openCanvas(page, { search: boot({ locale }) });
      await loadShellFixture(page);
      await select(page, []);
      cells.push({
        cell: `${locale}, nothing selected`,
        ids: await offered(page),
      });
      await select(page, [SHELL.frame]);
      cells.push({ cell: `${locale}, a frame`, ids: await offered(page) });
      await select(page, [SHELL.group]);
      cells.push({ cell: `${locale}, a group`, ids: await offered(page) });
      await select(page, [SHELL.text]);
      await setCaret(page);
      cells.push({ cell: `${locale}, a text caret`, ids: await offered(page) });
    }

    // A family's row is addressed by its member's title in the editor's
    // language (Window ▸ Color ▸ Farbfelder, Window ▸ Workspace ▸
    // Gestaltung): compared by its command, as the inventory lists it.
    const [first] = cells;
    for (const { cell, ids } of cells) {
      // What is offered is the host's; a language or a context changes
      // what applies and how it reads, never what is there.
      expect(ids.commands, `commands: ${cell}`).toEqual(first!.ids.commands);
      expect(ids.panels, `panels: ${cell}`).toEqual(first!.ids.panels);
      expect(
        ids.routes.map((r) => r.command).sort(),
        `the rows' commands: ${cell}`,
      ).toEqual(first!.ids.routes.map((r) => r.command).sort());
      expect(
        ids.routes.filter((r) => !inFamily(r)).map((r) => r.address),
        `rows: ${cell}`,
      ).toEqual(
        first!.ids.routes.filter((r) => !inFamily(r)).map((r) => r.address),
      );
    }

    // The deck's rows are not on a publication's bar, in any of its
    // contexts.
    for (const { cell, ids } of cells)
      expect(
        ids.routes.map((r) => r.address).filter(isDeckRow),
        `the deck's rows: ${cell}`,
      ).toEqual([]);
    // An open deck adds them, and changes nothing else that is offered.
    await openCanvas(page, { search: boot() });
    await openDeck(page);
    const deck = await offered(page);
    expect(deck.commands, "commands: a slide deck").toEqual(
      first!.ids.commands,
    );
    expect(deck.panels, "panels: a slide deck").toEqual(first!.ids.panels);
    expect(
      deck.routes
        .filter((r) => !inFamily(r) && !isDeckRow(r.address))
        .map((r) => r.address),
      "rows: a slide deck",
    ).toEqual(
      first!.ids.routes.filter((r) => !inFamily(r)).map((r) => r.address),
    );
    const deckAt = new Map(deck.routes.map((r) => [r.address, r.command]));

    const { ids } = first!;
    const commands = new Set(ids.commands);
    const at = new Map(ids.routes.map((r) => [r.address, r.command]));
    // Every row names a command the editor has (a seam is greyed by design).
    expect(
      ids.routes
        .filter((r) => !r.seam && !commands.has(r.command))
        .map((r) => `${r.address} → ${r.command}`),
      "rows whose command is not there",
    ).toEqual([]);
    // No accidental addition: every row is in the inventory, one by one or
    // as a family member (the deck's rows too).
    expect(
      [...ids.routes, ...deck.routes.filter((r) => isDeckRow(r.address))]
        .filter((r) => !inventory.has(`menu:${r.address}`) && !inFamily(r))
        .map((r) => r.address),
      "rows the inventory does not list",
    ).toEqual([]);
    // No lost id: every address a row had leads to a row that is there; a
    // deck's row is there with the deck open.
    expect(
      moved
        .filter((d) => {
          const now = d.replacement!.slice("menu:".length);
          return !(isDeckRow(now) ? deckAt : at).has(now);
        })
        .map((d) => `${d.id} → ${d.replacement}`),
      "moved rows whose new address is not on the bar",
    ).toEqual([]);
    // Every panel is one search away: Window ▸ Find panel… is on the bar.
    expect(at.get("Window/Find panel…") ?? at.get("Window/All panels…")).toBe(
      "paged.workspace.allPanels",
    );

    // A restricted host offers a subset: nothing the full editor lacks
    // but the chooser rows of its own workspaces (Window ▸ Workspace).
    await openCanvas(page, { search: boot({ profile: "restricted" }) });
    const restricted = await offered(page);
    expect(
      restricted.commands.filter(
        (c) => !commands.has(c) && !c.startsWith("paged.workspace.choose."),
      ),
      "commands only the restricted host has",
    ).toEqual([]);
    expect(
      restricted.panels.filter((p) => !ids.panels.includes(p)),
      "panels only the restricted host has",
    ).toEqual([]);
  });

  // Every moved row, in parts of RC2_PART: each its own test, so one slow
  // part does not take the others' time, and the parts run side by side.
  test.describe("RC2", () => {
    test.describe.configure({ mode: "parallel" });
    for (let from = 0; from < MOVED.length; from += RC2_PART) {
      const moved = MOVED.slice(from, from + RC2_PART);
      test(`DL-RC2 — old paths ${from + 1}–${from + moved.length} of ${MOVED.length}, searched, reveal their command where it is now; the document, the toggles and the selection stay as they were`, async ({
        page,
      }) => {
        test.setTimeout(900_000);
        await openCanvas(page, { search: boot() });
        await loadShellFixture(page);
        await select(page, [SHELL.frame]);
        // The deck's rows are on the bar while a deck is open: the rest are
        // revealed over the publication, then those with the deck open.
        const deckMoved = moved.filter((d) =>
          isDeckRow(d.replacement!.slice("menu:".length)),
        );
        await revealMoved(
          page,
          moved.filter((d) => !deckMoved.includes(d)),
        );
        if (deckMoved.length > 0) {
          await openDeck(page);
          await revealMoved(page, deckMoved);
        }
      });
    }
  });

  test("DL-RC3 — Shift+F10 builds the menu for the target it opens over, and a row that does not apply says why", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openCanvas(page, { search: boot() });
    await loadShellFixture(page);
    const menu = page.getByTestId("canvas-context-menu");
    const viewport = page.locator('[data-canvas-surface="viewport"]');
    const open = async () => {
      await page.keyboard.press("Shift+F10");
      await expect(menu).toBeVisible();
    };
    const close = async () => {
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    };
    const row = (command: string) =>
      menu.locator(`[data-command="${command}"]`);
    // Every greyed row of an open menu says why (ADR 1218).
    const greyedWithoutReason = () =>
      menu
        .locator("[data-command][data-disabled]:not([data-why])")
        .evaluateAll((els) => els.map((e) => e.getAttribute("data-command")));

    // The selected objects: their verbs and Delete with the count.
    await select(page, [SHELL.frame]);
    await viewport.focus();
    await open();
    await expect(row("paged.object.delete")).toHaveText(/^Delete object/);
    await expect(row("paged.verb.inspect")).toHaveCount(1);
    expect(await greyedWithoutReason()).toEqual([]);
    await close();
    await select(page, [SHELL.frame, SHELL.poly]);
    await viewport.focus();
    await open();
    await expect(row("paged.object.delete")).toHaveText(/^Delete 2 objects/);
    await close();

    // Text: the menu is rebuilt for the caret: clipboard and type rows, no
    // object verbs, opened below the caret; Comment on this text… needs a
    // range, so with a caret it is greyed and says why.
    await select(page, [SHELL.text]);
    await setCaret(page);
    await viewport.focus();
    await open();
    await expect(row("paged.edit.copy")).toHaveCount(1);
    await expect(row("paged.object.delete")).toHaveCount(0);
    await expect(row("paged.verb.inspect")).toHaveCount(0);
    await expect(row("paged.comments.commentOnText")).toHaveAttribute(
      "data-why",
      /.+/,
    );
    expect(await greyedWithoutReason()).toEqual([]);
    const caret = await page.locator("[data-text-caret]").first().boundingBox();
    const box = await menu.boundingBox();
    if (caret && box) {
      // Opened at the caret: its top at the caret's line (the menu anchors
      // to the line box's foot, which the drawn caret runs past), never
      // above the caret, nor away from it.
      expect(box.y).toBeGreaterThanOrEqual(caret.y);
      expect(box.y).toBeLessThanOrEqual(caret.y + caret.height + 24);
      expect(Math.abs(box.x - caret.x)).toBeLessThan(48);
    }
    await close();

    // A page with nothing selected: the page's rows, nothing that edits
    // objects.
    await select(page, []);
    await viewport.focus();
    await open();
    await expect(row("paged.object.delete")).toHaveCount(0);
    await expect(row("paged.edit.cut")).toHaveCount(0);
    await expect(
      menu.locator('[data-command="paged.file.publicationSetup"]'),
    ).toHaveCount(1);
    await close();
    expect(await selectedIds(page)).toEqual([]);

    // A placed picture and a table cell, on the reference issue when the
    // corpus has it.
    const fieldwork = documents.path(documents.FIELDWORK);
    if (!existsSync(fieldwork)) return;
    await documents.open(page, documents.FIELDWORK);
    const { picture } = documents.FIELDWORK;
    const [x, y, w, h] = picture.box;
    await browserGestures(page as unknown as BrowserPage)
      .click({ page: picture.page - 1, at: [x + w / 2, y + h / 2] })
      .settle();
    await viewport.focus();
    await open();
    await expect(row("paged.object.delete")).toHaveText(/^Delete frame/);
    await expect(row("paged.object.lock")).toHaveText(/^Lock frame/);
    await close();
  });
});

/** The bar's zone clips nothing: every menu is on the bar, or nested
 *  whole under More or Menu. */
async function expectBarFits(target: Page | ReturnType<typeof editorScope>) {
  const scope = "page" in target ? target : editorScope(target);
  const root = scope.root as Page | Locator;
  const zone = root.locator("[data-menubar-scroll]").first();
  await expect(zone).toBeVisible();
  await expect
    .poll(() => zone.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  // And nothing of the header covers a trigger: each is the topmost
  // element at its centre.
  await expect
    .poll(() =>
      zone.evaluate((el) =>
        [...el.querySelectorAll("[data-menu-trigger]")]
          .filter((t) => {
            const r = t.getBoundingClientRect();
            const top = document.elementFromPoint(
              r.x + r.width / 2,
              r.y + r.height / 2,
            );
            return !top || !t.contains(top);
          })
          .map((t) => t.getAttribute("data-menu-trigger")),
      ),
    )
    .toEqual([]);
}

test.describe("RC5 — the bar fits and keeps its keys", () => {
  for (const cell of [
    {
      id: "1280 × 720 in German",
      options: matrix.compose(
        matrix.viewport("1280x720"),
        matrix.locale("de-AT"),
      ),
      locale: "de-AT",
      caret: true,
    },
    {
      id: "enlarged text (125 %) in German",
      options: matrix.compose(
        matrix.browserZoom(125, "1280x720"),
        matrix.locale("de-AT"),
      ),
      locale: "de-AT",
      caret: true,
    },
    {
      // 640 × 360 CSS pixels: every menu nests under Menu, and the docks
      // become drawers so the canvas keeps its floor (ADR 1208, amendment
      // of 2026-12-18), with a caret to go back to.
      id: "enlarged text (200 %) in German",
      options: matrix.compose(
        matrix.browserZoom(200, "1280x720"),
        matrix.locale("de-AT"),
      ),
      locale: "de-AT",
      caret: true,
    },
    {
      // An editor as narrow as an embed beside other content.
      id: "a narrow editor (900 × 720) in German",
      options: matrix.compose(
        { viewport: { width: 900, height: 720 } },
        matrix.locale("de-AT"),
      ),
      locale: "de-AT",
      caret: false,
    },
  ] as const) {
    test.describe(cell.id, () => {
      test.use(cell.options);
      test(`DL-RC5 — ${cell.id}: no menu clipped; F10, the arrows, a submenu and Escape${cell.caret ? "; back to the caret" : ""}`, async ({
        page,
      }) => {
        test.setTimeout(180_000);
        await openCanvas(page, { search: boot() });
        if (cell.caret) await loadShellFixture(page);
        const scope = editorScope(page, { locale: cell.locale });
        await expectBarFits(scope);
        const bar = menus.bar(scope);
        const triggers = bar.locator("[data-menu-trigger]");
        // Every core menu is on the bar or nested under More / Menu.
        const onBar = await triggers.evaluateAll((els) =>
          els.map((e) => e.getAttribute("data-menu-trigger")),
        );
        const nested = onBar.includes("More") || onBar.includes("Menu");
        if (!nested)
          expect(onBar.slice(0, 3)).toEqual(["File", "Edit", "Insert"]);
        else expect(onBar.length).toBeLessThanOrEqual(8);

        // F10 enters the bar; ArrowRight walks it; ArrowDown opens a menu.
        await page.locator('[data-canvas-surface="viewport"]').focus();
        await page.keyboard.press("F10");
        await expect(triggers.first()).toBeFocused();
        if (onBar.length > 1) {
          await page.keyboard.press("ArrowRight");
          await expect(triggers.nth(1)).toBeFocused();
          await page.keyboard.press("ArrowLeft");
        }
        await expect(triggers.first()).toBeFocused();
        await page.keyboard.press("ArrowDown");
        const opened = page.getByRole("menu");
        await expect(opened.first()).toBeVisible();
        // A submenu takes the focus with ArrowRight and gives it back
        // with ArrowLeft (File ▸ Open by format, or Menu ▸ File).
        const sub = opened.first().locator("[data-menu-submenu]").first();
        await sub.focus();
        await page.keyboard.press("ArrowRight");
        await expect(opened).toHaveCount(2);
        await page.keyboard.press("ArrowLeft");
        await expect(opened).toHaveCount(1);
        await expect(sub).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(opened).toHaveCount(0);
        if (!cell.caret) return;

        // A menu opened with the pointer while a caret is in the text gives
        // the focus back to the text.
        await select(page, [SHELL.text]);
        await setCaret(page);
        const text = page.locator('textarea[data-canvas-surface="text"]');
        await text.focus();
        await triggers.first().click();
        await expect(opened.first()).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(opened).toHaveCount(0);
        await expect(text).toBeFocused();
      });
    });
  }
});
