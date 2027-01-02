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

// SOLO MODE — one plugin owns the whole application.
//
// WHY THE ASSERTIONS ARE SPREAD ACROSS SURFACES rather than checking one
// thing well: solo filters SIX independent surfaces, and a spec that
// asserted only "no Layout menu" would be satisfied by filtering ONE
// array while the other five rotted. Each assertion below maps to a
// distinct mechanism, so a regression in any one of them fails here.
//
// Two of these were written because the design review found the code
// would otherwise have shipped broken:
//
//   · THE BOOT ARTBOARD. The SDK synthesises
//     `when: state => handle && pageCount > 0` for EVERY plugin menu
//     entry, and nothing auto-creates a document. Without a boot
//     document, solo opens with all 72 Draw entries greyed — an app that
//     looks finished and does nothing. Asserting the menu is ENABLED is
//     the single most valuable line in this file.
//   · THE TOOL COMPOSITION. draw's 19 tools are all MODIFIERS on
//     existing paths; not one creates geometry. Pen, rectangle and
//     ellipse are the HOST's. An earlier draft of this spec asserted
//     "draw's tools + the four nav tools", which would have gone GREEN
//     on an illustration program you cannot draw in.

import { test, expect } from "@playwright/test";

import { workspace } from "../../drivers";
import { Designer } from "../driver/designer";

type Page = import("@playwright/test").Page;

const SOLO = "?solo=paged.draw";

interface Probe {
  pageCount: number;
  pageSize: [number, number] | null;
  topLevels: string[];
  drawMenuItems: number;
  toolIds: string[];
  panelIds: string[];
  paletteHasPageVerbs: boolean;
  switcher: number;
}

async function probe(page: Page): Promise<Probe> {
  const registries = await page.evaluate(() => {
    const g = globalThis as unknown as {
      __canvas: {
        handle?: { pageIds?: string[]; pageSizesPt?: [number, number][] };
        registries: {
          menus: { list: () => { path: string; command: string }[] };
          tools: { list: () => { id: string }[] };
          panels: { list: () => { id: string }[] };
          commands: { list: () => { id: string }[] };
        };
      };
    };
    const r = g.__canvas.registries;
    const menus = r.menus.list();
    return {
      pageCount: g.__canvas.handle?.pageIds?.length ?? 0,
      pageSize: g.__canvas.handle?.pageSizesPt?.[0] ?? null,
      topLevels: [...new Set(menus.map((m) => m.path.split("/")[0]))],
      drawMenuItems: menus.filter((m) =>
        m.command.startsWith("media.paged.draw."),
      ).length,
      toolIds: r.tools.list().map((t) => t.id),
      panelIds: r.panels.list().map((p) => p.id),
      paletteHasPageVerbs: r.commands
        .list()
        .some((c) => c.id === "paged.insert.newPage"),
    };
  });
  // The mode switcher (the Direct Layout header's workspace chooser): a
  // control offering one choice is not drawn.
  return { ...registries, switcher: await workspace.chooser(page).count() };
}

