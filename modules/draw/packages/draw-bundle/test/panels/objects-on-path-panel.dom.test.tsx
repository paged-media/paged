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

// The OBJECTS ON PATH panel, RENDERED (happy-dom) against the real engine:
// behaviour first (empty state, records, buttons asserted on the
// DOCUMENT), then its reload budgets as counts at the host doors — the
// perf-budgets.spec.ts rules: MEASURED, target beside it, only lowered.
//
// WHAT WAS MEASURED, in one line: one walk of the whole document PER
// RECORD per reload.
//
// WHAT IT IS NOW (the history is beside each budget): one reload per
// burst, one walk per document REVISION out of the shared link index
// (`src/link-index.ts`), one part read per reload, the newest reload
// wins.

import { t } from "@paged-media/strings";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import { metadataReadsPerLeaf } from "../engine-reads";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyMakeObjectsOnPath,
  applyReleaseObjectsOnPath,
  makeObjectsOnPathPanel,
  onPathObjectOf,
  onPathSpineOf,
  readObjectsOnPathLibrary,
  OBJECTS_ON_PATH_PANEL_ID,
  OBJECTS_ON_PATH_PANEL_NOTE,
} from "../../src";
import { openHost } from "../headless/host";
import { pathItem } from "../fixtures/build-idml";
import {
  documentBurst,
  drive,
  emptyDocument,
  leafIds,
  lineItem,
  mountContributed,
  mountPanel,
  panelDocument,
  plainChange,
  poly,
  seedRow,
  selectDuringWalk,
  selectionBurst,
  squareItem,
  teardownPanels,
  unmountAll,
  PLAIN_LEAVES,
  RECORDS,
} from "./harness";
import { covers } from "@paged-media/test-kit";

/** `count` trios: two objects `o<i>` / `q<i>` and, 100 pt below them, the
 *  60 pt open path `l<i>` they are put on. */
const trios = (count: number): string => {
  let lines = "";
  for (let i = 0; i < count; i++) {
    lines += lineItem(`l${i}`, 50 + i * 110, 140, 110 + i * 110, 140);
  }
  return seedRow("o", count) + seedRow("q", count, { x: 70 }) + lines;
};

const trio = (i: number): ElementId[] => [
  poly(`o${i}`),
  poly(`q${i}`),
  poly(`l${i}`), // the PATH goes last
];

const PANEL = "[data-draw-onpath-panel]";

/** Per-leaf `getMetadata` one link walk costs on this engine (RFI C-65:
 *  1 before tree rows carried metadata, 0 after), and what a walk over
 *  this file's 55 leaves therefore reads besides the tree. */
let perLeaf: 0 | 1 = 1;
const leafReads = (): number => 55 * perLeaf;

