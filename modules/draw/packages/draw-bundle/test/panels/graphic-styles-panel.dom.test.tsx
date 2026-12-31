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

// The GRAPHIC STYLES panel, RENDERED (happy-dom) against the real engine:
// behaviour first (empty state, records, buttons asserted on the
// DOCUMENT), then its reload budgets as counts at the host doors — the
// perf-budgets.spec.ts rules: MEASURED, target beside it, only lowered.
//
// WHAT WAS MEASURED, in one line: ONE walk per reload, whatever the
// record count — but TWO engine reads per leaf on it, and both are the
// same request (`getMetadata` is `requestElementProperties` underneath).
//
// WHAT IT IS NOW (the history is beside each budget): one reload per
// burst, one walk per document REVISION out of the shared link index
// (`src/link-index.ts`) at ONE read per leaf — a row's badge needs how
// many elements follow a style, not their paint — and one property read
// for the selected element.

import { t } from "@paged-media/strings";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  appearancesOf,
  applyDeleteGraphicStyle,
  applyRenameGraphicStyle,
  applySaveGraphicStyle,
  graphicStyles,
  makeGraphicStylesPanel,
  GRAPHIC_STYLES_NOTE,
  GRAPHIC_STYLES_PANEL_ID,
} from "../../src";
import { openHost } from "../headless/host";
import {
  documentBurst,
  drive,
  emptyDocument,
  leafIds,
  mountContributed,
  mountPanel,
  panelDocument,
  plainChange,
  plainId,
  poly,
  propertyOf,
  seedRow,
  selectionBurst,
  teardownPanels,
  unmountAll,
  PLAIN_LEAVES,
  RECORDS,
} from "./harness";
import { covers } from "@paged-media/test-kit";

const PANEL = "[data-draw-graphic-styles-panel]";
const ROW = '[data-draw-graphic-style-row="gs-1"]';

