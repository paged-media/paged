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

// What a host's profile leaves out, in the Direct Layout workspace: the
// brief's release check 4 (chapter 33: "an anonymous embed, a constrained
// template and the full workspace each exclude what they should from
// search, recents, keys and layouts") and 08.08's module directory (the
// full module set loaded in another order; a profile without Image). The
// hosts are the editor's own presets (`embed-anonymous`,
// `template-constrained`, profiles/presets.ts), booted with `?profile=`
// in one browser context, so the recent commands and the stored
// workspace one profile wrote are what the next one reads.

import { expect, test, type Locator, type Page } from "@playwright/test";

import { matrix, panels } from "../../../drivers";
import { openCanvas } from "../../../fidelity/canvas-driver";

// The iframe client as a module the host page imports: the dev server
// answers the source, the e2e build ships it under a fixed name
// (vite.config.ts).
const CONNECT_MODULE =
  process.env.PAGED_E2E_SERVER === "preview"
    ? "/e2e/connect.js"
    : "/src/embed/connect.ts";

/** The boot query of a host profile, in the Direct Layout workspace (a
 *  test build honours `?workspace=direct`, editor ADR 1251). */
function boot(profile: matrix.HostProfile): string {
  const query = matrix.bootSearch({ profile });
  return query ? `${query}&workspace=direct` : "?workspace=direct";
}

/** The panels the check opens in the full workspace, one per owner: the
 *  host's, the picture editor's (Image), the data sources' (Data), the
 *  vector tools' (Draw) and the assistant's (a feature, not a bundle). */
const PANEL = {
  host: "paged.layers",
  image: "media.paged.image.panel.adjustments",
  data: "media.paged.data.panel.workspace",
  draw: "media.paged.draw.panel.symbols",
  assistant: "paged.ai-assistant",
} as const;
type Owner = keyof typeof PANEL;
const OWNERS = Object.keys(PANEL) as Owner[];
const show = (owner: Owner) => `paged.panel.show.${PANEL[owner]}`;

/** What each host leaves out of the owners above. */
const LEAVES_OUT: Record<"full" | "anonymous" | "constrained", Owner[]> = {
  full: [],
  anonymous: ["image", "assistant"],
  constrained: ["draw", "data", "assistant"],
};

/** The bundles whose keys each host keeps, of those that bind keys. */
const KEYS_OF: Record<"full" | "anonymous" | "constrained", string[]> = {
  full: ["image", "draw", "slide", "sheet", "doc"],
  anonymous: ["draw", "slide", "sheet", "doc"],
  constrained: ["image"],
};
const KEYED = ["image", "draw", "slide", "sheet", "doc", "data"];

const RECENTS_KEY = "paged.palette.recents.v1";
const LAYOUT_KEY = "paged.layout.v2";

/** The Plugins menu's directory: its submenus, in order. Read from the
 *  menu itself, in the page or in an embed's frame (the menu drivers look
 *  for an open menu on the page, and a frame's menus are in the frame). */
async function directoryOf(root: Page | Locator): Promise<string[]> {
  await root
    .getByRole("menubar")
    .getByRole("menuitem", { name: "Plugins", exact: true })
    .click();
  const menu = root.getByRole("menu").first();
  await expect(menu).toBeVisible();
  const names = await menu
    .getByRole("menuitem", { expanded: false })
    .allInnerTexts();
  await menu.press("Escape");
  await expect(root.getByRole("menu")).toHaveCount(0);
  return names.map((n) => n.replace(/\s+/g, " ").trim());
}

/** The title the editor gives a command (the palette's row reads it). */
function titleOf(page: Page, id: string): Promise<string | null> {
  return page.evaluate((command) => {
    const r = (
      globalThis as unknown as {
        __canvas: {
          registries: {
            commands: { get(id: string): { title?: string } | undefined };
          };
        };
      }
    ).__canvas.registries;
    return r.commands.get(command)?.title ?? null;
  }, id);
}

/** Open the palette and search `query`: the rows it shows, by value (a
 *  command's id; `why <id>` for one that does not apply here) and route. */
async function search(
  page: Page,
  query: string,
): Promise<Array<{ value: string; route: string }>> {
  const input = page.locator("[cmdk-input]");
  if (!(await input.isVisible())) {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible();
  }
  await input.fill(query);
  // cmdk filters as the value changes; the list has rendered once the
  // input shows the query and a frame has passed.
  await expect(input).toHaveValue(query);
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => done(null))),
  );
  return page.locator("[cmdk-item]").evaluateAll((items) =>
    items.map((item) => ({
      value: item.getAttribute("data-value") ?? "",
      route:
        item.querySelector("[data-palette-route]")?.textContent?.trim() ?? "",
    })),
  );
}