describe("Objects on path panel — rendered against the engine", () => {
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
      const panel = await mountContributed(h, OBJECTS_ON_PATH_PANEL_ID);
      expect(panel.attr(PANEL, "data-draw-onpath-panel")).toBe("0");
      expect(panel.text()).toContain("Objects on path (0)");
      expect(panel.text()).toContain(
        "Nothing on a path yet. Select some objects, then the path, and choose Move onto path.",
      );
      expect(panel.count("[data-draw-onpath-row]")).toBe(0);
      // Fewer than two selected items: there is no object AND path.
      expect(panel.disabled("[data-draw-onpath-make]")).toBe(true);
      expect(panel.get("[data-draw-onpath-target]").textContent).toBe(
        "The last object you select is used as the path.",
      );
      expect(panel.get("[data-draw-onpath-note]").textContent).toBe(
        t(OBJECTS_ON_PATH_PANEL_NOTE),
      );
    });

    it("THE FLOOR: what a reload costs before the document holds anything", async () => {
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      // The mount's own reload: one tree read (the link index, with no
      // leaf under it) and the library once. As found: the library twice
      // (the panel, then the resolve).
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

  describe("behaviour (2 trios + 40 plain leaves)", () => {
    let h: HeadlessHost;
    const PRISTINE = 6 + PLAIN_LEAVES;
    const transformOf = async (id: ElementId) =>
      (await h.host.document.elementGeometry([id]))[0]?.itemTransform ?? null;
    let home: unknown;

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(trios(2)));
      h.loadBundle(drawBundle);
      home = await transformOf(poly("o0"));
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("the Spacing field appears only for the spacing distribution", async () => {
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      const fields = () =>
        panel
          .all("[data-draw-onpath-field]")
          .map((el) => el.getAttribute("data-draw-onpath-field"));
      expect(fields()).toEqual(["startOffsetPt"]);
      panel.change("[data-draw-onpath-distribute]", "spacing");
      expect(fields()).toEqual(["spacingPt", "startOffsetPt"]);
    });

    it("+ On path MOVES the selected objects onto the path, through the engine", async () => {
      covers("panel:media.paged.draw.panel.objectsOnPath");
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      await drive(() => h.host.selection.set(trio(0)), panel.work);
      // The panel names which selected object is the path: the last one.
      expect(panel.get("[data-draw-onpath-target]").textContent).toContain(
        "· Path · last selected. 2 objects will move onto it.",
      );

      panel.reset();
      await panel.click("[data-draw-onpath-make]");

      // THE DOCUMENT: nothing was created, the objects moved, everything
      // is linked and the recipe is saved.
      expect(await leafIds(h)).toHaveLength(PRISTINE);
      expect(await transformOf(poly("o0"))).not.toEqual(home);
      const library = await readObjectsOnPathLibrary(h.host);
      expect(
        library.associations.map((r) => [
          r.id,
          r.path?.id,
          r.objects.map((o) => o.id),
        ]),
      ).toEqual([["op-1", "l0", ["o0", "q0"]]]);
      expect(
        onPathObjectOf(await h.host.document.getMetadata(poly("o0")))?.onPath,
      ).toBe("op-1");
      expect(
        onPathSpineOf(await h.host.document.getMetadata(poly("l0")))?.onPath,
      ).toBe("op-1");
      // ONE batch (the note's "ONE undo step"), and no refusal.
      expect(panel.work.mutations.map((m) => m.op)).toEqual(["batch"]);
      expect(panel.work.count("log.warn")).toBe(0);

      // THE PANEL followed.
      expect(panel.attr(PANEL, "data-draw-onpath-panel")).toBe("1");
      expect(panel.attr(PANEL, "data-draw-onpath-active")).toBe("op-1");
      expect(panel.text()).toContain("On path 1");
      expect(panel.text()).toContain(
        "2 even · aligned · pivot center (2 objects on the path)",
      );
    });

    it("Update re-distributes with the options above it", async () => {
      covers("panel:media.paged.draw.panel.objectsOnPath");
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      const before = await transformOf(poly("o0"));
      panel.change('[data-draw-onpath-field="startOffsetPt"]', "10");
      await panel.click("[data-draw-onpath-update]");

      const record = (await readObjectsOnPathLibrary(h.host)).associations[0]!;
      expect(record.params.startOffsetPt).toBe(10);
      expect(await transformOf(poly("o0"))).not.toEqual(before);
      expect(panel.text()).toContain("offset 10 pt");
    });

    // WAS A BUG (measured, then fixed) — the same one blend-panel.dom.test.tsx
    // pins, in this panel's copy of the code. With EXACTLY ONE record in
    // the library `resolveObjectsOnPath` answers that record whatever is
    // selected, and every reload ended in `if (saved)
    // setDraft(saved.params)`: the selection change a Make REQUIRES threw
    // away what was typed (the field read "10", the only record's saved
    // value). The form now follows the record (`useFollowedDraft`) and
    // takes its options only when the record, or what is saved for it,
    // changes.
    it("typed options survive the selection change that + On path needs (one record in the library)", async () => {
      expect(
        (await readObjectsOnPathLibrary(h.host)).associations,
      ).toHaveLength(1);
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      const offset = () =>
        panel.value('[data-draw-onpath-field="startOffsetPt"]');
      await drive(() => h.host.selection.set([]), panel.work);
      panel.change('[data-draw-onpath-field="startOffsetPt"]', "25");
      expect(offset()).toBe("25");
      await drive(() => h.host.selection.set(trio(1)), panel.work);
      expect(offset()).toBe("25");
    });

    it("Release puts every object back EXACTLY where it was", async () => {
      covers("panel:media.paged.draw.panel.objectsOnPath");
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      await panel.click("[data-draw-onpath-release]");

      expect((await readObjectsOnPathLibrary(h.host)).associations).toEqual([]);
      expect(await transformOf(poly("o0"))).toEqual(home);
      expect(
        onPathObjectOf(await h.host.document.getMetadata(poly("o0"))),
      ).toBeNull();
      expect(await leafIds(h)).toHaveLength(PRISTINE);
      expect(panel.count("[data-draw-onpath-row]")).toBe(0);
    });

    it("an OPEN panel follows the COMMAND too, not only its own buttons", async () => {
      // The contrast case, as it was found. Five of this panel's siblings
      // went stale when a record was made or removed by the command
      // instead of the panel's button (a recipe write is not an event —
      // see blend-panel.dom.test.tsx). This one was followed both ways even
      // then, because both verbs end in a selection change that lands
      // AFTER the recipe write. A recipe write announces itself now, so
      // it no longer depends on that — pinned so it stays true.
      await h.host.selection.set(trio(1));
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      await drive(() => applyMakeObjectsOnPath(h.host, {}), panel.work);
      expect(panel.count("[data-draw-onpath-row]")).toBe(1);
      const id = (await readObjectsOnPathLibrary(h.host)).associations[0]!.id;

      await drive(
        () => applyReleaseObjectsOnPath(h.host, { onPathId: id }),
        panel.work,
      );
      expect((await readObjectsOnPathLibrary(h.host)).associations).toEqual([]);
      expect(panel.count("[data-draw-onpath-row]")).toBe(0);
    });
  });

  // COVERS: `reload()` on a document with R = 5 associations among L = 40
  // plain leaves. Each association is two objects and one path, so the
  // document is 40 + 5 × 3 = 55 leaves. Nothing is selected unless a line
  // says so.
  describe("reload budgets (R = 5 associations, L = 40 plain leaves, 55 leaves in all)", () => {
    let h: HeadlessHost;
    /** Walks one reload costs with 0, 1, … RECORDS associations. */
    const walksByRecords: number[] = [];

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(trios(RECORDS)));
      h.loadBundle(drawBundle);
      perLeaf = await metadataReadsPerLeaf(h.host);
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      for (let k = 0; k <= RECORDS; k++) {
        if (k > 0) {
          await drive(async () => {
            await h.host.selection.set(trio(k - 1));
            const made = await applyMakeObjectsOnPath(h.host, {});
            if (made.length !== 2)
              throw new Error(`association ${k} was not built`);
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
      expect(await leafIds(h)).toHaveLength(PLAIN_LEAVES + RECORDS * 3);
      expect(
        (await readObjectsOnPathLibrary(h.host)).associations,
      ).toHaveLength(RECORDS);
    });

    it("ONE WALK PER RELOAD, whatever the record count", () => {
      // Index = records in the document. One unfiltered
      // `objectsOnPathLinks`, out of the link index, is tallied for every
      // record at once. As found: [1, 1, 3, 4, 5, 6] —
      // `resolveObjectsOnPath` walked once to find "the only association
      // the document carries" (skipped when the library holds exactly
      // one), then `objectsOnPathLinks(host, record.id)` walked the WHOLE
      // document again for each record.
      expect(walksByRecords).toEqual([1, 1, 1, 1, 1, 1]);
    });

    it("ONE reload = 1 walk = 57 reads", async () => {
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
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
        // The label that names the library's state, 1 tree + 55 getMetadata, in parallel. As found: 336. TARGET 2 —
        // a tree and ONE bulk metadata read (RFI C-65).
        reads: 2 + leafReads(),
        // As found: 2 (the panel, then the resolve).
        partReads: 1,
      });
      expect(panel.work.count("document.getMetadata")).toBe(leafReads());
    });

    it("a burst of 20 document changes = ONE reload = 57 reads", async () => {
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      expect(await documentBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20 — no debounce, no cancellation.
        reloads: 1,
        // As found: 120.
        walks: 1,
        // One walk, of the revision the burst ends on. As found: 6 720.
        reads: 2 + leafReads(),
        // As found: 40.
        partReads: 1,
      });
    });

    it("a burst of 20 selection changes = ONE reload = 0 reads", async () => {
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      expect(await selectionBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20.
        reloads: 1,
        // The DOCUMENT did not change once during this burst. As found:
        // 120.
        walks: 0,
        // The selected leaf's own link is in the walk the mount read.
        // As found: 6 740.
        reads: 0,
        // As found: 40.
        partReads: 1,
      });
    });

    // WAS A BUG (measured, then fixed) — the last reload to FINISH won,
    // not the last to start, and the panel showed "" with an object of
    // op-1 selected; see blend-panel.dom.test.tsx for the mechanism.
    it("the panel ends on the LATEST selection when a slower, older reload is still in flight", async () => {
      const panel = await mountPanel(h, makeObjectsOnPathPanel);
      expect(panel.attr(PANEL, "data-draw-onpath-active")).toBe("");
      await selectDuringWalk(h, panel, [poly("o0")]);
      expect(panel.attr(PANEL, "data-draw-onpath-active")).toBe("op-1");
      expect(panel.cost()).toMatchObject({ reloads: 2, walks: 1 });
    });
  });
});

