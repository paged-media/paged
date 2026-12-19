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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// F1 — a plugin's menu entries reach the host's menu bar.
//
// THE ROUND TRIP THIS PINS. `contribute.menu()` shipped in plugin-api
// 0.2.33 and the host wired `ShellRegistries.menus` through to bundles,
// but for a while nothing walked through the door: the contract existed,
// the host end was proven in isolation, and no loaded bundle called it.
// A door with a proof on one side only is indistinguishable from a door
// that does not open.
//
// FIVE bundles are consumers now: draw (72 entries), image (20), sheet
// (12), web (7) and data (7). paged.doc contributes exactly one and is
// NOT asserted here, because it is the single bundle the editor still
// consumes through a `link:` — it has never been published (its publish
// workflow fails ENEEDAUTH), so its version in a fresh checkout is
// whatever the sibling directory happens to hold.
//
// The per-plugin counts are floors, not equalities. A floor fails when a
// bundle's menu silently disappears — the regression that matters —
// without failing every time someone adds a verb.
//
// WHY THIS IS NOT A UNIT TEST. Every interesting way this breaks is a
// SEAM: the bundle's peer range excluding the host's contract version,
// the host handing bundles a registries object without `menus`, the SDK
// refusing an entry whose command is not declared, two copies of a
// type-only contract resolving to different types. None of those are
// visible from either side alone — only from a real bundle activating
// against a real host, which is exactly what a journey is.

import { test, expect } from "@playwright/test";

import { menus as menuBar } from "../../drivers";
import { Designer } from "../driver/designer";

interface MenuItemLite {
  path: string;
  command: string;
}

test.describe("journey · plugin menu contributions", () => {
  test("five bundles' verbs reach the menu bar @feat:plugin-platform.bundle-lifecycle @feat:plugin-platform.menu-contribution @feat:editor-shell.plugin-bundles @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    const menus = async (): Promise<MenuItemLite[]> =>
      page.evaluate(() => {
        const reg = (
          globalThis as unknown as {
            __canvas: {
              registries: { menus: { list: () => MenuItemLite[] } };
            };
          }
        ).__canvas.registries.menus;
        return reg.list().map((m) => ({ path: m.path, command: m.command }));
      });

    // Bundles load asynchronously, so poll rather than sample once.
    const FLOORS: [prefix: string, floor: number][] = [
      ["media.paged.draw.", 50],
      ["media.paged.image.", 15],
      ["media.paged.sheet.", 10],
      ["media.paged.web.", 6],
      ["media.paged.data.", 6],
    ];
    for (const [prefix, floor] of FLOORS) {
      await expect
        .poll(
          async () =>
            (await menus()).filter((m) => m.command.startsWith(prefix)).length,
          { timeout: 25_000 },
        )
        .toBeGreaterThanOrEqual(floor);
    }

    const all = await menus();
    const draw = all.filter((m) => m.command.startsWith("media.paged.draw."));
    const plugin = all.filter((m) => m.command.startsWith("media.paged."));

    // A directory of its own, beside the host's menus — not instead of
    // them. It carries the module's name, or the name of what the module
    // makes (Spreadsheets; Direct Layout 08.08).
    const MODULES = ["Draw", "Image", "Spreadsheets", "Web"];
    const tops = new Set(all.map((m) => m.path.split("/")[0]));
    for (const t of MODULES) {
      expect(tops, `${t} is a menu of its own`).toContain(t);
    }
    // The bar shows those directories in one place, Plugins, and the rows
    // in them.
    const directories = (await menuBar.list(page, ["Plugins"])).submenus;
    for (const t of MODULES) {
      expect(directories, `Plugins lists ${t}`).toContain(t);
    }
    await menuBar.reveal(page, ["Plugins", "Spreadsheets", "Add sheet"]);
    await menuBar.close(page);
    for (const hostMenu of ["File", "Edit", "View", "Object", "Window"]) {
      expect(tops, `the host's ${hostMenu} menu survives`).toContain(hostMenu);
    }

    // MERGING works: draw's insert verbs join the host's Object menu and
    // its select verbs join Edit, rather than minting more top levels.
    // This is the half that a "does a Draw menu exist" check would miss.
    const merged = draw.filter(
      (m) => m.path.startsWith("Object/") || m.path.startsWith("Edit/"),
    );
    expect(merged.length, "draw merges into host menus too").toBeGreaterThan(4);

    // Every contributed entry names a command the registry can actually
    // invoke. The SDK refuses an entry pointing at nothing, so this
    // catches the failure that refusal is protecting against — an item
    // that renders and then does nothing when clicked.
    const dead = await page.evaluate(
      (ids: string[]) => {
        const reg = (
          globalThis as unknown as {
            __canvas: {
              registries: { commands: { get: (id: string) => unknown } };
            };
          }
        ).__canvas.registries.commands;
        return ids.filter((id) => !reg.get(id));
      },
      plugin.map((m) => m.command),
    );
    expect(dead, `menu entries with no command: ${dead.join(", ")}`).toEqual(
      [],
    );

    // No two entries claim the same slot in the bar — across ALL
    // plugins, which is where a collision would actually happen.
    const paths = plugin.map((m) => m.path);
    expect(paths.length).toBe(new Set(paths).size);

    // Each plugin files its `Object ▸ Insert …` verb itself (the host's
    // courtesy copies are gone since B3b) — exactly one entry per
    // command, not two.
    for (const cmd of [
      "media.paged.web.command.insertWebFrame",
      "media.paged.sheet.command.importXlsx",
      "media.paged.data.command.defineBinding",
    ]) {
      const rows = all.filter((m) => m.command === cmd);
      expect(rows.length, `${cmd} appears once, not twice`).toBe(1);
    }
  });
});