describe("Graphic styles panel — rendered against the engine", () => {
  describe("an EMPTY document (no page item at all)", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(emptyDocument());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("the CONTRIBUTED component mounts and shows the empty state", async () => {
      const panel = await mountContributed(h, GRAPHIC_STYLES_PANEL_ID);
      expect(panel.attr(PANEL, "data-draw-graphic-styles-panel")).toBe("0");
      expect(panel.text()).toContain("Graphic styles (0)");
      expect(panel.text()).toContain(
        "No graphic styles yet — select an object and save its appearance.",
      );
      expect(panel.text()).toContain("Select an object to link it to a style");
      expect(panel.count("[data-draw-graphic-style-row]")).toBe(0);
      expect(panel.disabled("[data-draw-graphic-style-save]")).toBe(true);
      expect(panel.disabled("[data-draw-graphic-style-break]")).toBe(true);
      expect(panel.get("[data-draw-graphic-styles-note]").textContent).toBe(
        t(GRAPHIC_STYLES_NOTE),
      );
    });

    it("THE FLOOR: what a reload costs before the document holds anything", async () => {
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      // The styles, in one lookup.
      expect(panel.cost()).toEqual({
        events: 0,
        reloads: 1,
        walks: 0,
        reads: 1,
        partReads: 0,
      });
    });
  });

  describe("behaviour (3 objects + 40 plain leaves)", () => {
    let h: HeadlessHost;
    const refOf = async (id: Parameters<typeof propertyOf>[1]) =>
      (await appearancesOf(h.host, [id]))[0]!.style ?? null;

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(seedRow("s", 3)));
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("+ From selection saves a style and LINKS the selection to it", async () => {
      covers("panel:media.paged.draw.panel.graphicStyles");
      await h.host.selection.set([poly("s0")]);
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      panel.reset();
      await panel.click("[data-draw-graphic-style-save]");

      // THE DOCUMENT: the library holds the style, the element its link.
      const library = await graphicStyles(h.host);
      expect(library.map((s) => [s.id, s.name])).toEqual([
        ["gs-1", "Graphic style 1"],
      ]);
      expect(await refOf(poly("s0"))).toBe("gs-1");
      expect(panel.work.mutations.map((m) => m.op)).toEqual([
        "saveGraphicStyle",
      ]);
      expect(panel.work.count("log.warn")).toBe(0);

      // THE PANEL followed: the row, its blast radius, the link.
      expect(panel.attr(PANEL, "data-draw-graphic-styles-panel")).toBe("1");
      expect(panel.attr(PANEL, "data-draw-graphic-style-linked")).toBe("gs-1");
      expect(panel.attr(ROW, "data-draw-graphic-style-linked-count")).toBe("1");
      expect(panel.get("[data-draw-graphic-style-selection]").textContent).toBe(
        "Selection follows Graphic style 1",
      );
      expect(panel.get(ROW).textContent).toContain("linked");
    });

    it("Apply links another object, and the row's count follows", async () => {
      covers("panel:media.paged.draw.panel.graphicStyles");
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      await drive(() => h.host.selection.set([plainId(0)]), panel.work);
      expect(panel.attr(PANEL, "data-draw-graphic-style-linked")).toBe("");

      await panel.click(`${ROW} [data-draw-graphic-style-apply]`);

      expect(await refOf(plainId(0))).toBe("gs-1");
      expect(panel.attr(PANEL, "data-draw-graphic-style-linked")).toBe("gs-1");
      expect(panel.attr(ROW, "data-draw-graphic-style-linked-count")).toBe("2");
    });

    it("a direct appearance edit shows as OVERRIDDEN without breaking the link", async () => {
      await h.host.selection.set([plainId(0)]);
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      expect(panel.attr(PANEL, "data-draw-graphic-style-overridden")).toBe(
        "false",
      );

      // A foreign edit: nothing here goes through the panel or a graphic-
      // style command. `plainChange` writes p0's stroke weight.
      await drive(() => plainChange(h, 4), panel.work);

      expect(await refOf(plainId(0))).toBe("gs-1");
      expect(panel.attr(PANEL, "data-draw-graphic-style-overridden")).toBe(
        "true",
      );
      expect(
        panel.get("[data-draw-graphic-style-selection]").textContent,
      ).toContain("overridden");
    });

    it("Redefine takes the selection's appearance and propagates it to every link", async () => {
      covers("panel:media.paged.draw.panel.graphicStyles");
      await h.host.selection.set([plainId(0)]);
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      expect(panel.attr(PANEL, "data-draw-graphic-style-overridden")).toBe(
        "true",
      );
      const edited = await propertyOf(h, plainId(0), "frameStrokeWeight");
      expect(await propertyOf(h, poly("s0"), "frameStrokeWeight")).not.toEqual(
        edited,
      );

      // Redefine asks first, naming the linked objects and the overrides.
      await panel.click(`${ROW} [data-draw-graphic-style-redefine]`);
      expect(panel.get(`${ROW} [data-confirm-dialog]`).textContent).toContain(
        "Redefining Graphic style 1 will update 2 linked objects, including 1 with local changes.",
      );
      await panel.click(`${ROW} [data-confirm-dialog] [data-confirm-action]`);

      // The OTHER linked object now carries the redefined stroke weight.
      expect(await propertyOf(h, poly("s0"), "frameStrokeWeight")).toEqual(
        edited,
      );
      expect(panel.attr(PANEL, "data-draw-graphic-style-overridden")).toBe(
        "false",
      );
      expect(panel.attr(ROW, "data-draw-graphic-style-linked-count")).toBe("2");
    });

    it("Break link drops the reference and keeps the appearance", async () => {
      await h.host.selection.set([plainId(0)]);
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      const weight = await propertyOf(h, plainId(0), "frameStrokeWeight");
      await panel.click("[data-draw-graphic-style-break]");

      expect(await refOf(plainId(0))).toBeNull();
      expect(await propertyOf(h, plainId(0), "frameStrokeWeight")).toEqual(
        weight,
      );
      expect(panel.attr(PANEL, "data-draw-graphic-style-linked")).toBe("");
      expect(panel.attr(ROW, "data-draw-graphic-style-linked-count")).toBe("1");
    });

    it("Delete unlinks every follower, then drops the style", async () => {
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      // The click asks first; the confirmation's own Delete runs it.
      await panel.click(`${ROW} [data-draw-graphic-style-delete]`);
      expect(
        panel
          .get(`${ROW} [data-draw-graphic-style-delete]`)
          .getAttribute("data-armed"),
      ).toBe("true");
      expect(await graphicStyles(h.host)).toHaveLength(1);
      await panel.click(`${ROW} [data-confirm-dialog] [data-confirm-action]`);

      expect(await graphicStyles(h.host)).toEqual([]);
      expect(await refOf(poly("s0"))).toBeNull();
      expect(panel.count("[data-draw-graphic-style-row]")).toBe(0);
      expect(panel.attr(PANEL, "data-draw-graphic-styles-panel")).toBe("0");
    });

    it("an OPEN panel drops a style deleted by the COMMAND, not only by its own button", async () => {
      await h.host.selection.set([poly("s1")]);
      const style = await applySaveGraphicStyle(h.host);
      expect(style).not.toBeNull();
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      expect(panel.count("[data-draw-graphic-style-row]")).toBe(1);

      await drive(() => applyDeleteGraphicStyle(h.host, style!), panel.work);

      // The document has let go of it…
      expect(await graphicStyles(h.host)).toEqual([]);
      // …and so has the panel.
      expect(panel.count("[data-draw-graphic-style-row]")).toBe(0);
    });

    it("an OPEN panel follows a RENAME — a library write that touches no element", async () => {
      await h.host.selection.set([poly("s1")]);
      const style = await applySaveGraphicStyle(h.host, { name: "Before" });
      expect(style).not.toBeNull();
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      const row = `[data-draw-graphic-style-row="${style!}"]`;
      expect(panel.get(row).textContent).toContain("Before");

      panel.reset();
      await drive(
        () => applyRenameGraphicStyle(h.host, style!, "After"),
        panel.work,
      );

      expect(panel.cost().events).toBe(1);
      expect(panel.cost().reloads).toBe(1);
      expect(panel.get(row).textContent).toContain("After");
      await applyDeleteGraphicStyle(h.host, style!);
    });
  });

  // COVERS: `reload()` on a document with R = 5 styles among L = 40 plain
  // leaves. Each style has ONE linked object (the one it was saved from),
  // so the document is 40 + 5 = 45 leaves. Nothing is selected unless a
  // line says so.
  describe("reload budgets (R = 5 styles, L = 40 plain leaves, 45 leaves in all)", () => {
    let h: HeadlessHost;
    /** Reads one reload costs with 0, 1, … RECORDS styles in the library. */
    const readsByRecords: number[] = [];

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(seedRow("s", RECORDS)));
      h.loadBundle(drawBundle);
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      for (let k = 0; k <= RECORDS; k++) {
        if (k > 0) {
          await drive(async () => {
            await h.host.selection.set([poly(`s${k - 1}`)]);
            const made = await applySaveGraphicStyle(h.host, {
              name: `Style ${k}`,
            });
            if (!made) throw new Error(`style ${k} was not saved`);
            await h.host.selection.set([]);
          }, panel.work);
        }
        readsByRecords.push(
          (await panel.costOf(() => plainChange(h, k))).reads,
        );
      }
      unmountAll();
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("the document is the one the budgets name", async () => {
      expect(await leafIds(h)).toHaveLength(PLAIN_LEAVES + RECORDS);
      expect(await graphicStyles(h.host)).toHaveLength(RECORDS);
    });

    it("NO per-record walk here: a reload costs the same whatever the record count", () => {
      // Index = styles in the library. As found: 91 each — a metadata read
      // AND a property read for every leaf.
      expect(readsByRecords).toEqual(Array(6).fill(1));
    });

    it("ONE reload = 1 lookup, whatever the document holds", async () => {
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      expect(panel.cost()).toEqual({
        events: 0,
        reloads: 1,
        walks: 0,
        reads: 1,
        partReads: 0,
      });

      const one = await panel.costOf(() => plainChange(h, 0));
      expect(one).toEqual({
        events: 1,
        reloads: 1,
        walks: 0,
        // The styles with who follows them. As found: 91 — every leaf's
        // metadata and properties.
        reads: 1,
        partReads: 0,
      });
      expect(panel.work.count("document.getMetadata")).toBe(0);
      // As found: 45.
      expect(panel.work.count("document.elementProperties")).toBe(0);
    });

    it("a burst of 20 document changes = ONE reload = 1 lookup", async () => {
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      expect(await documentBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20 — no debounce, no cancellation.
        reloads: 1,
        // As found: 20.
        walks: 0,
        // As found: 1 820.
        reads: 1,
        // As found: 20.
        partReads: 0,
      });
    });

    it("a burst of 20 selection changes = ONE reload = 2 lookups", async () => {
      const panel = await mountPanel(h, makeGraphicStylesPanel);
      expect(await selectionBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20.
        reloads: 1,
        // The DOCUMENT did not change once during this burst. As found:
        // 20.
        walks: 0,
        // The styles, and how the element the burst ENDS on is painted. As
        // found: 1 880 — 20 × (91 + the selected leaf three times over).
        reads: 2,
        // As found: 20.
        partReads: 0,
      });
      expect(panel.work.count("document.elementProperties")).toBe(0);
    });
  });
});

