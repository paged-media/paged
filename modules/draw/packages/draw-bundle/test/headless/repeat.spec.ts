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

// REPEATS through the engine wasm the harness boots: make, update, expand
// and release are one undo step each, clipped or not; a clipped repeat is a
// clip group whose frame is its last member; Expand keeps what Release
// removes; the tool steers a repeat and writes once, on release; and what
// cannot be repeated is refused. The placement maths is the engine's
// (`paged-vector-ops`, `paged-canvas/tests/it/recipes.rs`).

import { t } from "@paged-media/strings";
import {
  describe,
  expect,
  it,
  beforeAll,
  afterAll,
  beforeEach,
} from "bun:test";

import type {
  CanvasPointerEvent,
  CommandContribution,
  ElementId,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  createRepeatHandler,
  applyExpandRepeat,
  applyMakeRepeat,
  applyReleaseRepeat,
  applySelectRepeatInstances,
  applyUpdateRepeat,
  repeatRowLabel,
  EXPAND_REPEAT_COMMAND_ID,
  MAKE_GRID_REPEAT_COMMAND_ID,
  MAKE_MIRROR_REPEAT_COMMAND_ID,
  MAKE_RADIAL_REPEAT_COMMAND_ID,
  REPEAT_COMMAND_IDS,
  REPEAT_DEFAULTS,
  REPEAT_PANEL_ID,
  REPEAT_PANEL_NOTE,
  REPEAT_TOOL_IDS,
  RELEASE_REPEAT_COMMAND_ID,
  SELECT_REPEAT_INSTANCES_COMMAND_ID,
  UPDATE_REPEAT_COMMAND_ID,
  recipeFor,
  recipesOfKind,
} from "../../src";
import { transformBounds, type Affine } from "@paged-media/vector-geometry";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { openHost, resetLibrary } from "./host";
import { recipeIdOf, recipeInfo, someItems } from "../recipe-records";

const poly = (id: string): ElementId => ({ kind: "polygon", id }) as ElementId;

const INNER = poly("uinner");
const OUTER = poly("uouter");
const PRISTINE = ["uinner", "uopen", "uouter"];

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

/** Leaf ids in TREE order. Since engine ADR 1010 the tree lists a
 *  pasted-in child under its frame, so a frame holding one is no leaf. */
async function leafIds(h: HeadlessHost): Promise<string[]> {
  const out: string[] = [];
  const walk = (nodes: { id?: { id?: unknown }; children?: unknown[] }[]) => {
    for (const node of nodes) {
      const children = (node.children ?? []) as never[];
      if (children.length > 0) walk(children);
      else if (node.id && typeof node.id.id === "string") out.push(node.id.id);
    }
  };
  walk((await h.host.document.tree()) as never);
  return out;
}

const sortedLeafIds = async (h: HeadlessHost) => (await leafIds(h)).sort();

/** The one group node in the tree (or null) plus its member ids. */
async function groupShape(
  h: HeadlessHost,
): Promise<{ id: string; members: string[]; clip: boolean } | null> {
  let found: { id: string; members: string[]; clip: boolean } | null = null;
  const walk = (
    nodes: {
      id?: { kind?: string; id?: unknown };
      children?: unknown[];
      clip?: boolean;
    }[],
  ) => {
    for (const node of nodes) {
      if (node.id?.kind === "group" && typeof node.id.id === "string") {
        found = {
          id: node.id.id,
          clip: node.clip === true,
          members: ((node.children ?? []) as { id?: { id?: unknown } }[])
            .map((c) => c.id?.id)
            .filter((id): id is string => typeof id === "string"),
        };
        return;
      }
      if (node.children) walk(node.children as never);
    }
  };
  walk((await h.host.document.tree()) as never);
  return found;
}

async function undoTo(h: HeadlessHost, steps: number): Promise<void> {
  for (let i = 0; i < steps; i++) await h.host.document.undo();
}

