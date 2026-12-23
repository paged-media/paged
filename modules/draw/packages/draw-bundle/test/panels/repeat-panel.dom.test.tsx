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
// WHAT WAS MEASURED, in one line: one walk of the whole document PER
// RECORD per reload, plus a container-part read per record on top.
//
// WHAT IT IS NOW (the history is beside each budget): one reload per
// burst, one walk per document REVISION out of the shared link index
// (`src/link-index.ts`), one part read per reload, the newest reload
// wins.

import { t } from "@paged-media/strings";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import { metadataReadsPerLeaf } from "../engine-reads";

import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyMakeRepeat,
  makeRepeatPanel,
  readRepeatLibrary,
  repeatClipReport,
  repeatInstanceOf,
  repeatSourceOf,
  REPEAT_PANEL_ID,
  REPEAT_PANEL_NOTE,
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
  selectDuringWalk,
  squareItem,
  selectionBurst,
  slowRecipeWrites,
  teardownPanels,
  unmountAll,
  PLAIN_LEAVES,
  RECORDS,
} from "./harness";
import { covers } from "@paged-media/test-kit";

const PANEL = "[data-draw-repeat-panel]";

/** Per-leaf `getMetadata` one link walk costs on this engine (RFI C-65:
 *  1 before tree rows carried metadata, 0 after), and what a walk over
 *  this file's 50 leaves therefore reads besides the tree. */
