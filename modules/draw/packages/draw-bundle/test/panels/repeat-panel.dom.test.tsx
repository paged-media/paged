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

// The REPEAT OPTIONS panel, RENDERED (happy-dom) against the real engine:
// behaviour first (empty state, records, buttons asserted on the
// DOCUMENT), then its reload budgets as counts at the host doors — the
// perf-budgets.spec.ts rules: MEASURED, target beside it, only lowered.
//
// A reload is one lookup of the document's recipes (engine ADR 1551),
// whatever the document holds; as found it was a walk of the whole document
// per record. One reload per burst, and the newest reload wins.

import { t } from "@paged-media/strings";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyMakeRepeat,
  makeRepeatPanel,
  repeatClipReport,
  REPEAT_PANEL_ID,
  REPEAT_PANEL_NOTE,
  recipesOfKind,
} from "../../src";
import { openHost } from "../headless/host";
import { recipeAutoUpdateEnabled } from "../../src/commands/recipe-auto-update";
import {
  documentBurst,
  drive,
  emptyDocument,
  leafIds,
  mountContributed,
  mountPanel,
  panelDocument,
  plainChange,
  poly,
  seedRow,
  selectDuringReload,
  squareItem,
  selectionBurst,
  teardownPanels,
  unmountAll,
  PLAIN_LEAVES,
  RECORDS,
} from "./harness";
import { covers } from "@paged-media/test-kit";
import { recipeIdOf } from "../recipe-records";

const PANEL = "[data-draw-repeat-panel]";

