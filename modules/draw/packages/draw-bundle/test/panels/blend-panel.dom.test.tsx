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

// The BLEND OPTIONS panel, RENDERED (happy-dom) against the real engine.
//
// Three parts, a host each:
//   · AN EMPTY DOCUMENT — the component the bundle contributed, mounted
//     against a page with nothing on it.
//   · BEHAVIOUR — the records the bundle's own command created, and the
//     buttons calling through to the engine (asserted on the DOCUMENT,
//     never on a mock).
//   · RELOAD BUDGETS — what one reload, and a burst of them, costs at the
//     host doors. The rules are perf-budgets.spec.ts's: a budget is a
//     COUNT, written down as MEASURED with its target beside it, and only
//     ever lowered.
//
// A reload is one lookup of the document's recipes (engine ADR 1551),
// whatever the document holds; as found it was a walk of the whole document
// per record. One reload per burst, and the newest reload wins.

import { t } from "@paged-media/strings";
import { act, fireEvent } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyMakeBlend,
  applyReplaceBlendSpine,
  applyUpdateBlend,
  makeBlendPanel,
  BLEND_DEFAULTS,
  BLEND_PANEL_ID,
  BLEND_PANEL_NOTE,
  recipeFor,
  recipesOfKind,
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
  seedRow,
  selectDuringReload,
  selectionBurst,
  teardownPanels,
  unmountAll,
  PLAIN_LEAVES,
  RECORDS,
} from "./harness";
import { covers } from "@paged-media/test-kit";
import { pathItem } from "../fixtures/build-idml";
import { recipeIdOf } from "../recipe-records";

/** `count` key pairs: `a<i>` and, 60 pt to its right, `b<i>`. */
const keyPairs = (count: number): string =>
  seedRow("a", count) + seedRow("b", count, { x: 100 });

const PANEL = "[data-draw-blend-panel]";

