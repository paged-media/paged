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

// Styleguide — cockpit chrome token discipline + typography.
//
// The publishing cockpit's chrome surfaces (tool rail, panel rail,
// context toolbar, mode switcher, right-dock tabs) are the brand's
// permanent frame. Design-system rule: chrome NEVER hardcodes a hex /
// rgb() colour inline — every chrome colour resolves a `var(--chrome-*
// / --pg-* / --status-* / --selected-* / --hover / --overlay-*)` token,
// so a single theme edit re-skins the whole frame. Swatch / ink CONTENT
// colours (the literal paint a colour chip shows) are the one exception
// and live in panels, not chrome.
//
// This archetype representative covers the always-present chrome
// surfaces and asserts: (1) each is mounted, (2) no inline colour is a
// literal hex/rgb, (3) chrome text renders IBM Plex, (4) the kit's
// semantic type classes (pg-*) are present on the frame. The surfaces are
// found by role and name (tests/drivers), so the same checks hold the
// Direct Layout shell's frame; the cockpit's panel rail is its own.

import { test, expect, type Locator, type Page } from "@playwright/test";

import { bar, cockpit, docks, legacyOnly, rail, workspace } from "./drivers";
import { openCanvas } from "./fidelity/canvas-driver";

/** The surfaces both shells always show: the tool rail, the control bar
 *  and the workspace chooser (the cockpit's mode switcher). */
const chromeSurfaces = (page: Page): Record<string, Locator> => ({
  "tool rail": rail.toolbar(page),
  "control bar": bar.region(page),
  "workspace chooser": workspace.chooser(page),
});

// Colour-bearing CSS properties an inline style might hardcode.
const COLOUR_PROPS = [
  "color",
  "background",
  "background-color",
  "border-color",
  "border",
  "border-top",
  "border-bottom",
  "border-left",
  "border-right",
  "fill",
  "stroke",
  "outline",
  "box-shadow",
];

// Content markers whose literal colour is design-intended (swatch / ink
// chips, colour previews) — excluded from the chrome discipline scan.
const CONTENT_MARKERS = [
  "[data-swatch-id]",
  "[data-color-swatch]",
  "[data-color-preview]",
  "[data-ink-swatch]",
  "[data-gradient-stop]",
];

/** Scan a root's descendants for an inline style that hardcodes a
 *  literal hex / rgb() / named colour on a colour-bearing property.
 *  Returns offending `selector → style` strings. */
async function scanLiteralColours(surface: Locator): Promise<string[]> {
  if ((await surface.count()) === 0) return ["MISSING"];
  return surface.first().evaluate(
    (root, { COLOUR_PROPS, CONTENT_MARKERS }) => {
      const HEX = /#[0-9a-fA-F]{3,8}\b/;
      const RGB = /\brgba?\(\s*\d/;
      const NAMED =
        /:\s*(red|green|blue|black|orange|yellow|purple|pink|teal|cyan|magenta|gold|crimson)\b/i;
      const out: string[] = [];
      const els = [root, ...Array.from(root.querySelectorAll("*"))];
      for (const el of els) {
        if (CONTENT_MARKERS.some((m) => (el as Element).closest(m) !== null))
          continue;
        const style = el.getAttribute("style");
        if (!style) continue;
        // Split into declarations and check only colour-bearing props.
        for (const decl of style.split(";")) {
          const [propRaw, ...rest] = decl.split(":");
          const prop = (propRaw ?? "").trim().toLowerCase();
          const value = rest.join(":");
          if (!COLOUR_PROPS.includes(prop)) continue;
          if (HEX.test(value) || RGB.test(value) || NAMED.test(`:${value}`)) {
            out.push(`${(el as Element).tagName}[${prop}]: ${value.trim()}`);
          }
        }
      }
      return out;
    },
    { COLOUR_PROPS, CONTENT_MARKERS },
  );
}

/** The font families every element of `surface` resolves. */
async function fontFamilies(surface: Locator): Promise<string[]> {
  if ((await surface.count()) === 0) return [];
  return surface.first().evaluate((root) => {
    const families = new Set<string>();
    for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
      const ff = getComputedStyle(el).fontFamily;
      if (ff) families.add(ff);
    }
    return Array.from(families);
  });
}