describe("Repeat options panel — rendered against the engine", () => {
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
      const panel = await mountContributed(h, REPEAT_PANEL_ID);
      expect(panel.attr(PANEL, "data-draw-repeat-panel")).toBe("0");
      expect(panel.text()).toContain("Repeats (0)");
      expect(panel.text()).toContain(
        "No repeats yet. Select artwork and choose + Radial, + Grid or + Mirror.",
      );
      expect(panel.count("[data-draw-repeat-row]")).toBe(0);
      // Three make verbs, all waiting for a selection.
      const makes = panel.all("[data-draw-repeat-make]") as HTMLButtonElement[];
      expect(makes.map((b) => b.getAttribute("data-draw-repeat-make"))).toEqual(
        ["radial", "grid", "mirror"],
      );
      expect(makes.every((b) => b.disabled)).toBe(true);
      expect(panel.get("[data-draw-repeat-note]").textContent).toBe(
        t(REPEAT_PANEL_NOTE),
      );
    });

    it("THE FLOOR: what a reload costs before the document holds anything", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      // The mount's own reload: one lookup, which the engine answers from the
      // recipes alone.
      expect(panel.cost()).toEqual({
        events: 0,
        reloads: 1,
        walks: 0,
        reads: 1,
        partReads: 0,
      });
    });
  });

  describe("behaviour (3 sources + 40 plain leaves)", () => {
    let h: HeadlessHost;
    const PRISTINE = 3 + PLAIN_LEAVES;

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(seedRow("s", 3)));
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("the automatic-update checkbox shows and writes the one setting", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      const box = () =>
        panel.get<HTMLInputElement>('[data-draw-recipe-auto-update="repeat"]');
      expect(box().checked).toBe(true);
      expect(recipeAutoUpdateEnabled(h.host)).toBe(true);
      await panel.click('[data-draw-recipe-auto-update="repeat"]');
      expect(box().checked).toBe(false);
      expect(recipeAutoUpdateEnabled(h.host)).toBe(false);
      await panel.click('[data-draw-recipe-auto-update="repeat"]');
      expect(box().checked).toBe(true);
      expect(recipeAutoUpdateEnabled(h.host)).toBe(true);
    });

    it("the form shows the fields of the chosen kind only", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      const fields = () =>
        panel
          .all("[data-draw-repeat-field]")
          .map((el) => el.getAttribute("data-draw-repeat-field"));
      expect(fields()).toEqual(["count", "radiusPt", "startDeg", "sweepDeg"]);
      await panel.click('[data-draw-repeat-kind="grid"]');
      expect(fields()).toEqual(["columns", "rows", "spacingX", "spacingY"]);
      await panel.click('[data-draw-repeat-kind="mirror"]');
      expect(fields()).toEqual(["angleDeg", "offsetPt"]);
    });

    it("+ grid builds, through the engine, what the form holds", async () => {
      covers("panel:media.paged.draw.panel.repeat");
      const panel = await mountPanel(h, makeRepeatPanel);
      await drive(() => h.host.selection.set([poly("s0")]), panel.work);
      await panel.click('[data-draw-repeat-kind="grid"]');
      panel.change('[data-draw-repeat-field="columns"]', "2");
      panel.change('[data-draw-repeat-field="rows"]', "1");

      panel.reset();
      await panel.click('[data-draw-repeat-make="grid"]');

      // THE DOCUMENT: one instance, linked both ways, the recipe saved.
      expect(await leafIds(h)).toHaveLength(PRISTINE + 1);
      const library = await recipesOfKind(h.host, "repeat");
      expect(
        library.map((r) => [
          r.id,
          r.repeat!.kind,
          r.repeat!.columns,
          r.repeat!.rows,
          r.made.length,
        ]),
      ).toEqual([["rep-1", "grid", 2, 1, 1]]);
      expect(await recipeIdOf(h.host, "repeat", poly("s0"))).toBe("rep-1");
      const instance = library[0]!.made[0]!;
      expect(await recipeIdOf(h.host, "repeat", instance)).toBe("rep-1");
      // ONE operation (the note's "ONE undo step"), and no refusal.
      expect(panel.work.mutations.map((m) => m.op)).toEqual(["makeRepeat"]);
      expect(panel.work.count("log.warn")).toBe(0);

      // THE PANEL followed.
      expect(panel.attr(PANEL, "data-draw-repeat-panel")).toBe("1");
      expect(panel.attr(PANEL, "data-draw-repeat-active")).toBe("rep-1");
      expect(panel.text()).toContain("Grid repeat 1");
      expect(panel.text()).toContain("Grid · 2 × 1 (1 copy placed)");
    });

    it("Update rebuilds the record with the options above it", async () => {
      covers("panel:media.paged.draw.panel.repeat");
      const panel = await mountPanel(h, makeRepeatPanel);
      panel.change('[data-draw-repeat-field="columns"]', "3");
      await panel.click("[data-draw-repeat-update]");

      const library = await recipesOfKind(h.host, "repeat");
      expect(library[0]!.repeat!.columns).toBe(3);
      expect(library[0]!.made).toHaveLength(2);
      expect(await leafIds(h)).toHaveLength(PRISTINE + 2);
      expect(panel.text()).toContain("Grid · 3 × 1 (2 copies placed)");
    });

    // WAS A BUG (measured, then fixed) — the same one blend-panel.dom.test.tsx
    // pins, in this panel's copy of the code. With EXACTLY ONE record in
    // the library `resolveRepeat` answers that record whatever is
    // selected, and every reload ended in `if (saved)
    // setDraft(saved.repeat!)`: the selection change a Make REQUIRES threw
    // away what was typed (the field read "3", the only repeat's saved
    // value). The form now follows the record (`useFollowedDraft`) and
    // takes its options only when the record, or what is saved for it,
    // changes.
    it("typed options survive the selection change that a Make needs (one record in the library)", async () => {
      expect(await recipesOfKind(h.host, "repeat")).toHaveLength(1);
      const panel = await mountPanel(h, makeRepeatPanel);
      const columns = () => panel.value('[data-draw-repeat-field="columns"]');
      await drive(() => h.host.selection.set([]), panel.work);
      panel.change('[data-draw-repeat-field="columns"]', "7");
      expect(columns()).toBe("7");
      await drive(() => h.host.selection.set([poly("s1")]), panel.work);
      expect(columns()).toBe("7");
    });

    it("Release removes the instances and the record, and keeps the source", async () => {
      covers("panel:media.paged.draw.panel.repeat");
      const panel = await mountPanel(h, makeRepeatPanel);
      await panel.click("[data-draw-repeat-release]");

      expect(await recipesOfKind(h.host, "repeat")).toEqual([]);
      expect(await leafIds(h)).toHaveLength(PRISTINE);
      expect(await recipeIdOf(h.host, "repeat", poly("s0"))).toBeNull();
      expect(panel.count("[data-draw-repeat-row]")).toBe(0);
    });

    // The panel reloads on document and selection events, so what a command
    // of the menu or Cmd+K does shows as well.
    it("an OPEN panel shows a repeat built by the COMMAND, not only by its own button", async () => {
      await h.host.selection.set([poly("s2")]);
      const panel = await mountPanel(h, makeRepeatPanel);
      await drive(async () => {
        const made = await applyMakeRepeat(h.host, "grid", {
          columns: 2,
          rows: 1,
        });
        if (made.length !== 1) throw new Error("the repeat was not built");
      }, panel.work);
      // The document has it…
      expect(await recipesOfKind(h.host, "repeat")).toHaveLength(1);
      // …and so does the panel.
      expect(panel.count("[data-draw-repeat-row]")).toBe(1);
    });
  });

  // COVERS: `reload()` on a document with R = 5 repeats among L = 40 plain
  // leaves. Each repeat is one source and one instance (a 2 × 1 grid), so
  // the document is 40 + 5 × 2 = 50 leaves. Nothing is selected unless a
  // line says so.
  describe("reload budgets (R = 5 repeats, L = 40 plain leaves, 50 leaves in all)", () => {
    let h: HeadlessHost;
    /** Reads one reload costs with 0, 1, … RECORDS repeats. */
    const readsByRecords: number[] = [];

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(seedRow("s", RECORDS)));
      h.loadBundle(drawBundle);
      const panel = await mountPanel(h, makeRepeatPanel);
      for (let k = 0; k <= RECORDS; k++) {
        if (k > 0) {
          await drive(async () => {
            await h.host.selection.set([poly(`s${k - 1}`)]);
            const made = await applyMakeRepeat(h.host, "grid", {
              columns: 2,
              rows: 1,
            });
            if (made.length !== 1) throw new Error(`repeat ${k} was not built`);
            await h.host.selection.set([]);
          }, panel.work);
        }
        const { reads } = await panel.costOf(() => plainChange(h, k));
        readsByRecords.push(reads);
      }
      unmountAll();
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("the document is the one the budgets name", async () => {
      expect(await leafIds(h)).toHaveLength(PLAIN_LEAVES + RECORDS * 2);
      expect(await recipesOfKind(h.host, "repeat")).toHaveLength(RECORDS);
    });

    it("ONE LOOKUP PER RELOAD, whatever the record count", () => {
      // Index = records in the document. As found: 1 to 6 walks of the
      // whole document, one metadata read per leaf each.
      expect(readsByRecords).toEqual([1, 1, 1, 1, 1, 1]);
    });

    it("ONE reload = 1 lookup", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      const once = { reloads: 1, walks: 0, reads: 1, partReads: 0 };
      expect(panel.cost()).toEqual({ events: 0, ...once });
      const one = await panel.costOf(() => plainChange(h, 0));
      expect(one).toEqual({ events: 1, ...once });
    });

    it("a burst of 20 document changes = ONE reload = 1 lookup", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(await documentBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20 — no debounce, no cancellation.
        reloads: 1,
        walks: 0,
        reads: 1,
        partReads: 0,
      });
    });

    it("a burst of 20 selection changes = ONE reload = 2 lookups", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(await selectionBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20.
        reloads: 1,
        walks: 0,
        // The recipes, and the one the selection belongs to.
        reads: 2,
        partReads: 0,
      });
    });

    // WAS A BUG (measured, then fixed) — the last reload to FINISH won,
    // not the last to start; see blend-panel.dom.test.tsx for the mechanism.
    // Here the older reload's `setActive(null)` landed after the newer
    // one resolved the selected source to rep-1, and the panel showed "".
    it("the panel ends on the LATEST selection when a slower, older reload is still in flight", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(panel.attr(PANEL, "data-draw-repeat-active")).toBe("");
      await selectDuringReload(h, panel, [poly("s0")]);
      expect(panel.attr(PANEL, "data-draw-repeat-active")).toBe("rep-1");
      expect(panel.cost()).toMatchObject({ reloads: 2, walks: 0 });
    });
  });
});