// DIRECT LAYOUT 24.08 — the acceptance, against the engine: the path is
// selected FIRST and the four markers last, so "last selected" names a
// marker. Change path assigns Fold curve in place; the page shows the path
// and the four numbered destinations before anything moves; Move 4 moves
// the markers (and nothing else); Release puts each one back where it was.
describe("DL-24.08 — Objects on path: the path is named, changed in place and previewed", () => {
  let h: HeadlessHost;
  const FOLD = poly("fold");
  const MARKERS = [0, 1, 2, 3].map((i) => poly(`m${i}`));

  beforeAll(async () => {
    h = await openHost();
    const fold = pathItem("Polygon", "fold", "220 60 300 360", true, [
      { a: [60, 300], r: [160, 220] },
      { a: [360, 300], l: [260, 220] },
    ]).replace('Self="fold"', 'Self="fold" Name="Fold curve"');
    let markers = "";
    for (let i = 0; i < 4; i++)
      markers += squareItem(`m${i}`, 80 + i * 60, 420);
    await h.load(panelDocument(fold + markers));
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  it("DL-24.08 — path selected first, Change path to Fold curve, move four, release: the four start positions come back", async () => {
    const start = await h.host.document.elementGeometry(MARKERS);
    expect(start).toHaveLength(4);
    const panel = await mountPanel(h, makeObjectsOnPathPanel);
    await drive(() => h.host.selection.set([FOLD, ...MARKERS]), panel.work);

    // The selection order makes the last marker the path, and the panel
    // says so.
    expect(
      panel.attr("[data-draw-onpath-target]", "data-draw-onpath-path"),
    ).toBe("m3");
    expect(panel.get("[data-draw-onpath-target]").textContent).toContain(
      "· Path · last selected. 4 objects will move onto it.",
    );

    // Change path: the selected objects are offered; choose Fold curve.
    await panel.click("[data-draw-onpath-change-path]");
    expect(panel.count("[data-draw-onpath-path-choice]")).toBe(5);
    expect(panel.get('[data-draw-onpath-path-choice="fold"]').textContent).toBe(
      "Fold curve",
    );
    await panel.click('[data-draw-onpath-path-choice="fold"]');
    expect(panel.count("[data-draw-onpath-path-choice]")).toBe(0);
    expect(
      panel.attr("[data-draw-onpath-target]", "data-draw-onpath-path"),
    ).toBe("fold");
    expect(panel.get("[data-draw-onpath-target]").textContent).toBe(
      "Fold curve · Path · chosen. 4 objects will move onto it.",
    );
    expect(panel.get("[data-draw-onpath-make]").textContent).toBe(
      "Move 4 objects onto path",
    );

    // Before anything moves: the path outlined, destinations 1–4 numbered.
    const shapes = h.overlayLayers().flatMap((l) => l.shapes);
    expect(shapes.some((x) => "points" in x && x.points.length > 2)).toBe(true);
    expect(
      shapes
        .filter((x) => "kind" in x && x.kind === "text")
        .map((x) => (x as { text: string }).text),
    ).toEqual(["1", "2", "3", "4"]);
    expect(panel.get("[data-draw-onpath-destinations]").textContent).toBe(
      "Positions 1–4 show where the objects will move. Release restores their starting positions.",
    );
    expect(await h.host.document.elementGeometry(MARKERS)).toEqual(start);

    // Move all four.
    await panel.click("[data-draw-onpath-make]");
    const library = await readObjectsOnPathLibrary(h.host);
    expect(library.associations).toHaveLength(1);
    const record = library.associations[0]!;
    expect(record.objects.map((o) => o.id).sort()).toEqual([
      "m0",
      "m1",
      "m2",
      "m3",
    ]);
    expect(onPathSpineOf(await h.host.document.getMetadata(FOLD))?.onPath).toBe(
      record.id,
    );
    // The markers' boxes are in their own space: a move is a new transform.
    const moved = await h.host.document.elementGeometry(MARKERS);
    for (let i = 0; i < 4; i++) {
      expect(moved[i]!.itemTransform).not.toEqual(start[i]!.itemTransform);
    }

    // Release: the four positions are the starting ones.
    await panel.click(
      `[data-draw-onpath-row="${record.id}"] [data-draw-onpath-release]`,
    );
    expect((await readObjectsOnPathLibrary(h.host)).associations).toEqual([]);
    const back = await h.host.document.elementGeometry(MARKERS);
    for (let i = 0; i < 4; i++) {
      expect(back[i]!.id).toEqual(start[i]!.id);
      back[i]!.bounds.forEach((v, k) =>
        expect(v).toBeCloseTo(start[i]!.bounds[k]!, 6),
      );
      const was = start[i]!.itemTransform ?? [1, 0, 0, 1, 0, 0];
      (back[i]!.itemTransform ?? [1, 0, 0, 1, 0, 0]).forEach((v, k) =>
        expect(v).toBeCloseTo(was[k]!, 6),
      );
    }
  });
});