test.describe("Styleguide — cockpit chrome", () => {
  test.beforeEach(async ({ page }) => {
    await openCanvas(page);
  });

  test("all five chrome surfaces are mounted @feat:editor-shell.cockpit-modes @feat:editor-shell.context-toolbars @feat:editor-shell.panel-rail @feat:editor-shell.theme @feat:editor-shell.tool-rail @level:happy", async ({
    page,
  }) => {
    for (const [name, surface] of Object.entries(chromeSurfaces(page))) {
      await expect(surface.first(), name).toBeVisible();
    }
    await legacyOnly(test, "the panel rail", async () => {
      await expect(cockpit.panelRail(page)).toBeVisible();
    });
    // The right dock exists too (its tab strip only shows with >1 tab,
    // but the container is always present).
    await expect(docks.onSide(page, "right").first()).toBeAttached();
  });

  test("no chrome surface hardcodes an inline colour (var() tokens only) @feat:editor-shell.cockpit-modes @feat:editor-shell.context-toolbars @feat:editor-shell.panel-rail @feat:editor-shell.theme @feat:editor-shell.tool-rail @level:happy", async ({
    page,
  }) => {
    const offenders: string[] = [];
    for (const [name, surface] of Object.entries(chromeSurfaces(page))) {
      for (const f of await scanLiteralColours(surface)) {
        offenders.push(`${name} → ${f}`);
      }
    }
    await legacyOnly(test, "the panel rail", async () => {
      for (const f of await scanLiteralColours(cockpit.panelRail(page))) {
        offenders.push(`panel rail → ${f}`);
      }
    });
    expect(offenders, "\n" + offenders.join("\n")).toEqual([]);
  });

  test("chrome text renders IBM Plex Sans @feat:editor-shell.cockpit-modes @feat:editor-shell.context-toolbars @feat:editor-shell.panel-rail @feat:editor-shell.theme @feat:editor-shell.tool-rail @level:happy", async ({
    page,
  }) => {
    const families = new Set<string>();
    for (const surface of Object.values(chromeSurfaces(page))) {
      for (const ff of await fontFamilies(surface)) families.add(ff);
    }
    await legacyOnly(test, "the panel rail", async () => {
      for (const ff of await fontFamilies(cockpit.panelRail(page))) {
        families.add(ff);
      }
    });
    const fonts = Array.from(families);
    // Every resolved family on the chrome is one of the brand faces
    // (IBM Plex Sans for UI, IBM Plex Mono for tabular values).
    expect(fonts.length).toBeGreaterThan(0);
    for (const ff of fonts) {
      expect(ff, `unexpected chrome font: ${ff}`).toMatch(
        /IBM Plex (Sans|Mono)/,
      );
    }
  });

  test("the kit's semantic type classes are present on the frame", async ({
    page,
  }) => {
    const present = await page.evaluate(() => {
      const wanted = ["pg-label", "pg-value", "pg-ui-xs", "pg-wordmark"];
      const found = new Set<string>();
      for (const el of Array.from(document.querySelectorAll("[class]"))) {
        for (const c of (el as HTMLElement).classList)
          if (wanted.includes(c)) found.add(c);
      }
      return Array.from(found);
    });
    // The wordmark + at least the uppercase kicker label + a mono value
    // are part of the always-present cockpit chrome.
    expect(present).toContain("pg-wordmark");
    const wordmark = page.locator(".pg-wordmark");
    await expect(wordmark).toHaveText("Paged.");
    await expect(wordmark).toHaveCSS("font-family", /Newsreader/);
    await expect(wordmark).toHaveCSS("font-weight", "600");
    await expect(wordmark.locator(".dot")).toHaveCSS(
      "color",
      "rgb(181, 31, 25)",
    );
    expect(present).toContain("pg-label");
    expect(present).toContain("pg-value");
  });
});