// DIRECT LAYOUT 24.06 — the acceptance, against the engine: eight
// positions requested near the edge of the clip frame (the page), clipping
// on and Update this; seven copies exist (the original is the eighth
// position), the panel says so and outlines the clipped copies; Remove
// copies leaves the source exactly where and as large as it was.
describe("DL-24.06 — Repeat options: the original counts, the frame's cuts are shown", () => {
  let h: HeadlessHost;
  const EDGE = poly("edge");

  beforeAll(async () => {
    h = await openHost();
    // A 20 pt square whose right edge is 22 pt from the page's (612 pt).
    await h.load(panelDocument(squareItem("edge", 570, 100)));
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  it("DL-24.06 — eight positions near the frame edge, clipped and updated: seven copies; Remove copies keeps the source unchanged", async () => {
    const before = await h.host.document.elementGeometry([EDGE]);
    expect(before).toHaveLength(1);
    const panel = await mountPanel(h, makeRepeatPanel);
    await drive(() => h.host.selection.set([EDGE]), panel.work);

    // Radial is the first tab; eight positions on a 40 pt ring.
    expect(
      panel.attr('[data-draw-repeat-kind="radial"]', "aria-selected"),
    ).toBe("true");
    panel.change('[data-draw-repeat-field="count"]', "8");
    panel.change('[data-draw-repeat-field="radiusPt"]', "40");
    expect(panel.value('[data-draw-repeat-field="count"]')).toBe("8");
    await panel.click('[data-draw-repeat-make="radial"]');

    // Unclipped, the copies that would cross the page edge are not placed.
    let library = await recipesOfKind(h.host, "repeat");
    expect(library).toHaveLength(1);
    const record = library[0]!;
    const unclipped = record.made.length;
    expect(unclipped).toBeLessThan(7);

    // Clip the copies to the frame and Update this.
    await panel.click('[data-draw-repeat-toggle="clip"]');
    expect(
      panel.get<HTMLInputElement>('[data-draw-repeat-toggle="fitToArtboard"]')
        .disabled,
    ).toBe(true);
    await panel.click("[data-draw-repeat-update]");

    library = await recipesOfKind(h.host, "repeat");
    const clipped = library[0]!;
    expect(clipped.repeat!.count).toBe(8);
    expect(clipped.repeat!.clip).toBe(true);
    // SEVEN copies exist: the original is the eighth position.
    expect(clipped.made).toHaveLength(7);
    const geometry = await h.host.document.elementGeometry(
      clipped.made as never,
    );
    expect(geometry).toHaveLength(7);

    // The panel counts the original in the total and names the cuts.
    const report = await repeatClipReport(h.host, clipped);
    const partly = report.clipped.filter((c) => c.cut === "partly").length;
    expect(partly).toBeGreaterThan(0);
    const label = panel.get(
      `[data-draw-repeat-count="${clipped.id}"]`,
    ).textContent;
    expect(label).toContain("1 original + 7 copies");
    expect(label).toContain(
      `${partly} ${partly === 1 ? "copy" : "copies"} partly clipped`,
    );
    // …and outlines every clipped copy on the source's page.
    const outlines = h
      .overlayLayers()
      .flatMap((l) => l.shapes)
      .filter((shape) => "anchors" in shape && shape.dashed);
    expect(outlines).toHaveLength(report.clipped.length);
    // Turning the outlines off clears them.
    await panel.click('[data-draw-repeat-toggle="showClipped"]');
    expect(h.overlayLayers().flatMap((l) => l.shapes)).toHaveLength(0);

    // Remove copies, keep original.
    expect(panel.get("[data-draw-repeat-release]").textContent).toBe(
      "Remove copies, keep original",
    );
    expect(panel.get("[data-draw-repeat-expand]").textContent).toBe(
      "Expand into separate objects",
    );
    await panel.click("[data-draw-repeat-release]");
    expect(await recipesOfKind(h.host, "repeat")).toEqual([]);
    expect(
      await h.host.document.elementGeometry(clipped.made as never),
    ).toHaveLength(0);
    const after = await h.host.document.elementGeometry([EDGE]);
    expect(after).toHaveLength(1);
    // Its box (own space) and its transform: the same coordinates and size.
    expect(after[0]!.bounds).toEqual(before[0]!.bounds);
    expect(after[0]!.itemTransform ?? null).toEqual(
      before[0]!.itemTransform ?? null,
    );
    expect(after[0]!.pageId).toBe(before[0]!.pageId);
  });
});
