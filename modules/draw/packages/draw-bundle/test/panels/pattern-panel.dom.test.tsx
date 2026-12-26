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

// The PATTERN OPTIONS panel, RENDERED (happy-dom) against the real engine:
// behaviour first (empty state, records, buttons asserted on the
// DOCUMENT), then its reload budgets as counts at the host doors — the
// perf-budgets.spec.ts rules: MEASURED, target beside it, only lowered.
//
// WHAT WAS MEASURED, in one line: TWO walks of the whole document per
// reload, whatever the record count — this panel did NOT walk per
// record (`patternLinks` is called once, unfiltered, and tallied).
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
  applyMakePattern,
  applyReleasePattern,
  makePatternPanel,
  patternLinks,
  patternSourceOf,
  patternTileOf,
  readPatternLibrary,
  PATTERN_PANEL_ID,
  PATTERN_PANEL_NOTE,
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
  poly,
  propertyOf,
  seedRow,
  selectDuringWalk,
  selectionBurst,
  slowRecipeWrites,
  teardownPanels,
  unmountAll,
  PLAIN_LEAVES,
  RECORDS,
} from "./harness";
import { covers } from "@paged-media/test-kit";

const PANEL = "[data-draw-pattern-panel]";

/** Per-leaf `getMetadata` one link walk costs on this engine (RFI C-65:
 *  1 before tree rows carried metadata, 0 after), and what a walk over
 *  this file's 50 leaves therefore reads besides the tree. */
let perLeaf: 0 | 1 = 1;
const leafReads = (): number => 50 * perLeaf;