describe("Blend options panel — rendered against the engine", () => {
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
      const panel = await mountContributed(h, BLEND_PANEL_ID);
      expect(panel.attr(PANEL, "data-draw-blend-panel")).toBe("0");
      expect(panel.attr(PANEL, "data-draw-blend-active")).toBe("");
      expect(panel.text()).toContain("Blends (0)");
      expect(panel.text()).toContain(
        "No blends yet. Select two objects and choose + Blend.",
      );
      expect(panel.count("[data-draw-blend-row]")).toBe(0);
      // Nothing is selected, so there is nothing to blend — and the panel
      // says what the button needs.
      expect(panel.disabled("[data-draw-blend-make]")).toBe(true);
      expect(panel.get("[data-draw-blend-make-hint]").textContent).toBe(
        "Select two objects to blend.",
      );
      // The honesty note is on screen, verbatim.
      expect(panel.get("[data-draw-blend-note]").textContent).toBe(
        t(BLEND_PANEL_NOTE),
      );
    });

    it("THE FLOOR: what a reload costs before the document holds anything", async () => {
      const panel = await mountPanel(h, makeBlendPanel);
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

  describe("behaviour (3 key pairs + 40 plain leaves)", () => {
    let h: HeadlessHost;
    const PRISTINE = 6 + PLAIN_LEAVES;

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(keyPairs(3)));
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    it("the form previews the PLAN as it is typed, and writes nothing", async () => {
      const panel = await mountPanel(h, makeBlendPanel);
      expect(
        panel.attr("[data-draw-blend-preview]", "data-draw-blend-preview"),
      ).toBe(String(BLEND_DEFAULTS.steps));
      panel.reset();
      panel.change('[data-draw-blend-field="steps"]', "7");
      expect(
        panel.attr("[data-draw-blend-preview]", "data-draw-blend-preview"),
      ).toBe("7");
      // Specified Distance swaps the Steps field for a distance one.
      panel.change("[data-draw-blend-spacing]", "distance");
      expect(panel.count('[data-draw-blend-field="steps"]')).toBe(0);
      expect(panel.count('[data-draw-blend-field="distancePt"]')).toBe(1);
      // Typing is local state: no door was touched, the document least of
      // all (the catalog's "live preview" is a preview of the plan). The
      // host's NumericField rendering is a widget, not a door.
      expect(
        Object.keys(panel.work.calls).filter((k) => !k.startsWith("widgets.")),
      ).toEqual([]);
      expect(await leafIds(h)).toHaveLength(PRISTINE);
    });

    it("+ Blend builds, through the engine, what the form holds", async () => {
      covers("panel:media.paged.draw.panel.blend");
      const panel = await mountPanel(h, makeBlendPanel);
      await drive(
        () => h.host.selection.set([poly("a0"), poly("b0")]),
        panel.work,
      );
      expect(panel.disabled("[data-draw-blend-make]")).toBe(false);
      panel.change('[data-draw-blend-field="steps"]', "2");

      panel.reset();
      await panel.click("[data-draw-blend-make]");

      // THE DOCUMENT: two intermediates, the keys linked, the recipe saved.
      expect(await leafIds(h)).toHaveLength(PRISTINE + 2);
      const library = await recipesOfKind(h.host, "blend");
      expect(library.map((b) => [b.id, b.blend!.steps, b.made.length])).toEqual(
        [["bl-1", 2, 2]],
      );
      expect(await recipeIdOf(h.host, "blend", poly("a0"))).toBe("bl-1");
      for (const step of library[0]!.made) {
        expect(await recipeIdOf(h.host, "blend", step)).toBe("bl-1");
      }
      // ONE operation (the panel note's "ONE undo step"), and no refusal.
      expect(panel.work.mutations.map((m) => m.op)).toEqual(["makeBlend"]);
      expect(panel.work.count("log.warn")).toBe(0);

      // THE PANEL followed.
      expect(panel.attr(PANEL, "data-draw-blend-panel")).toBe("1");
      expect(panel.count("[data-draw-blend-row]")).toBe(1);
      expect(panel.text()).toContain("Blend 1");
      expect(panel.text()).toContain("2 steps (2 intermediates placed)");

      // ONE reload for the click: the operation's document event and the
      // selection the command sets are two requests for it.
      expect(panel.cost().events).toBe(2);
      expect(panel.cost().reloads).toBe(1);
    });

    it("Update rebuilds the record with the options above it", async () => {
      covers("panel:media.paged.draw.panel.blend");
      const panel = await mountPanel(h, makeBlendPanel);
      panel.change('[data-draw-blend-field="steps"]', "4");
      await panel.click("[data-draw-blend-update]");

      const library = await recipesOfKind(h.host, "blend");
      expect(library[0]!.blend!.steps).toBe(4);
      expect(library[0]!.made).toHaveLength(4);
      expect(await leafIds(h)).toHaveLength(PRISTINE + 4);
      expect(panel.text()).toContain("4 steps (4 intermediates placed)");
    });

    // WAS A BUG (measured, then fixed). With EXACTLY ONE record in the
    // library `resolveBlend` answers that record whatever is selected, and
    // every reload ended in `if (saved) setDraft(saved.blend!)` — so every
    // selection change and every document change threw away what was
    // typed into the form. The selection change here is the one "+ Blend"
    // REQUIRES (it needs two selected objects), so a second blend could
    // not be built with options typed beforehand: the form showed the
    // first blend's again ("4"), and that is what got built. The form now
    // FOLLOWS the record (`useFollowedDraft`): it takes the saved options
    // when the record it follows, or what is saved for it, changes — not
    // on every reload.
    it("typed options survive the selection change that + Blend needs (one record in the library)", async () => {
      expect(await recipesOfKind(h.host, "blend")).toHaveLength(1);
      const panel = await mountPanel(h, makeBlendPanel);
      const steps = () =>
        panel.get<HTMLInputElement>('[data-draw-blend-field="steps"] input')
          .value;
      await drive(() => h.host.selection.set([]), panel.work);
      panel.change('[data-draw-blend-field="steps"]', "9");
      expect(steps()).toBe("9");
      await drive(
        () => h.host.selection.set([poly("a1"), poly("b1")]),
        panel.work,
      );
      expect(steps()).toBe("9");
      // A document change that touches no record leaves it alone too.
      await drive(() => plainChange(h, 3), panel.work);
      expect(steps()).toBe("9");
    });

    it("the form still takes the saved options when what is SAVED changes", async () => {
      const panel = await mountPanel(h, makeBlendPanel);
      const steps = () =>
        panel.get<HTMLInputElement>('[data-draw-blend-field="steps"] input')
          .value;
      expect(steps()).toBe("4");
      // An update from OUTSIDE the panel — the command, with its own
      // options — is a change to the record this form follows.
      await drive(
        () => applyUpdateBlend(h.host, { blendId: "bl-1", steps: 3 }),
        panel.work,
      );
      expect((await recipesOfKind(h.host, "blend"))[0]!.blend!.steps).toBe(3);
      expect(steps()).toBe("3");
      await drive(
        () => applyUpdateBlend(h.host, { blendId: "bl-1", steps: 4 }),
        panel.work,
      );
      expect(steps()).toBe("4");
    });

    it("Release removes the intermediates and the record, and keeps the keys", async () => {
      covers("panel:media.paged.draw.panel.blend");
      const panel = await mountPanel(h, makeBlendPanel);
      await panel.click("[data-draw-blend-release]");

      expect(await recipesOfKind(h.host, "blend")).toEqual([]);
      expect(await leafIds(h)).toHaveLength(PRISTINE);
      expect(await recipeIdOf(h.host, "blend", poly("a0"))).toBeNull();
      expect(panel.count("[data-draw-blend-row]")).toBe(0);
      expect(panel.attr(PANEL, "data-draw-blend-panel")).toBe("0");
    });

    // The panel reloads on document and selection events, so what a command
    // of the menu or Cmd+K does shows as well.
    it("an OPEN panel shows a blend built by the COMMAND, not only by its own button", async () => {
      await h.host.selection.set([poly("a2"), poly("b2")]);
      const panel = await mountPanel(h, makeBlendPanel);
      await drive(async () => {
        const made = await applyMakeBlend(h.host, {
          spacing: "steps",
          steps: 1,
        });
        if (made.length !== 1) throw new Error("the blend was not built");
      }, panel.work);
      // The document has it…
      expect(await recipesOfKind(h.host, "blend")).toHaveLength(1);
      // …and so does the panel.
      expect(panel.count("[data-draw-blend-row]")).toBe(1);
    });
  });

  // COVERS: `reload()` on a document with R = 5 blends among L = 40 plain
  // leaves. Each blend is two keys and one intermediate, so the document
  // is 40 + 5 × 3 = 55 leaves. Nothing is selected unless a line says so.
  describe("the measured plan and the two orders", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      // Keys a0 (40, 40) and b0 (100, 40), 20 pt squares, so the
      // straight default spine runs 60 pt between their centres; s0 is a
      // longer curve between the same centres that bows down the page.
      const curve = pathItem("Polygon", "s0", "50 50 200 110", true, [
        { a: [50, 50], r: [50, 200] },
        { a: [110, 50], l: [110, 200] },
      ]);
      await h.load(panelDocument(keyPairs(1) + curve));
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());
    afterEach(() => teardownPanels(h));

    /** Every intermediate of the blend: its step index and its centre,
     *  in paint order. */
    const intermediates = async () => {
      const steps = (await recipeFor(h.host, "blend"))!.made;
      const order = await leafIds(h);
      const at = (id: ElementId) =>
        order.findIndex((leaf) => JSON.stringify(leaf) === JSON.stringify(id));
      const out: { index: number; centre: string }[] = [];
      for (const step of [...steps].sort((a, b) => at(a) - at(b))) {
        const table = await h.host.document.pathAnchors(step);
        const xs = table!.anchors.map((a) => a.anchor[0]);
        const ys = table!.anchors.map((a) => a.anchor[1]);
        const mid = (v: number[]) =>
          ((Math.min(...v) + Math.max(...v)) / 2).toFixed(2);
        out.push({
          index: steps.indexOf(step),
          centre: `${mid(xs)},${mid(ys)}`,
        });
      }
      return out;
    };

    it("DL-24.07 — replace the straight spine with a longer curve in Distance mode: the predicted count grows; reverse paint order: every shape keeps its position", async () => {
      await h.host.selection.set([poly("a0"), poly("b0")]);
      await applyMakeBlend(h.host, {
        ...BLEND_DEFAULTS,
        spacing: "distance",
        distancePt: 10,
      });
      const blendId = (await recipesOfKind(h.host, "blend"))[0].id;
      const panel = await mountPanel(h, makeBlendPanel);
      await drive(() => undefined, panel.work);
      expect(panel.value("[data-draw-blend-spacing]")).toBe("distance");

      // The straight spine, measured: 60 pt at every 10 pt.
      const straight = Number(
        panel.attr("[data-draw-blend-shapes]", "data-draw-blend-measured"),
      );
      expect(straight).toBeGreaterThan(0);
      expect(panel.get("[data-draw-blend-preview]").textContent).toContain(
        "along the 60 pt spine",
      );
      expect(panel.get("[data-draw-blend-shapes]").textContent).toBe(
        `2 ends + ${straight} steps · ${straight + 2} shapes`,
      );
      expect(
        panel.attr("[data-draw-blend-travel]", "data-draw-blend-strip-steps"),
      ).toBe(String(straight));

      // The longer curve as the spine: the prediction follows it.
      await drive(
        () => applyReplaceBlendSpine(h.host, { blendId, spineId: poly("s0") }),
        panel.work,
      );
      await drive(() => undefined, panel.work);
      const curved = Number(
        panel.attr("[data-draw-blend-shapes]", "data-draw-blend-measured"),
      );
      expect(curved).toBeGreaterThan(straight);
      // …and it is what the build made.
      expect((await recipeFor(h.host, "blend", blendId))!.made).toHaveLength(
        curved,
      );

      // Reverse paint order: the picture and the note say nothing moves.
      const before = await intermediates();
      expect(before.map((s) => s.index)).toEqual(
        [...before.map((s) => s.index)].sort((a, b) => a - b),
      );
      act(() => {
        fireEvent.click(
          panel.get('[data-draw-blend-toggle="reverseFrontToBack"]'),
        );
      });
      expect(
        panel.attr(
          "[data-draw-blend-paint-order]",
          "data-draw-blend-paint-order",
        ),
      ).toBe("reversed");
      expect(panel.get("[data-draw-blend-order-note]").textContent).toBe(
        "The last shape paints behind the first. Positions stay the same.",
      );
      expect(
        panel.attr("[data-draw-blend-travel]", "data-draw-blend-travel"),
      ).toBe("forward");
      await panel.click("[data-draw-blend-update]");
      const after = await intermediates();
      // The paint order is reversed…
      expect(after.map((s) => s.index)).toEqual(
        [...before.map((s) => s.index)].reverse(),
      );
      // …and every shape is where it was.
      const where = (list: { index: number; centre: string }[]) =>
        Object.fromEntries(list.map((s) => [s.index, s.centre]));
      expect(where(after)).toEqual(where(before));
    });
  });

  describe("reload budgets (R = 5 blends, L = 40 plain leaves, 55 leaves in all)", () => {
    let h: HeadlessHost;
    /** Reads one reload costs with 0, 1, … RECORDS blends. */
    const readsByRecords: number[] = [];

    beforeAll(async () => {
      h = await openHost();
      await h.load(panelDocument(keyPairs(RECORDS)));
      h.loadBundle(drawBundle);
      const panel = await mountPanel(h, makeBlendPanel);
      for (let k = 0; k <= RECORDS; k++) {
        if (k > 0) {
          await drive(async () => {
            await h.host.selection.set([poly(`a${k - 1}`), poly(`b${k - 1}`)]);
            const made = await applyMakeBlend(h.host, {
              spacing: "steps",
              steps: 1,
            });
            if (made.length !== 1) throw new Error(`blend ${k} was not built`);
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
      expect(await leafIds(h)).toHaveLength(PLAIN_LEAVES + RECORDS * 3);
      expect(await recipesOfKind(h.host, "blend")).toHaveLength(RECORDS);
    });

    it("ONE LOOKUP PER RELOAD, whatever the record count", () => {
      // Index = records in the document. As found: 1 to 6 walks of the
      // whole document, one metadata read per leaf each.
      expect(readsByRecords).toEqual([1, 1, 1, 1, 1, 1]);
    });

    it("ONE reload = 1 lookup", async () => {
      const panel = await mountPanel(h, makeBlendPanel);
      const once = { reloads: 1, walks: 0, reads: 1, partReads: 0 };
      expect(panel.cost()).toEqual({ events: 0, ...once });
      const one = await panel.costOf(() => plainChange(h, 0));
      expect(one).toEqual({ events: 1, ...once });
    });

    it("a burst of 20 document changes = ONE reload = 1 lookup", async () => {
      const panel = await mountPanel(h, makeBlendPanel);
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
      const panel = await mountPanel(h, makeBlendPanel);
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

    // WAS A BUG (measured, then fixed). Reloads were not cancelled and not
    // sequenced, so the LAST ONE TO FINISH won rather than the last one to
    // start. A reload that began with nothing selected spent a whole walk
    // inside `resolveBlend` before it called `setActive(null)`; one that
    // began later, with a blend's key selected, resolved in ONE read — and
    // was then overwritten by the older reload when that finally landed.
    // The panel said "no active blend" ("") while a key of bl-1 was
    // selected, and kept saying it until something else triggered a
    // reload. In the editor every read is a worker round trip, so the
    // window is the walk's duration. A reload now holds a ticket and shows
    // nothing once a newer one has started (`src/panels/reload.ts`).
    it("the panel ends on the LATEST selection when a slower, older reload is still in flight", async () => {
      const panel = await mountPanel(h, makeBlendPanel);
      expect(panel.attr(PANEL, "data-draw-blend-active")).toBe("");
      // Reload A (nothing selected) is walking when a key of bl-1 is
      // selected and reload B starts.
      await selectDuringReload(h, panel, [poly("a0")]);
      expect(panel.attr(PANEL, "data-draw-blend-active")).toBe("bl-1");
      // Both reloads started, and they shared ONE walk: B asked for the
      // links while A's walk was out, and got the same one.
      expect(panel.cost()).toMatchObject({ reloads: 2, walks: 0 });
    });
  });
});