let perLeaf: 0 | 1 = 1;
const leafReads = (): number => 50 * perLeaf;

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
      // The mount's own reload: one tree read (the link index, with no
      // leaf under it) and the recipe once. As found: the recipe THREE
      // times (the panel, the resolve, and the resolve's `repeatLinks`).
      expect(panel.cost()).toEqual({
        events: 0,
        reloads: 1,
        walks: 1,
        // +1 since the object model (ADR 323/559): with NO library part the
        // read asks the DOCUMENT LABEL, which carries the library after an
        // InDesign save drops every part (src/recipe-store.ts).
        reads: 2,
        partReads: 1,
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
      const library = await readRepeatLibrary(h.host);
      expect(
        library.repeats.map((r) => [
          r.id,
          r.params.kind,
          r.params.columns,
          r.params.rows,
          r.instances.length,
        ]),
      ).toEqual([["rep-1", "grid", 2, 1, 1]]);
      expect(
        repeatSourceOf(await h.host.document.getMetadata(poly("s0")))?.repeat,
      ).toBe("rep-1");
      const instance = library.repeats[0]!.instances[0]!;
      expect(
        repeatInstanceOf(await h.host.document.getMetadata(poly(instance.id)))
          ?.repeat,
      ).toBe("rep-1");
      // ONE batch (the note's "ONE undo step"), and no refusal.
      expect(panel.work.mutations.map((m) => m.op)).toEqual(["batch"]);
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

      const library = await readRepeatLibrary(h.host);
      expect(library.repeats[0]!.params.columns).toBe(3);
      expect(library.repeats[0]!.instances).toHaveLength(2);
      expect(await leafIds(h)).toHaveLength(PRISTINE + 2);
      expect(panel.text()).toContain("Grid · 3 × 1 (2 copies placed)");
    });

    // WAS A BUG (measured, then fixed) — the same one blend-panel.dom.test.tsx
    // pins, in this panel's copy of the code. With EXACTLY ONE record in
    // the library `resolveRepeat` answers that record whatever is
    // selected, and every reload ended in `if (saved)
    // setDraft(saved.params)`: the selection change a Make REQUIRES threw
    // away what was typed (the field read "3", the only repeat's saved
    // value). The form now follows the record (`useFollowedDraft`) and
    // takes its options only when the record, or what is saved for it,
    // changes.
    it("typed options survive the selection change that a Make needs (one record in the library)", async () => {
      expect((await readRepeatLibrary(h.host)).repeats).toHaveLength(1);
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

      expect((await readRepeatLibrary(h.host)).repeats).toEqual([]);
      expect(await leafIds(h)).toHaveLength(PRISTINE);
      expect(
        repeatSourceOf(await h.host.document.getMetadata(poly("s0"))),
      ).toBeNull();
      expect(panel.count("[data-draw-repeat-row]")).toBe(0);
    });

    // WAS A BUG (measured, then fixed) — the one blend-panel.dom.test.tsx
    // explains: a recipe write is not an event, and `applyMakeRepeat`
    // saves the recipe AFTER its batch, so the reload the batch triggered
    // read the library too early. The panel's own make buttons hid it
    // behind their trailing reload; the same command from the menu, Cmd+K
    // or the REPEAT TOOL left an open panel showing no repeat (0 rows).
    // `writeRepeatLibrary` now announces the write, and the panel reloads
    // on that.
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
      expect((await readRepeatLibrary(h.host)).repeats).toHaveLength(1);
      // …and so does the panel.
      expect(panel.count("[data-draw-repeat-row]")).toBe(1);
    });

    // The same, in the order the EDITOR has (see blend-panel.dom.test.tsx):
    // the recipe write lands a task after the reload the batch started.
    // This is the case that fails without the announcement.
    it("…and when the recipe write lands AFTER the reload its batch started", async () => {
      await h.host.selection.set([poly("s1")]);
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(panel.count("[data-draw-repeat-row]")).toBe(1);
      await drive(async () => {
        const made = await applyMakeRepeat(slowRecipeWrites(h.host), "grid", {
          columns: 2,
          rows: 1,
        });
        if (made.length !== 1) throw new Error("the repeat was not built");
      }, panel.work);
      expect((await readRepeatLibrary(h.host)).repeats).toHaveLength(2);
      expect(panel.count("[data-draw-repeat-row]")).toBe(2);
    });
  });

  // COVERS: `reload()` on a document with R = 5 repeats among L = 40 plain
  // leaves. Each repeat is one source and one instance (a 2 × 1 grid), so
  // the document is 40 + 5 × 2 = 50 leaves. Nothing is selected unless a
  // line says so.
  describe("reload budgets (R = 5 repeats, L = 40 plain leaves, 50 leaves in all)", () => {
    let h: HeadlessHost;
    /** Walks one reload costs with 0, 1, … RECORDS repeats in the document. */
    const walksByRecords: number[] = [];

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(seedRow("s", RECORDS)));
      h.loadBundle(drawBundle);
      perLeaf = await metadataReadsPerLeaf(h.host);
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
        walksByRecords.push(
          (await panel.costOf(() => plainChange(h, k))).walks,
        );
      }
      unmountAll();
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("the document is the one the budgets name", async () => {
      expect(await leafIds(h)).toHaveLength(PLAIN_LEAVES + RECORDS * 2);
      expect((await readRepeatLibrary(h.host)).repeats).toHaveLength(RECORDS);
    });

    it("ONE WALK PER RELOAD, whatever the record count", () => {
      // Index = records in the document. The links are tallied for every
      // record in one pass over the link index (`repeatInstanceCounts`).
      // As found: [1, 1, 3, 4, 5, 6] — `resolveRepeat` walked once to
      // find "the only repeat the document carries" (skipped when the
      // library holds exactly one), then `repeatLinks(host, record.id)`
      // walked the WHOLE document again for each record.
      expect(walksByRecords).toEqual([1, 1, 1, 1, 1, 1]);
    });

    it("ONE reload = 1 walk = 52 reads + 1 part read", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(panel.cost()).toEqual({
        events: 0,
        reloads: 1,
        walks: 1,
        reads: 2 + leafReads(),
        partReads: 1,
      });

      const one = await panel.costOf(() => plainChange(h, 0));
      expect(one).toEqual({
        events: 1,
        reloads: 1,
        // One walk per document REVISION, shared. As found: 6 — (R + 1).
        walks: 1,
        // The label that names the library's state, 1 tree + 50 getMetadata, in parallel. As found: 306. TARGET 2 —
        // a tree and ONE bulk metadata read (RFI C-65).
        reads: 2 + leafReads(),
        // As found: 8 — the panel, `resolveRepeat`, and EVERY
        // `repeatLinks` call (the recipe is the only index of a clipped
        // instance) each read it: 2 + (R + 1).
        partReads: 1,
      });
      expect(panel.work.count("document.getMetadata")).toBe(leafReads());
    });

    it("a burst of 20 document changes = ONE reload = 52 reads", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(await documentBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20 — no debounce, no cancellation.
        reloads: 1,
        // As found: 120.
        walks: 1,
        // One walk, of the revision the burst ends on. As found: 6 120.
        reads: 2 + leafReads(),
        // As found: 160.
        partReads: 1,
      });
    });

    it("a burst of 20 selection changes = ONE reload = 0 reads", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(await selectionBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20.
        reloads: 1,
        // The DOCUMENT did not change once during this burst. As found:
        // 120.
        walks: 0,
        // The selected leaf's own link is in the walk the mount read.
        // As found: 6 140.
        reads: 0,
        // As found: 160.
        partReads: 1,
      });
    });

    // WAS A BUG (measured, then fixed) — the last reload to FINISH won,
    // not the last to start; see blend-panel.dom.test.tsx for the mechanism.
    // Here the older reload's `setActive(null)` landed after the newer
    // one resolved the selected source to rep-1, and the panel showed "".
    it("the panel ends on the LATEST selection when a slower, older reload is still in flight", async () => {
      const panel = await mountPanel(h, makeRepeatPanel);
      expect(panel.attr(PANEL, "data-draw-repeat-active")).toBe("");
      await selectDuringWalk(h, panel, [poly("s0")]);
      expect(panel.attr(PANEL, "data-draw-repeat-active")).toBe("rep-1");
      expect(panel.cost()).toMatchObject({ reloads: 2, walks: 1 });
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
    let library = await readRepeatLibrary(h.host);
    expect(library.repeats).toHaveLength(1);
    const record = library.repeats[0]!;
    const unclipped = record.instances.length;
    expect(unclipped).toBeLessThan(7);

    // Clip the copies to the frame and Update this.
    await panel.click('[data-draw-repeat-toggle="clip"]');
    expect(
      panel.get<HTMLInputElement>('[data-draw-repeat-toggle="fitToArtboard"]')
        .disabled,
    ).toBe(true);
    await panel.click("[data-draw-repeat-update]");

    library = await readRepeatLibrary(h.host);
    const clipped = library.repeats[0]!;
    expect(clipped.params.count).toBe(8);
    expect(clipped.params.clip).toBe(true);
    // SEVEN copies exist: the original is the eighth position.
    expect(clipped.instances).toHaveLength(7);
    const geometry = await h.host.document.elementGeometry(
      clipped.instances as never,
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
    expect((await readRepeatLibrary(h.host)).repeats).toEqual([]);
    expect(
      await h.host.document.elementGeometry(clipped.instances as never),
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