describe("Pattern options panel — rendered against the engine", () => {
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
      const panel = await mountContributed(h, PATTERN_PANEL_ID);
      expect(panel.attr(PANEL, "data-draw-pattern-panel")).toBe("0");
      expect(panel.text()).toContain("Patterns (0)");
      expect(panel.text()).toContain(
        "No patterns yet. Select artwork and choose + From selection.",
      );
      expect(panel.count("[data-draw-pattern-row]")).toBe(0);
      expect(panel.disabled("[data-draw-pattern-make]")).toBe(true);
      // The not-a-swatch boundary is on screen, verbatim.
      expect(panel.get("[data-draw-pattern-note]").textContent).toBe(
        t(PATTERN_PANEL_NOTE),
      );
      // No v0 tiles in this document, so no legacy line.
      expect(panel.count("[data-draw-pattern-legacy]")).toBe(0);
    });

    it("THE FLOOR: what a reload costs before the document holds anything", async () => {
      const panel = await mountPanel(h, makePatternPanel);
      // The mount's own reload: one tree read (the link index, with no
      // leaf under it) and the library once. As found: TWO tree reads —
      // the resolve's walk and the tally's — and the library twice, for
      // a document with nothing in it.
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

    it("+ From selection bakes, through the engine, what the form holds", async () => {
      covers("panel:media.paged.draw.panel.pattern");
      const panel = await mountPanel(h, makePatternPanel);
      await drive(() => h.host.selection.set([poly("s0")]), panel.work);
      expect(panel.disabled("[data-draw-pattern-make]")).toBe(false);
      panel.change('[data-draw-pattern-field="columns"]', "2");
      panel.change('[data-draw-pattern-field="rows"]', "1");

      panel.reset();
      await panel.click("[data-draw-pattern-make]");

      // THE DOCUMENT: one tile, linked both ways, the recipe saved.
      expect(await leafIds(h)).toHaveLength(PRISTINE + 1);
      const library = await readPatternLibrary(h.host);
      expect(
        library.fields.map((f) => [
          f.id,
          f.params.layout,
          f.params.columns,
          f.params.rows,
        ]),
      ).toEqual([["pat-1", "grid", 2, 1]]);
      expect(
        patternSourceOf(await h.host.document.getMetadata(poly("s0")))?.pattern,
      ).toBe("pat-1");
      const tiles = [];
      for (const id of await leafIds(h)) {
        const tile = patternTileOf(await h.host.document.getMetadata(id));
        if (tile) tiles.push(tile.pattern);
      }
      expect(tiles).toEqual(["pat-1"]);
      // ONE batch, and no refusal. It was two until the bake named what
      // it inserted (`bindCreated`), and the panel's note said "TWO undo
      // steps each" for a while after; it says ONE now, and the count and
      // the words are pinned together here.
      expect(panel.work.mutations.map((m) => m.op)).toEqual(["batch"]);
      expect(panel.work.count("log.warn")).toBe(0);
      expect(t(PATTERN_PANEL_NOTE)).toContain(
        "Making, re-planning, releasing and deleting the copies and saving the swatch are one undo step each",
      );
      expect(t(PATTERN_PANEL_NOTE)).not.toContain("two undo steps");

      // THE PANEL followed.
      expect(panel.attr(PANEL, "data-draw-pattern-panel")).toBe("1");
      expect(panel.attr(PANEL, "data-draw-pattern-active")).toBe("pat-1");
      expect(panel.text()).toContain("Pattern 1");
      expect(panel.text()).toContain(
        "Grid · 2 × 1 (1 copy requested, 1 placed)",
      );
    });

    it("Re-plan rebuilds the field with the options above it", async () => {
      covers("panel:media.paged.draw.panel.pattern");
      const panel = await mountPanel(h, makePatternPanel);
      panel.change('[data-draw-pattern-field="columns"]', "3");
      await panel.click("[data-draw-pattern-replan]");

      expect((await readPatternLibrary(h.host)).fields[0]!.params.columns).toBe(
        3,
      );
      expect(await leafIds(h)).toHaveLength(PRISTINE + 2);
      expect(panel.text()).toContain(
        "Grid · 3 × 1 (2 copies requested, 2 placed)",
      );
    });

    // WAS A BUG (measured, then fixed) — the same one blend-panel.dom.test.tsx
    // pins, in this panel's copy of the code. With EXACTLY ONE field in
    // the library `resolvePatternField` answers that field whatever is
    // selected, and every reload ended in `if (saved)
    // setDraft(saved.params)`: the selection change a bake REQUIRES threw
    // away what was typed (the field read "3", the only field's saved
    // value). The form now follows the record (`useFollowedDraft`) and
    // takes its options only when the record, or what is saved for it,
    // changes.
    it("typed options survive the selection change that a bake needs (one field in the library)", async () => {
      expect((await readPatternLibrary(h.host)).fields).toHaveLength(1);
      const panel = await mountPanel(h, makePatternPanel);
      const columns = () => panel.value('[data-draw-pattern-field="columns"]');
      await drive(() => h.host.selection.set([]), panel.work);
      panel.change('[data-draw-pattern-field="columns"]', "7");
      expect(columns()).toBe("7");
      await drive(() => h.host.selection.set([poly("s1")]), panel.work);
      expect(columns()).toBe("7");
    });

    it("Delete tiles un-bakes: the copies and the recipe go, the source stays", async () => {
      const panel = await mountPanel(h, makePatternPanel);
      await panel.click("[data-draw-pattern-unbake]");

      expect(await leafIds(h)).toHaveLength(PRISTINE);
      expect((await readPatternLibrary(h.host)).fields).toEqual([]);
      expect(
        patternSourceOf(await h.host.document.getMetadata(poly("s0"))),
      ).toBeNull();
      expect(panel.count("[data-draw-pattern-row]")).toBe(0);
      expect(panel.attr(PANEL, "data-draw-pattern-panel")).toBe("0");
    });

    it("Release drops the recipe and the links, and keeps the artwork", async () => {
      covers("panel:media.paged.draw.panel.pattern");
      await h.host.selection.set([poly("s2")]);
      const tiles = await applyMakePattern(h.host, { columns: 2, rows: 1 });
      expect(tiles).toHaveLength(1);
      const panel = await mountPanel(h, makePatternPanel);
      expect(panel.count("[data-draw-pattern-row]")).toBe(1);

      await panel.click("[data-draw-pattern-release]");

      expect((await readPatternLibrary(h.host)).fields).toEqual([]);
      expect(
        patternSourceOf(await h.host.document.getMetadata(poly("s2"))),
      ).toBeNull();
      expect(
        patternTileOf(await h.host.document.getMetadata(tiles[0]!)),
      ).toBeNull();
      // The copy is ordinary artwork now — it is still there.
      expect(await leafIds(h)).toHaveLength(PRISTINE + 1);
      expect(panel.count("[data-draw-pattern-row]")).toBe(0);
    });

    // WAS A BUG (measured, then fixed) — the one blend-panel.dom.test.tsx
    // explains, seen from the other end: a recipe write is not an event.
    // A BAKE happened to be followed (`applyMakePattern` saves the recipe
    // before it emits), but `applyReleasePattern` drops the recipe AFTER
    // its last mutation, so the reload that mutation triggered still read
    // the field. The panel's own Release button hid it behind its
    // trailing reload; the same command from the menu or Cmd+K left an
    // open panel showing a field that no longer existed (1 row).
    // `writePatternLibrary` now announces the write, and the panel
    // reloads on that.
    it("an OPEN panel drops a field released by the COMMAND, not only by its own button", async () => {
      await h.host.selection.set([poly("s1")]);
      expect(
        await applyMakePattern(h.host, { columns: 2, rows: 1 }),
      ).toHaveLength(1);
      const panel = await mountPanel(h, makePatternPanel);
      expect(panel.count("[data-draw-pattern-row]")).toBe(1);
      const field = (await readPatternLibrary(h.host)).fields[0]!.id;

      await drive(
        () => applyReleasePattern(h.host, { patternId: field }),
        panel.work,
      );

      // The document has let go of it…
      expect((await readPatternLibrary(h.host)).fields).toEqual([]);
      // …and so has the panel.
      expect(panel.count("[data-draw-pattern-row]")).toBe(0);
    });

    // The same, in the order the EDITOR has (see blend-panel.dom.test.tsx):
    // the recipe write lands a task after the reload the mutation
    // started. This is the case that fails without the announcement —
    // with the headless engine's synchronous replies the whole command
    // is over before that reload starts.
    it("…and when the recipe write lands AFTER the reload its mutation started", async () => {
      await h.host.selection.set([poly("s1")]);
      expect(
        await applyMakePattern(h.host, { columns: 2, rows: 1 }),
      ).toHaveLength(1);
      const panel = await mountPanel(h, makePatternPanel);
      expect(panel.count("[data-draw-pattern-row]")).toBe(1);
      const field = (await readPatternLibrary(h.host)).fields[0]!.id;

      await drive(
        () =>
          applyReleasePattern(slowRecipeWrites(h.host), { patternId: field }),
        panel.work,
      );

      expect((await readPatternLibrary(h.host)).fields).toEqual([]);
      expect(panel.count("[data-draw-pattern-row]")).toBe(0);
    });
  });

  // COVERS: `reload()` on a document with R = 5 fields among L = 40 plain
  // leaves. Each field is one source and one tile (a 2 × 1 grid), so the
  // document is 40 + 5 × 2 = 50 leaves. Nothing is selected unless a line
  // says so.
  describe("reload budgets (R = 5 fields, L = 40 plain leaves, 50 leaves in all)", () => {
    let h: HeadlessHost;
    /** Walks one reload costs with 0, 1, … RECORDS fields in the document. */
    const walksByRecords: number[] = [];

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(seedRow("s", RECORDS)));
      h.loadBundle(drawBundle);
      perLeaf = await metadataReadsPerLeaf(h.host);
      const panel = await mountPanel(h, makePatternPanel);
      for (let k = 0; k <= RECORDS; k++) {
        if (k > 0) {
          await drive(async () => {
            await h.host.selection.set([poly(`s${k - 1}`)]);
            const made = await applyMakePattern(h.host, {
              columns: 2,
              rows: 1,
            });
            if (made.length !== 1) throw new Error(`field ${k} was not baked`);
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
      expect((await readPatternLibrary(h.host)).fields).toHaveLength(RECORDS);
    });

    it("ONE WALK PER RELOAD, whatever the record count", () => {
      // Index = fields in the document. One unfiltered `patternLinks`,
      // out of the link index, serves the resolve and the tally both.
      // As found: [2, 1, 2, 2, 2, 2] — `resolvePatternField` walked once
      // to find "the only field the document carries" (skipped when the
      // library holds exactly one — hence the 1), then the tally walked
      // the same leaves again.
      expect(walksByRecords).toEqual([1, 1, 1, 1, 1, 1]);
    });

    it("ONE reload = 1 walk = 52 reads", async () => {
      const panel = await mountPanel(h, makePatternPanel);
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
        // One walk per document REVISION, shared. As found: 2 — the
        // resolve's, then the tally's.
        walks: 1,
        // The label that names the library's state, 1 tree + 50 getMetadata, in parallel. As found: 102. TARGET 2 —
        // a tree and ONE bulk metadata read (RFI C-65).
        reads: 2 + leafReads(),
        // As found: 2 (the panel, then the resolve).
        partReads: 1,
      });
      expect(panel.work.count("document.getMetadata")).toBe(leafReads());
    });

    it("a burst of 20 document changes = ONE reload = 52 reads", async () => {
      const panel = await mountPanel(h, makePatternPanel);
      expect(await documentBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20 — no debounce, no cancellation.
        reloads: 1,
        // As found: 40.
        walks: 1,
        // One walk, of the revision the burst ends on. As found: 2 040.
        reads: 2 + leafReads(),
        // As found: 40.
        partReads: 1,
      });
    });

    it("a burst of 20 selection changes = ONE reload = 0 reads", async () => {
      const panel = await mountPanel(h, makePatternPanel);
      expect(await selectionBurst(h, panel)).toEqual({
        events: 20,
        // As found: 20.
        reloads: 1,
        // The DOCUMENT did not change once during this burst. As found:
        // 40.
        walks: 0,
        // The selected leaf's own link is in the walk the mount read.
        // As found: 2 060.
        reads: 0,
        // As found: 40.
        partReads: 1,
      });
    });

    // WAS A BUG (measured, then fixed) — the last reload to FINISH won,
    // not the last to start, and the panel showed "" with a source of
    // pat-1 selected; see blend-panel.dom.test.tsx for the mechanism.
    it("the panel ends on the LATEST selection when a slower, older reload is still in flight", async () => {
      const panel = await mountPanel(h, makePatternPanel);
      expect(panel.attr(PANEL, "data-draw-pattern-active")).toBe("");
      await selectDuringWalk(h, panel, [poly("s0")]);
      expect(panel.attr(PANEL, "data-draw-pattern-active")).toBe("pat-1");
      expect(panel.cost()).toMatchObject({ reloads: 2, walks: 1 });
    });
  });
});