// DIRECT LAYOUT 24.02 — the acceptance, against the engine. "Paper edge"
// links three objects; the one standing for page 9 is edited directly (a
// local override). From page 7, Review overrides takes the user to it;
// Save as new… then saves its current look under a new name. The object
// keeps its local change and its original link. (The headless host has
// no page navigation, so the viewport is a recording stand-in: the page
// the review starts on and the pages it goes to.)
describe("DL-24.02 — Graphic styles: review overrides, save as new without relinking", () => {
  let h: HeadlessHost;
  const pages: string[] = [];
  const refOf = async (id: Parameters<typeof propertyOf>[1]) =>
    (await appearancesOf(h.host, [id]))[0]!.style ?? null;

  beforeAll(async () => {
    h = await openHost();
    await h.load(panelDocument(seedRow("s", 3)));
    h.loadBundle(drawBundle);
    const viewport = h.host.viewport as {
      activePage: () => string | null;
      goToPage: (page: string) => Promise<boolean>;
    };
    viewport.activePage = () => "page-7";
    viewport.goToPage = async (page: string) => {
      pages.push(page);
      return true;
    };
    await h.host.selection.set([poly("s0"), poly("s1"), poly("s2")]);
    await applySaveGraphicStyle(h.host, { name: "Paper edge" });
    // The page-9 object: edited directly, still linked.
    await h.host.selection.set([poly("s2")]);
    const edit = (path: string, type: string, value: unknown) => ({
      op: "setElementProperty",
      args: { elementId: poly("s2"), path, value: { type, value } },
    });
    await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          edit("frameStrokeColor", "colorRef", "Color/Black"),
          edit("frameStrokeWeight", "length", 7),
        ],
      },
    } as never);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  it("DL-24.02 — review the override from page 7, save its look as new: it keeps its local change and its original link", async () => {
    const before = await refOf(poly("s2"));
    expect(before).toBe("gs-1");
    // From "page 7", with something else selected.
    await h.host.selection.set([plainId(3)]);
    const panel = await mountPanel(h, makeGraphicStylesPanel);
    expect(
      panel.get(`${ROW} [data-draw-graphic-style-usage="gs-1"]`).textContent,
    ).toBe("3 links · 1 local override");

    // Review: the one override, on its page, selected.
    await panel.click(`${ROW} [data-draw-graphic-style-review="gs-1"]`);
    await drive(() => Promise.resolve(), panel.work);
    expect(h.host.selection.get()).toEqual([poly("s2")]);
    expect(pages).toEqual(["usp"]);
    expect(
      panel.get("[data-draw-graphic-style-review-status]").textContent,
    ).toBe("Paper edge · override 1 of 1");
    expect(
      panel.get(`[data-draw-graphic-style-usage="gs-1"]`).textContent,
    ).toBe("3 links · 1 local override");
    // The selected appearance: a miniature, its fill and its stroke.
    expect(panel.attr(PANEL, "data-draw-graphic-style-overridden")).toBe(
      "true",
    );
    expect(panel.get("[data-draw-graphic-style-stroke]").textContent).toContain(
      "Stroke · 7 pt",
    );
    expect(
      panel.attr("[data-draw-graphic-style-miniature]", "data-draw-thumb"),
    ).toBe("drawn");

    // Save as new…: a name, then Save. No relink.
    const weight = await propertyOf(h, poly("s2"), "frameStrokeWeight");
    await panel.click("[data-draw-graphic-style-save-new]");
    panel.change("[data-draw-graphic-style-new-name]", "Paper edge heavy");
    panel.reset();
    await panel.click("[data-draw-graphic-style-save-new-confirm]");
    const library = await graphicStyles(h.host);
    expect(library.map((st) => st.name)).toEqual([
      "Paper edge",
      "Paper edge heavy",
    ]);
    // Only the library is written, the object is untouched.
    expect(panel.work.mutations).toEqual([{ op: "saveGraphicStyle", ops: 1 }]);
    const after = await refOf(poly("s2"));
    expect(after).toEqual(before);
    expect(await propertyOf(h, poly("s2"), "frameStrokeWeight")).toEqual(
      weight,
    );
    expect(panel.attr(PANEL, "data-draw-graphic-style-overridden")).toBe(
      "true",
    );
    expect(panel.attr(PANEL, "data-draw-graphic-style-linked")).toBe("gs-1");

    // Back: to page 7 and the selection the review started from.
    await panel.click("[data-draw-graphic-style-review-back]");
    expect(pages).toEqual(["usp", "page-7"]);
    expect(h.host.selection.get()).toEqual([plainId(3)]);
    expect(panel.count("[data-draw-graphic-style-review-bar]")).toBe(0);
  });

  it("the new style holds the overridden look", async () => {
    const library = await graphicStyles(h.host);
    const heavy = library.find((st) => st.name === "Paper edge heavy")!;
    const paper = library.find((st) => st.name === "Paper edge")!;
    expect(heavy.look.base?.strokeWeight).toBe(7);
    expect(paper.look.base?.strokeWeight).not.toBe(7);
  });
});
