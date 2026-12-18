/*
 * This file is part of paged (https://paged.media).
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

// Direct Layout 28.12 — the Presentation themes panel previews before it
// applies, RENDERED (happy-dom) against the real engine with the
// PowerPoint-authored `placeholders` deck open: two variants previewed
// (each a picture of the current slide drawn from a copy) and cancelled
// leave the deck and its undo history as they were; a theme applied
// recolors every slide's theme colours in one undo step, and one undo
// restores the previous theme. The brief's example applies "Vermilion", a
// name the built-in gallery does not have; its Paper theme stands in, and
// the deck's theme colours are document swatches every slide reads.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { DESIGN_PANEL_ID } from "../../src/design";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck("placeholders");
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

async function swatch(id: string): Promise<string> {
  const [s] = await d.host.document.swatchDisplay([id]);
  return s!.rgbHex.toLowerCase();
}

describe("the Presentation themes panel (Direct Layout 28.12)", () => {
  it("DL-28.12 — previews two variants and cancels with the undo history untouched; a theme applies to every slide in one undo step and one undo restores the previous theme", async () => {
    covers("panel:media.paged.slide.panel.design");
    expect(d.panel(DESIGN_PANEL_ID).title).toBe("Presentation themes");
    expect(d.panel(DESIGN_PANEL_ID).aliases).toContain("Design");
    const view = mount(d.panel(DESIGN_PANEL_ID));
    const q = (s: string) => view.container.querySelector<HTMLElement>(s);
    await waitFor(() =>
      expect(q('[data-design-panel="ready"]')).not.toBeNull(),
    );
    await waitFor(() =>
      expect(q("[data-design-variants]")?.children.length).toBeGreaterThan(1),
    );
    const slides = (await d.pageIds()).length;
    // Scope and fonts come before the gallery, with the fonts drawn in
    // another face.
    expect(q("[data-design-scope]")!.textContent).toBe(
      `Applies to all ${slides} slides and their layouts.`,
    );
    const fonts = q("[data-design-fonts]")!;
    expect(
      fonts.compareDocumentPosition(q("[data-design-gallery]")!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(fonts.textContent).toContain("Headings Aptos Display · Body Aptos");
    expect(
      [...fonts.querySelectorAll<HTMLElement>("[data-design-substituted]")].map(
        (f) => f.textContent,
      ),
    ).toEqual([
      "Aptos Display is not available here; another font stands in.",
      "Aptos is not available here; another font stands in.",
    ]);
    const accent = await swatch("Color/accent1");
    const log = async () => (await d.host.document.undoLog()).undoLen;
    const steps = await log();

    // Two variants previewed: a picture each, nothing written.
    for (const v of ["1", "2"]) {
      await drive(() => fireEvent.click(q(`[data-design-variant="${v}"]`)!));
      await waitFor(
        () =>
          expect(q("[data-design-preview-image]")?.getAttribute("src")).toMatch(
            /^data:image\/png;base64,/,
          ),
        { timeout: 20_000 },
      );
      expect(q("[data-design-preview]")!.dataset.designPreview).toContain(
        v === "1" ? "Dark" : "",
      );
    }
    await drive(() => fireEvent.click(q("[data-design-cancel]")!));
    expect(q("[data-design-preview]")).toBeNull();
    await settle();
    expect(await log()).toBe(steps);
    expect(await swatch("Color/accent1")).toBe(accent);

    // A theme applied: every slide's theme colours, one undo step.
    await drive(() => fireEvent.click(q('[data-design-theme="paper"]')!));
    await waitFor(() => expect(q("[data-design-apply]")).not.toBeNull());
    expect(q("[data-design-apply]")!.textContent).toBe(
      `Apply to all ${slides} slides`,
    );
    await drive(() => fireEvent.click(q("[data-design-apply]")!));
    await waitFor(async () =>
      expect(await swatch("Color/accent1")).toBe("#b5523b"),
    );
    expect(
      view.container.querySelector("[data-design-current]")!.textContent,
    ).toContain("Paper");
    expect(await log()).toBe(steps + 1);
    await waitFor(() =>
      expect(q("[data-design-status]")!.textContent).toBe(
        `Paper applied to all ${slides} slides.`,
      ),
    );
    await d.host.document.undo();
    await waitFor(async () =>
      expect(await swatch("Color/accent1")).toBe(accent),
    );
    expect(await log()).toBe(steps);
  }, 90_000);
});