// DIRECT LAYOUT 24.05 — the acceptance, against the engine: a brick
// pattern saved twice, in two copies of the file (two hosts), once with
// each After saving choice. Each file is then REOPENED (exported as
// .paged, loaded into a fresh host) and a frame is filled with its
// swatch: both paint the same tiles, at full opacity (the copies were
// dimmed only as a preview). Only Keep copies retains the copies, and its
// field reopens in the panel with the saved spacing.
describe("DL-24.05 — Pattern options: one Save, remove or keep the copies", () => {
  const field = (name: string) => `[data-draw-pattern-field="${name}"]`;

  /** Reopen `bytes`, fill the seed square with `swatch` and draw it. */
  async function paintedBy(bytes: Uint8Array, swatch: string) {
    const h = await openHost();
    try {
      await h.load(bytes);
      const kinds = (
        (await h.host.document.collection("swatches")) as {
          selfId: string;
          kind: string;
        }[]
      ).filter((sw) => sw.selfId === swatch);
      expect(kinds.map((sw) => sw.kind)).toEqual(["pattern"]);
      const out = await h.host.document.mutate({
        op: "setElementProperty",
        args: {
          elementId: poly("p0"),
          path: "frameFillColor",
          value: { type: "colorRef", value: swatch },
        },
      });
      expect(out.applied).toBe(true);
      const shot = await h.host.render.element(poly("p0"), {
        dpi: 144,
        format: "rgba",
        marginPt: 0,
      });
      return shot!;
    } finally {
      h.dispose();
    }
  }

  async function saveOnce(after: "remove" | "keep") {
    const h = await openHost();
    try {
      await h.load(panelDocument(seedRow("s", 1)));
      h.loadBundle(drawBundle);
      const panel = await mountPanel(h, makePatternPanel);
      await drive(() => h.host.selection.set([poly("s0")]), panel.work);
      panel.change("[data-draw-pattern-layout]", "brick");
      panel.change(field("spacingX"), "-2");
      panel.change(field("spacingY"), "4");
      panel.change(field("offset"), "50");
      panel.change(field("columns"), "3");
      panel.change(field("rows"), "2");
      panel.change(field("dim"), "40");
      expect(
        panel.attr("[data-draw-pattern-dim-preview-only]", "checked"),
      ).not.toBeNull();
      await panel.click("[data-draw-pattern-make]");
      const id = (await readPatternLibrary(h.host)).fields[0]!.id;
      const tiles = (await patternLinks(h.host, id)).tiles;
      expect(tiles).toHaveLength(5);
      // While editing, the copies are dimmed.
      expect(
        JSON.stringify(await propertyOf(h, tiles[0]!.id, "frameOpacity")),
      ).toContain("40");

      // The choice, its result in words, and the Save that says it.
      await panel.click(`[data-draw-pattern-after="${after}"]`);
      expect(panel.get("[data-draw-pattern-after-result]").textContent).toBe(
        after === "remove"
          ? "Saving removes 5 copies; the original stays."
          : "Saving keeps 5 copies as editable artwork at full opacity.",
      );
      expect(panel.get("[data-draw-pattern-idml-note]").textContent).toBe(
        "The original stays. IDML displays a fallback color for this pattern.",
      );
      expect(panel.get("[data-draw-pattern-save]").textContent).toBe(
        after === "remove"
          ? "Save swatch and remove copies"
          : "Save swatch and keep copies",
      );
      await panel.click("[data-draw-pattern-save]");

      const swatch = (
        (await h.host.document.collection("swatches")) as {
          selfId: string;
          kind: string;
        }[]
      ).find((sw) => sw.kind === "pattern")!;
      expect(swatch).toBeDefined();
      const left = (await patternLinks(h.host, id)).tiles;
      const opacities = await Promise.all(
        left.map((tile) => propertyOf(h, tile.id, "frameOpacity")),
      );
      const fields = (await readPatternLibrary(h.host)).fields;

      // Reopen the panel: a kept field comes back with its settings.
      unmountAll();
      const again = await mountPanel(h, makePatternPanel);
      await drive(() => h.host.selection.set([poly("s0")]), again.work);
      const reopened =
        fields.length > 0
          ? {
              layout: again.value("[data-draw-pattern-layout]"),
              spacingX: again.value(field("spacingX")),
              spacingY: again.value(field("spacingY")),
              offset: again.value(field("offset")),
              dim: again.value(field("dim")),
            }
          : null;
      const bytes = (await h.exportDocument("paged")).bytes;
      return {
        swatch: swatch.selfId,
        fields,
        copies: left.length,
        opacities,
        reopened,
        bytes,
      };
    } finally {
      unmountAll();
      h.dispose();
    }
  }

  it("DL-24.05 — save a brick pattern once with each exit choice: same spacing, full opacity, only Keep copies retains the copies", async () => {
    const removed = await saveOnce("remove");
    const kept = await saveOnce("keep");

    // Only Keep copies retains the copies, rebuilt at full opacity; its
    // field reopens with the saved spacing.
    expect(removed.copies).toBe(0);
    expect(removed.fields).toHaveLength(0);
    expect(kept.copies).toBe(5);
    for (const opacity of kept.opacities) {
      expect(JSON.stringify(opacity ?? null)).not.toContain("40");
    }
    expect(kept.fields[0]!.params).toMatchObject({
      layout: "brick",
      spacing: [-2, 4],
      offset: 0.5,
      dim: 100,
    });
    expect(kept.reopened).toEqual({
      layout: "brick",
      spacingX: "-2",
      spacingY: "4",
      offset: "50",
      dim: "100",
    });

    // Both files reopen with the swatch, and it paints the same tiles at
    // full opacity.
    expect(removed.swatch).toBe(kept.swatch);
    const a = await paintedBy(removed.bytes, removed.swatch);
    const b = await paintedBy(kept.bytes, kept.swatch);
    expect(a.widthPx).toBe(b.widthPx);
    expect(a.heightPx).toBe(b.heightPx);
    expect(Buffer.from(a.rgba!).equals(Buffer.from(b.rgba!))).toBe(true);
    let maxAlpha = 0;
    for (let i = 3; i < a.rgba!.length; i += 4)
      maxAlpha = Math.max(maxAlpha, a.rgba![i]!);
    expect(maxAlpha).toBe(255);
  });
});