function pointer(
  pageId: string,
  point: [number, number],
  shift = false,
): CanvasPointerEvent {
  return {
    pageId,
    pagePoint: point,
    docPoint: point,
    modifiers: { shift, alt: false, cmd: false, ctrl: false },
    maxDelta: 0,
    button: 0,
    target: null,
    pressure: 0.5,
    tiltX: 0,
    tiltY: 0,
    pointerType: "mouse",
  } as CanvasPointerEvent;
}

const settle = () => new Promise((r) => setTimeout(r, 40));

describe("draw conformance — REPEATS (radial / grid / mirror, §12.4)", () => {
  // ------------------------------------------------- pure: the model

  // -------------------------------------------------- pure: the wire

  // ------------------------------------------------ the real engine

  describe("against the booted engine", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(F6_RING_PAIR.bytes());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    beforeEach(async () => {
      await h.host.selection.set([]);
      await resetLibrary(h.host, "repeat.json", {
        v: 1,
        repeats: [],
      });
    });

    it("MAKE RADIAL = ONE batch ⇒ ONE undo step (the whole point of this row)", async () => {
      await h.host.selection.set([INNER]);
      const made = await applyMakeRepeat(h.host, "radial", {
        count: 4,
        radiusPt: 120,
        startDeg: -90,
      });
      expect(made).toHaveLength(3);
      const withInstances = await leafIds(h);
      expect(withInstances).toHaveLength(PRISTINE.length + 3);

      // The instances are REAL, PAINTED and LINKED artwork.
      for (const id of made) {
        const geo = await h.host.document.elementGeometry([id]);
        expect(geo).toHaveLength(1);
        expect(await recipeIdOf(h.host, "repeat", id)).toBe("rep-1");
      }
      // The source carries its own link, and the whole thing is ONE
      // group (an UNCLIPPED repeat gets one).
      expect(await recipeIdOf(h.host, "repeat", INNER)).toBe("rep-1");
      const group = await groupShape(h);
      expect(group?.members).toHaveLength(4);

      // …AND ONE undo puts the document back exactly as it was. This is
      // the assertion the whole `bindCreated` seam exists for; every
      // other bake in this repo needs TWO here.
      await h.host.document.undo();
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      expect(await groupShape(h)).toBeNull();
      expect(await recipeIdOf(h.host, "repeat", INNER)).toBeNull();
    });

    it("MAKE GRID and MAKE MIRROR are one undo step too, and place what they say", async () => {
      await h.host.selection.set([INNER]);
      const grid = await applyMakeRepeat(h.host, "grid", {
        columns: 2,
        rows: 2,
        spacing: [10, 10],
      });
      expect(grid).toHaveLength(3); // 2 × 2 minus the source cell
      await h.host.document.undo();
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);

      await resetLibrary(h.host, "repeat.json", {
        v: 1,
        repeats: [],
      });
      await h.host.selection.set([INNER]);
      const mirror = await applyMakeRepeat(h.host, "mirror", { angleDeg: 90 });
      expect(mirror).toHaveLength(1);
      // The image lands beside the source: uinner is x 200..300, so a
      // vertical axis on its right edge puts the copy at x 300..400.
      const geo = await h.host.document.elementGeometry(mirror);
      const [, left, , right] = transformBounds(
        geo[0]!.bounds,
        geo[0]!.itemTransform as Affine,
      );
      expect(left).toBeCloseTo(300, 4);
      expect(right).toBeCloseTo(400, 4);
      await h.host.document.undo();
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("UPDATE = ONE batch ⇒ ONE undo step, and the instances get NEW ids", async () => {
      await h.host.selection.set([INNER]);
      const first = await applyMakeRepeat(h.host, "radial", {
        count: 3,
        radiusPt: 120,
        startDeg: -90,
      });
      expect(first).toHaveLength(2);
      const after = await applyUpdateRepeat(h.host, { count: 5 });
      expect(after).toHaveLength(4);
      // NEW ids — another plugin's metadata on an instance does not
      // survive an update, and the module says so.
      expect(after.map((i) => i.id)).not.toContain(first[0].id);
      // The old ones are GONE, not orphaned.
      expect(await leafIds(h)).not.toContain(first[0].id);
      expect(await h.host.document.elementGeometry([first[0]])).toHaveLength(0);
      // One undo unwinds the whole re-plan back to the FIRST generation.
      await h.host.document.undo();
      const back = await leafIds(h);
      expect(back).toContain(first[0].id);
      expect(back).toHaveLength(PRISTINE.length + 2);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("EXPAND keeps everything; RELEASE keeps only the source. Both = 1 undo step", async () => {
      // EXPAND
      await h.host.selection.set([INNER]);
      const made = await applyMakeRepeat(h.host, "radial", {
        count: 3,
        radiusPt: 120,
        startDeg: -90,
      });
      expect(await applyExpandRepeat(h.host, {})).toBe(true);
      // Every piece of artwork is still there…
      expect(await leafIds(h)).toHaveLength(PRISTINE.length + made.length);
      // …and nothing tracks it.
      expect(await recipeIdOf(h.host, "repeat", INNER)).toBeNull();
      expect(await recipeIdOf(h.host, "repeat", made[0])).toBeNull();
      expect(await recipesOfKind(h.host, "repeat")).toEqual([]);
      await undoTo(h, 2); // the expand, then the make
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);

      // RELEASE
      await resetLibrary(h.host, "repeat.json", {
        v: 1,
        repeats: [],
      });
      await h.host.selection.set([INNER]);
      const again = await applyMakeRepeat(h.host, "radial", {
        count: 3,
        radiusPt: 120,
        startDeg: -90,
      });
      expect(await applyReleaseRepeat(h.host, {})).toBe(again.length);
      // The instances are gone; the SOURCE is untouched and unlinked.
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      expect(await recipeIdOf(h.host, "repeat", INNER)).toBeNull();
      expect(await recipesOfKind(h.host, "repeat")).toEqual([]);
      await undoTo(h, 2); // the release, then the make
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("SELECT INSTANCES puts them on the selection and mutates nothing", async () => {
      await h.host.selection.set([INNER]);
      const made = await applyMakeRepeat(h.host, "radial", {
        count: 3,
        radiusPt: 120,
        startDeg: -90,
      });
      const picked = await applySelectRepeatInstances(h.host, {});
      expect(picked.map((i) => i.id).sort()).toEqual(
        made.map((i) => i.id).sort(),
      );
      const withSources = await applySelectRepeatInstances(h.host, {
        includeSources: true,
      });
      expect(withSources).toHaveLength(made.length + 1);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    // ------------------------------------------------------ clipping

    it("CLIPPING — ONE undo step, ONE clip group of the instances under the clip frame, everything in the tree", async () => {
      await h.host.selection.set([INNER]);
      const made = await applyMakeRepeat(h.host, "radial", {
        count: 4,
        radiusPt: 120,
        startDeg: -90,
        clip: true,
      });
      expect(made).toHaveLength(3);
      const record = (await recipeFor(h.host, "repeat"))!;
      expect(record.aside).not.toBeNull();
      // The instances and the clip frame are ONE clip group, the frame on
      // top (its last member); the source stays outside it.
      const group = await groupShape(h);
      expect(group?.clip).toBe(true);
      expect(group?.members).toEqual([
        ...made.map((id) => String(id.id)),
        record.aside!.id,
      ]);
      expect(group?.members).not.toContain(INNER.id);
      // Every instance is in the tree and carries its link.
      const visible = await leafIds(h);
      for (const id of made) expect(visible).toContain(id.id);
      expect(record.made).toEqual(made);
      // ONE undo step removes all of it.
      await h.host.document.undo();
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("UPDATE crosses the clip boundary BOTH ways, cleaning up the old generation", async () => {
      // unclipped → clipped
      await h.host.selection.set([INNER]);
      const plain = await applyMakeRepeat(h.host, "radial", {
        count: 3,
        radiusPt: 120,
        startDeg: -90,
      });
      expect((await groupShape(h))?.clip).toBe(false);
      const clipped = await applyUpdateRepeat(h.host, { clip: true });
      expect(clipped).toHaveLength(2);
      // The old group is gone with its members; the new instances are a
      // clip group, and the old ids answer nothing.
      expect((await groupShape(h))?.clip).toBe(true);
      for (const id of plain) {
        expect(await h.host.document.elementGeometry([id])).toHaveLength(0);
      }

      // clipped → unclipped: the clip group is dissolved, its instances
      // and frame deleted, in the SAME batch as the new inserts.
      const back = await applyUpdateRepeat(h.host, { clip: false });
      expect(back).toHaveLength(2);
      const now = await leafIds(h);
      for (const id of back) expect(now).toContain(id.id);
      for (const id of clipped) {
        expect(await h.host.document.elementGeometry([id])).toHaveLength(0);
      }
      expect((await recipeFor(h.host, "repeat"))!.aside).toBeNull();
      expect(now).toHaveLength(PRISTINE.length + 2);
      expect((await groupShape(h))?.clip).toBe(false);

      await undoTo(h, 3); // back, clip, build
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("RELEASING a clipped repeat removes the instances AND the clip frame, in one step", async () => {
      await h.host.selection.set([INNER]);
      const made = await applyMakeRepeat(h.host, "radial", {
        count: 4,
        radiusPt: 120,
        startDeg: -90,
        clip: true,
      });
      const record = (await recipeFor(h.host, "repeat"))!;
      expect(record.made).toHaveLength(3);
      expect(await applyReleaseRepeat(h.host, {})).toBe(3);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      for (const id of made) {
        expect(await h.host.document.elementGeometry([id])).toHaveLength(0);
      }
      await undoTo(h, 2); // release, build
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("EXPANDING a clipped repeat keeps the clip group — the group IS the clip", async () => {
      await h.host.selection.set([INNER]);
      const made = await applyMakeRepeat(h.host, "radial", {
        count: 3,
        radiusPt: 120,
        startDeg: -90,
        clip: true,
      });
      expect(await applyExpandRepeat(h.host, {})).toBe(true);
      expect((await groupShape(h))?.clip).toBe(true);
      expect(await h.host.document.elementGeometry([made[0]])).toHaveLength(1);
      expect(await recipeIdOf(h.host, "repeat", made[0])).toBeNull();
      await undoTo(h, 2); // expand, build
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    // ---------------------------------------------- RFI C-23 + refusals

    it("refuses a text frame, an oversized repeat, and an empty selection", async () => {
      // A text frame cannot be repeated: no wire op copies a story and
      // `insertPath` mints Polygons.
      await h.host.selection.set([
        { kind: "textFrame", id: "utext" } as ElementId,
      ]);
      expect(await applyMakeRepeat(h.host, "grid", {})).toEqual([]);

      // The ceiling REFUSES rather than truncating.
      await h.host.selection.set([INNER]);
      expect(
        await applyMakeRepeat(h.host, "grid", {
          columns: 40,
          rows: 40,
          fitToArtboard: false,
        }),
      ).toEqual([]);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);

      // Nothing selected is a no-op, not a throw.
      await h.host.selection.set([]);
      expect(await applyMakeRepeat(h.host, "radial", {})).toEqual([]);
      expect(await applyUpdateRepeat(h.host, {})).toEqual([]);
      expect(await applyExpandRepeat(h.host, {})).toBe(false);
      expect(await applyReleaseRepeat(h.host, {})).toBe(0);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("a COMPOUND source stays compound in every instance", async () => {
      // Make uouter+uinner a compound ring first, then repeat it.
      const { applyMakeCompoundPath } = await import("../../src");
      await h.host.selection.set([OUTER, INNER]);
      await applyMakeCompoundPath(h.host);
      const ring = poly("uouter");
      expect((await h.host.document.pathAnchors(ring))!.subpathStarts).toEqual([
        0, 4,
      ]);
      await h.host.selection.set([ring]);
      // A 2 × 1 grid with a NEGATIVE spacing: the ring is 300 pt wide,
      // so an overlapping step keeps the copy on the 612 pt page (a
      // mirror of it would land at x 400..700 and the artboard fit would
      // drop it — which is the C-23 rule doing its job, not a bug).
      const made = await applyMakeRepeat(h.host, "grid", {
        columns: 2,
        rows: 1,
        spacing: [-250, 0],
      });
      expect(made).toHaveLength(1);
      const copy = await h.host.document.pathAnchors(made[0]);
      expect(copy!.subpathStarts).toEqual([0, 4]);
      expect(copy!.anchors).toHaveLength(8);
      await undoTo(h, 2); // the repeat, then the compound
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("the recipe travels in the `.paged` container part", async () => {
      await h.host.selection.set([INNER]);
      await applyMakeRepeat(h.host, "grid", { columns: 2, rows: 1 });
      const bytes = await h.host.parts.read("repeat.json");
      const library = JSON.parse(new TextDecoder().decode(bytes!));
      expect(library.v).toBe(1);
      expect(library.repeats).toHaveLength(1);
      expect(library.repeats[0].params.kind).toBe("grid");
      expect(library.repeats[0].sources).toEqual([
        { kind: "polygon", id: "uinner" },
      ]);
      // The record joins the build's undo step (draw ADR 375): one undo
      // takes both back, and one redo brings both.
      await undoTo(h, 1);
      expect(await recipesOfKind(h.host, "repeat")).toEqual([]);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    // ------------------------------------------- the on-canvas control

    it("the TOOL steers the selected repeat and commits ONCE, on release", async () => {
      await h.host.selection.set([INNER]);
      const first = await applyMakeRepeat(h.host, "radial", {
        count: 4,
        radiusPt: 120,
        startDeg: -90,
      });
      expect(first).toHaveLength(3);
      const handler = createRepeatHandler(h.host);
      handler.onActivate?.(undefined as never);
      await h.host.selection.set([first[0]]);

      // Press + drag: the pointer places the ring CENTRE. Nothing is
      // committed yet — the drag draws the copies' outlines.
      handler.onPointerDown?.(pointer(F6_RING_PAIR.pageId, [250, 400]));
      await settle();
      handler.onPointerMove?.(pointer(F6_RING_PAIR.pageId, [250, 330]));
      await settle();
      const shapes = h.lastToolPreviews() as unknown as {
        pageId: string;
        anchors: { anchor: [number, number] }[];
      }[];
      expect(shapes).toHaveLength(3);
      expect(shapes[0]!.pageId).toBe(F6_RING_PAIR.pageId);
      // The third of the four lies across the centre from the original.
      const across = shapes[1]!.anchors.map((a) => a.anchor[1]);
      expect((Math.min(...across) + Math.max(...across)) / 2).toBeCloseTo(
        2 * 330 - 250,
        6,
      );
      // …and the DOCUMENT is untouched: no per-move mutation.
      const midway = await leafIds(h);
      expect(midway).toContain(first[0].id);

      handler.onPointerUp?.(pointer(F6_RING_PAIR.pageId, [250, 330]));
      await settle();
      // ONE update ran: the instances were rebuilt with new ids at the
      // steered radius (80 pt from the source centre at y 250).
      const after = (await recipeFor(h.host, "repeat", "rep-1"))!;
      expect(after.made).toHaveLength(3);
      expect(after.made.map((i) => String(i.id))).not.toContain(
        String(first[0].id),
      );
      expect(after.repeat!.radiusPt).toBeCloseTo(80, 6);
      // The overlay is cleared on release.
      expect(h.lastToolPreview()).toBeNull();
      handler.onDeactivate?.("switch");
      await undoTo(h, 2); // the tool's update, then the build
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("the TOOL is a no-op with no repeat selected — it never MAKES one", async () => {
      const handler = createRepeatHandler(h.host);
      handler.onActivate?.(undefined as never);
      await h.host.selection.set([INNER]);
      handler.onPointerDown?.(pointer(F6_RING_PAIR.pageId, [250, 400]));
      await settle();
      handler.onPointerMove?.(pointer(F6_RING_PAIR.pageId, [250, 330]));
      handler.onPointerUp?.(pointer(F6_RING_PAIR.pageId, [250, 330]));
      await settle();
      expect(h.lastToolPreview()).toBeNull();
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      handler.onDeactivate?.("switch");
    });
  });

  // --------------------------------------------- the registration surface

  describe("the contributions", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(F6_RING_PAIR.bytes());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    it("registers the seven commands, and every TITLE carries what the contract cannot", () => {
      expect(REPEAT_COMMAND_IDS).toEqual([
        MAKE_RADIAL_REPEAT_COMMAND_ID,
        MAKE_GRID_REPEAT_COMMAND_ID,
        MAKE_MIRROR_REPEAT_COMMAND_ID,
        UPDATE_REPEAT_COMMAND_ID,
        SELECT_REPEAT_INSTANCES_COMMAND_ID,
        EXPAND_REPEAT_COMMAND_ID,
        RELEASE_REPEAT_COMMAND_ID,
      ]);
      for (const id of [
        MAKE_RADIAL_REPEAT_COMMAND_ID,
        MAKE_GRID_REPEAT_COMMAND_ID,
        MAKE_MIRROR_REPEAT_COMMAND_ID,
      ]) {
        expect(commandFor(h, id).title).toContain(
          "rebuilt when the original changes, or by Update",
        );
      }
      // EXPAND and RELEASE are DIFFERENT verbs, and the titles say which
      // is which — this is the pair pattern v1 spells the other way
      // round ("Release" there keeps the artwork).
      expect(commandFor(h, EXPAND_REPEAT_COMMAND_ID).title).toContain(
        "keep every instance as ordinary artwork",
      );
      expect(commandFor(h, RELEASE_REPEAT_COMMAND_ID).title).toContain(
        "remove the instances, keep the source",
      );
    });

    it("the honesty notes say the two things the feature NAME does not", () => {
      // The panel's About text says the same things in plain words.
      expect(t(REPEAT_PANEL_NOTE)).toContain(
        "editing the original rebuilds the copies in the same undo step",
      );
      expect(t(REPEAT_PANEL_NOTE)).toContain("(a clipping mask)");
      expect(t(REPEAT_PANEL_NOTE)).toContain("one undo step, clipped or not");
    });

    it("registers the Repeat Options panel", () => {
      const panel = h.contributions.find(
        (c) => c.kind === "panel" && c.id === REPEAT_PANEL_ID,
      );
      expect(panel).toBeTruthy();
      const value = panel!.value as { title: string; defaultDock: string };
      expect(value.title).toBe("Repeat options");
      expect(value.defaultDock).toBe("right");
      expect(
        repeatRowLabel(
          recipeInfo({
            kind: "repeat",
            repeat: { ...REPEAT_DEFAULTS, kind: "grid", columns: 3, rows: 2 },
            made: someItems(5),
          }),
        ),
      ).toBe("Grid · 3 × 2 (5 copies placed)");
    });

    it("INV-REG-1: the Repeat tool ships with NO shortcut, and every other key stays unique", () => {
      const tools = h
        .toolsContributed()
        .filter((t) => (REPEAT_TOOL_IDS as readonly string[]).includes(t.id));
      expect(tools.map((t) => t.id)).toEqual([...REPEAT_TOOL_IDS]);
      // Deliberately keyless — see tools.ts. Of the three registers the
      // editor freed on 2026-08-03, `k` went to the Live Paint Bucket
      // (its canonical key), while `i` (the host Eyedropper) and
      // `shift+t` (paged.image) were taken elsewhere; `shift+z` reads as
      // an undo variant everywhere.
      expect(tools[0]!.shortcut).toBeUndefined();
      const all = h
        .toolsContributed()
        .map((t) => t.shortcut)
        .filter((s): s is string => typeof s === "string");
      expect(new Set(all).size).toBe(all.length);
      expect(all).not.toContain("shift+t");
      expect(all).not.toContain("i");
      expect(all).not.toContain("shift+z");
      // A REAL glyph token — an invented one renders the rail button
      // glyphless (the stroke panel's recorded lesson).
      expect(tools[0]!.icon).toBe("tool-rotate");
    });

    it("declares the recipe part type in the manifest", () => {
      const parts = drawBundle.manifest.contributes?.partTypes ?? [];
      expect(parts).toContainEqual({
        type: "repeatRecipe",
        role: "spec",
        format: "json",
        linkable: false,
      });
    });
  });
});