test.describe("journey · solo mode (paged.draw)", () => {
  test("boots as an illustration program: artboard, draw's verbs live, no DTP furniture @feat:editor-shell.solo-mode @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open({ search: SOLO });
    // No `newDocument()` — solo MUST already have one. That absence is
    // the assertion.
    await expect
      .poll(async () => (await probe(page)).pageCount, {
        timeout: 25_000,
      })
      .toBe(1);

    const p = await probe(page);

    // ── 1. THE BOOT ARTBOARD ──
    expect(p.pageSize!.map(Math.round), "one A4 board, landscape").toEqual([
      842, 595,
    ]);

    // ── 2. ITS OWN MENUS, AND THEY ARE LIVE ──
    const bar = page.locator('nav[aria-label="Main menu"]');
    await expect(bar.getByRole("menuitem")).toHaveText([
      "File",
      "Edit",
      "Object",
      "Path",
      "Type",
      "Select",
      "Effect",
      "View",
      "Window",
      "Help",
    ]);
    expect(p.drawMenuItems).toBeGreaterThan(50);
    // ENABLED, not merely rendered. A greyed menu is what a missing boot
    // document produces, and it looks identical to a working one in a
    // count-only assertion.
    await bar.getByRole("menuitem", { name: "Object", exact: true }).click();
    const boards = page.getByRole("menuitem", { name: "Artboards" });
    await expect(boards).toBeEnabled();
    await boards.click();
    await expect(
      page.getByRole("menuitem", { name: /^(Add|New) artboard/ }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    // ── 3. NOTHING OF A PUBLICATION ──
    for (const gone of ["Layout", "Data"])
      expect(p.topLevels, `${gone} menu is absent in solo`).not.toContain(gone);

    // ── 4. YOU CAN ACTUALLY DRAW ──
    // The host owns every geometry-creating tool; draw's 19 are all
    // modifiers. If this list ever shrinks to "draw's tools", the app
    // becomes an illustration program with nothing to illustrate with.
    for (const id of [
      "paged.tool.pen",
      "paged.tool.rectangle",
      "paged.tool.ellipse",
      "paged.tool.type",
    ]) {
      expect(
        p.toolIds,
        `${id} is present — solo must be able to draw`,
      ).toContain(id);
    }
    // …and the page-layout tools are not.
    for (const id of ["paged.tool.page", "paged.tool.gap", "paged.tool.note"]) {
      expect(p.toolIds, `${id} is DTP furniture`).not.toContain(id);
    }
    // Navigation is never taken away.
    for (const id of [
      "paged.tool.select",
      "paged.tool.hand",
      "paged.tool.zoom",
    ]) {
      expect(p.toolIds).toContain(id);
    }

    // ── 5. THE DTP PANELS ARE GONE ──
    for (const id of ["paged.pages", "paged.master-pages", "paged.stories"]) {
      expect(p.panelIds, `${id} is absent in solo`).not.toContain(id);
    }
    // …but not the boards, and what a drawing is finished with.
    for (const id of [
      "paged.artboards",
      "paged.object-export",
      "paged.export-center",
      "paged.preflight",
      "paged.separations",
    ]) {
      expect(p.panelIds, `${id} finishes a drawing`).toContain(id);
    }
    for (const id of ["paged.tool.mesh", "paged.tool.artboard"]) {
      expect(p.toolIds, `${id} is a drawing tool`).toContain(id);
    }
    expect(p.panelIds, "the layers panel is a drawing surface").toContain(
      "paged.layers",
    );

    // ── 6. NO MODE SWITCHER ──
    // One mode is registered, and a control offering one choice can do
    // nothing.
    expect(p.switcher).toBe(0);
  });

  // ── EVERY PROFILE ──────────────────────────────────────────────────
  //
  // Table-driven, and the table is the point: the profiles are NOT
  // one shape with many names. Their document sizes differ because their
  // applications differ — draw wants a square artboard, image a landscape
  // canvas, doc a LETTER PAGE (a word processor is page-shaped, and
  // giving it an artboard would be applying a template instead of asking
  // what the thing is), web keeps pages because its product IS pagination,
  // data begins with the choice of a template and so without a page, and
  // slide is a 16:9 slide. paged.sheet has no page at all:
  // worksheet.journey.spec.ts is its own.
  //
  // Each row asserts the identity that makes that profile itself, plus
  // the two invariants every profile must hold.
  const PROFILES: {
    name: string;
    /** Null: it begins with a choice, and has no page before it. */
    sizePt: [number, number] | null;
    ownPanel: string;
    menusPresent: string[];
    menusAbsent: string[];
  }[] = [
    {
      name: "paged.image",
      sizePt: [1600, 1200],
      ownPanel: "media.paged.image.panel.adjustments",
      menusPresent: ["Image", "File", "Edit"],
      menusAbsent: ["Layout", "Type", "Draw"],
    },
    {
      name: "paged.doc",
      // A word processor is PAGE-shaped. This row is the one that proves
      // the profiles are not a template.
      sizePt: [612, 792],
      ownPanel: "media.paged.doc.panel.outline",
      menusPresent: ["File", "Edit", "Type"],
      menusAbsent: ["Layout", "Draw", "Data"],
    },
    {
      name: "paged.web",
      // A4: the paper of a source that names none.
      sizePt: [595.27563, 841.8898],
      ownPanel: "media.paged.web.panel.source",
      // Its pages follow the source (web ADR 422): nothing to lay out.
      menusPresent: ["File", "Edit", "View"],
      menusAbsent: ["Web", "Layout", "Type", "Object"],
    },
    {
      name: "paged.data",
      sizePt: null,
      ownPanel: "media.paged.data.panel.workspace",
      // The pages are made, not laid out (data ADR 574).
      menusPresent: ["Data", "File", "Insert"],
      menusAbsent: ["Layout", "Draw", "Spreadsheets"],
    },
    {
      name: "paged.slide",
      // A slide: landscape 16:9 at PowerPoint's size (ADR 307).
      sizePt: [960, 540],
      ownPanel: "media.paged.slide.panel.slides",
      menusPresent: ["Presentations", "File", "Type", "Object"],
      menusAbsent: ["Layout", "Draw", "Data"],
    },
  ];

  for (const profile of PROFILES) {
    test(`${profile.name} boots as its own application @feat:editor-shell.solo-mode @level:happy`, async ({
      page,
    }) => {
      const designer = new Designer(page);
      await designer.open({ search: `?solo=${profile.name}` });
      if (profile.sizePt)
        await expect
          .poll(async () => (await probe(page)).pageCount, { timeout: 25_000 })
          .toBe(1);
      else
        await expect(
          page.locator('[data-application-start="choice"]'),
        ).toBeVisible({ timeout: 25_000 });
      const p = await probe(page);

      // Its OWN document shape — not a shared default.
      expect(p.pageSize, `${profile.name}'s document shape`).toEqual(
        profile.sizePt,
      );

      // Its own panel is mounted, which also proves the bundle activated.
      expect(p.panelIds, `${profile.name}'s own panel`).toContain(
        profile.ownPanel,
      );

      for (const m of profile.menusPresent) {
        expect(p.topLevels, `${profile.name} keeps ${m}`).toContain(m);
      }
      for (const m of profile.menusAbsent) {
        expect(p.topLevels, `${profile.name} drops ${m}`).not.toContain(m);
      }

      // TWO INVARIANTS EVERY PROFILE HOLDS.
      // 1. No switcher — each registers exactly one mode.
      expect(p.switcher).toBe(0);
      // 2. Only its OWN bundle loaded. A foreign plugin's panels leaking
      //    in would mean the bundle filter stopped filtering, and every
      //    other assertion here would still pass.
      const foreign = p.panelIds.filter(
        (id) =>
          id.startsWith("media.paged.") &&
          !id.startsWith(`media.${profile.name}.`),
      );
      expect(foreign, `only ${profile.name} is loaded`).toEqual([]);
    });
  }

  test("the ordinary editor is unchanged @feat:editor-shell.solo-mode @level:happy", async ({
    page,
  }) => {
    // The negative control, and the reason it matters: every filter in
    // solo defaults to identity. If one of them stopped defaulting, the
    // solo test above would still pass while the real product lost half
    // its chrome.
    const designer = new Designer(page);
    await designer.open();
    const p = await probe(page);

    expect(p.pageCount, "normal boot mints NO document").toBe(0);
    expect(p.switcher, "the six-mode switcher is present").toBe(1);
    for (const menu of ["Layout", "Type", "Object", "File"]) {
      expect(p.topLevels).toContain(menu);
    }
    expect(p.panelIds).toContain("paged.pages");
    expect(p.toolIds).toContain("paged.tool.page");
    // Far more surface than solo — the numbers are floors, not equalities,
    // so adding a panel does not fail this.
    expect(p.panelIds.length).toBeGreaterThan(60);
    expect(p.toolIds.length).toBeGreaterThan(50);
  });
});