async function closePalette(page: Page): Promise<void> {
  const input = page.locator("[cmdk-input]");
  if (await input.isVisible()) await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
}

/** The recent commands the palette offers on an empty search. */
async function recents(page: Page): Promise<string[]> {
  await search(page, "");
  const ids = await page
    .locator("[data-palette-recent]")
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute("data-palette-recent") ?? ""),
    );
  await closePalette(page);
  return ids;
}

/** The commands with a key that the editor offers, by owner. */
function keyedOwners(page: Page): Promise<string[]> {
  return page.evaluate((keyed) => {
    const r = (
      globalThis as unknown as {
        __canvas: {
          registries: {
            keybindings: { list(): Array<{ command: string }> };
            commands: { offered?(id: string): boolean };
          };
        };
      }
    ).__canvas.registries;
    const owners = new Set<string>();
    for (const b of r.keybindings.list()) {
      if (r.commands.offered?.(b.command) === false) continue;
      for (const m of keyed) {
        if (b.command.includes(`media.paged.${m}.`)) owners.add(m);
      }
    }
    return [...owners].sort();
  }, KEYED);
}

function stored(page: Page, key: string): Promise<string> {
  return page.evaluate((k) => localStorage.getItem(k) ?? "", key);
}

/** Every check of release check 4 on the host `host` boots as. */
async function expectHost(
  page: Page,
  host: "full" | "anonymous" | "constrained",
  titles: Record<Owner, string>,
): Promise<void> {
  const out = new Set(LEAVES_OUT[host]);
  const kept = OWNERS.filter((o) => !out.has(o));

  // Search: a panel the host keeps is found by its name; one it leaves
  // out is not, not even as a row that says why it does not apply.
  for (const owner of OWNERS) {
    const rows = await search(page, titles[owner]);
    const values = rows.map((r) => r.value);
    if (out.has(owner)) {
      expect(values, `${host}: search leaves out ${owner}`).not.toContain(
        show(owner),
      );
      expect(values).not.toContain(`why ${show(owner)}`);
    } else {
      expect(values, `${host}: search finds ${owner}`).toContain(show(owner));
    }
  }
  await closePalette(page);

  // Recents: the commands run in the full workspace stay stored; the
  // palette offers those the host has, in the order they were run.
  expect(await recents(page), `${host}: the recent commands`).toEqual(
    [...OWNERS]
      .reverse()
      .filter((o) => !out.has(o))
      .map(show),
  );
  const storedRecents = JSON.parse(await stored(page, RECENTS_KEY)) as string[];
  expect(storedRecents).toEqual([...OWNERS].reverse().map(show));

  // Keys: the bundles a host leaves out bind none, and a feature it turns
  // off answers none.
  expect(await keyedOwners(page), `${host}: the keys offered`).toEqual(
    [...KEYS_OF[host]].sort(),
  );

  // Layouts: the stored workspace still names every panel the full
  // workspace opened; the docks draw a tab for those the host has.
  const layout = await stored(page, LAYOUT_KEY);
  for (const owner of OWNERS) {
    expect(layout, `the stored workspace keeps ${owner}`).toContain(
      PANEL[owner],
    );
  }
  for (const owner of OWNERS) {
    await expect(
      panels.tab(page, titles[owner]),
      `${host}: ${owner}'s tab`,
    ).toHaveCount(kept.includes(owner) ? 1 : 0);
  }
}

test.describe("Direct Layout · profiles leave out what they should", () => {
  test("DL-RC4 — the anonymous embed, the constrained template and the full workspace each leave out what they should from search, the recent commands, the keys and the docks", async ({
    page,
  }) => {
    test.setTimeout(600_000);
    await openCanvas(page, { search: boot("full") });
    const titles = {} as Record<Owner, string>;
    for (const owner of OWNERS) {
      const title = await titleOf(page, show(owner));
      expect(title, `${owner}'s panel has a Show command`).toBeTruthy();
      titles[owner] = title!.replace(/^[^:]*:\s*/u, "");
    }
    // The full workspace: each panel shown from the palette, so each is a
    // recent command and a tab of the stored workspace.
    for (const owner of OWNERS) {
      await search(page, titles[owner]);
      await page.locator(`[cmdk-item][data-value="${show(owner)}"]`).click();
      await expect(page.locator("[cmdk-input]")).toBeHidden();
      await expect(panels.tab(page, titles[owner])).toHaveCount(1);
    }
    await expect
      .poll(() => stored(page, LAYOUT_KEY), { message: "the layout is stored" })
      .toContain(PANEL.assistant);
    await expectHost(page, "full", titles);

    for (const host of ["anonymous", "constrained"] as const) {
      await openCanvas(page, { search: boot(host) });
      await expectHost(page, host, titles);
    }
    // The constrained template is a filler's: template authoring is not
    // offered at all, in the full workspace it is.
    const authoring = "paged.template.makeTextEditable";
    const authoringTitle = (await titleOf(page, authoring)) ?? "";
    expect(authoringTitle).toBeTruthy();
    const rows = (await search(page, authoringTitle)).map((r) => r.value);
    expect(rows).not.toContain(authoring);
    expect(rows).not.toContain(`why ${authoring}`);
    await closePalette(page);

    // Back in the full workspace, everything is there again.
    await openCanvas(page, { search: boot("full") });
    await expectHost(page, "full", titles);
    const again = (await search(page, authoringTitle)).map((r) => r.value);
    expect(
      again.includes(authoring) || again.includes(`why ${authoring}`),
    ).toBe(true);
    await closePalette(page);
  });

  test("DL-08.08 — the module directory: loaded in another order, Slide Show and Design lead to Presentations; a profile without Image leaves it out of the directory and of search", async ({
    page,
  }) => {
    test.setTimeout(600_000);
    // The directory as the full workspace loads it: one entry a module.
    await openCanvas(page, { search: boot("full") });
    const directory = await directoryOf(page);
    expect(directory).toEqual(
      expect.arrayContaining([
        "Data",
        "Documents",
        "Draw",
        "Image",
        "PDF",
        "Presentations",
        "Spreadsheets",
        "Web",
      ]),
    );
    const order = await page.evaluate(() =>
      (
        globalThis as unknown as {
          __pluginBundles: { active(): string[] };
        }
      ).__pluginBundles.active(),
    );
    expect(order.length).toBeGreaterThanOrEqual(9);

    // The same modules, activated the other way round: a host's profile
    // names its bundles in its own order (the iframe embed, as a host
    // page would).
    const reversed = [...order].reverse();
    await page.route("**/__dl0808/host.html", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        headers: {
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "credentialless",
        },
        body: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>host</title></head><body style="margin:0"></body></html>',
      }),
    );
    await page.goto("/__dl0808/host.html");
    await page.evaluate(
      async ({ url, bundles }) => {
        const { connectEditor } = (await import(/* @vite-ignore */ url)) as {
          connectEditor(
            frame: HTMLIFrameElement,
            config: unknown,
          ): Promise<{ newDocument(w: number, h: number): Promise<unknown> }>;
        };
        const frame = document.createElement("iframe");
        frame.src = "/embed.html?workspace=direct";
        frame.style.cssText = "width:1400px;height:860px;border:0";
        document.body.append(frame);
        const editor = await connectEditor(frame, {
          profile: { extends: "full", bundles },
        });
        await editor.newDocument(612, 792);
      },
      { url: CONNECT_MODULE, bundles: reversed },
    );
    const body = page.frameLocator("iframe").locator("body");
    await expect(body.getByRole("menubar")).toBeVisible({ timeout: 120_000 });
    expect(await directoryOf(body)).toEqual(directory);
    const searchIn = async (query: string) => {
      const input = body.locator("[cmdk-input]");
      if (!(await input.isVisible())) {
        await body.press("ControlOrMeta+k");
        await expect(input).toBeVisible();
      }
      await input.fill(query);
      await expect(input).toHaveValue(query);
      return body
        .locator("[cmdk-item]")
        .evaluateAll((items) =>
          items.map(
            (item) =>
              `${(item.getAttribute("data-value") ?? "").replace(/^why /u, "")} @ ${
                item
                  .querySelector("[data-palette-route]")
                  ?.textContent?.trim() ?? ""
              }`,
          ),
        );
    };
    // The old menus' names find their commands where they are now: Slide
    // Show's in Presentations' Presenting section, Design's in Themes.
    const slide = "media.paged.slide.command";
    await expect
      .poll(() => searchIn("Slide Show"), { message: "Slide Show" })
      .toEqual(
        expect.arrayContaining([
          `${slide}.slideShowFromBeginning @ Plugins ▸ Presentations ▸ From Beginning`,
        ]),
      );
    await expect
      .poll(() => searchIn("Design"), { message: "Design" })
      .toEqual(
        expect.arrayContaining([
          `${slide}.design @ Plugins ▸ Presentations ▸ Themes`,
        ]),
      );

    // A profile without Image: no Image in the directory, none in search.
    await openCanvas(page, { search: boot("anonymous") });
    const without = await directoryOf(page);
    expect(without).not.toContain("Image");
    expect(without).toEqual(directory.filter((d) => d !== "Image"));
    const rows = await search(page, "Image");
    expect(
      rows.length,
      "search still finds the host's image commands",
    ).toBeGreaterThan(0);
    expect(
      rows.filter(
        (r) =>
          r.value.includes("media.paged.image.") ||
          r.route.startsWith("Plugins ▸ Image"),
      ),
    ).toEqual([]);
    await closePalette(page);
  });
});
