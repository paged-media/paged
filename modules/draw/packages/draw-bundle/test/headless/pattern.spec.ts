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

// PATTERN FIELDS through the engine wasm the harness boots: a bake, a re-plan
// and an un-bake are one undo step each, the layouts, spacing, overlap order
// and dimming reach the page, a field that is another group's neighbour
// re-plans, and what cannot be tiled is refused. The lattice and the page fit
// are the engine's (`paged-vector-ops`, `paged-canvas/tests/it/recipes.rs`).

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
  BundleHost,
  CommandContribution,
  ElementId,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyDeletePatternTiles,
  applyEditPattern,
  applyMakeCompoundPath,
  applyMakePattern,
  applyReleasePattern,
  applySelectPatternTiles,
  compoundSourceOf,
  patternRowLabel,
  EDIT_PATTERN_COMMAND_ID,
  DELETE_PATTERN_TILES_COMMAND_ID,
  MAKE_PATTERN_COMMAND_ID,
  PATTERN_COMMAND_IDS,
  PATTERN_DEFAULTS,
  PATTERN_LEGACY_FIELD,
  PATTERN_PANEL_NOTE,
  RELEASE_PATTERN_COMMAND_ID,
  SELECT_PATTERN_TILES_COMMAND_ID,
  recipeFor,
  recipesOfKind,
  type PatternParams,
} from "../../src";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { countingHost } from "../perf/counting-host";
import { openHost, resetLibrary } from "./host";
import { recipeIdOf, recipeInfo, someItems } from "../recipe-records";

const poly = (id: string): ElementId => ({ kind: "polygon", id }) as ElementId;

const OUTER = poly(F6_RING_PAIR.ids.polygon!);
const INNER = poly(F6_RING_PAIR.innerId);
/** The pristine document's three leaves, SORTED (every assertion that
 *  uses this compares ids, not order — the order-sensitive ones read
 *  `leafIds` directly). */
const PRISTINE = ["uinner", "uopen", "uouter"];

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

/** Leaf ids in TREE order — insertion order == tree order, so this is
 *  also PAINT order (the appearance-bake finding). */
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
): Promise<{ id: string; members: string[] } | null> {
  let found: { id: string; members: string[] } | null = null;
  const walk = (
    nodes: { id?: { kind?: string; id?: unknown }; children?: unknown[] }[],
  ) => {
    for (const node of nodes) {
      if (node.id?.kind === "group" && typeof node.id.id === "string") {
        found = {
          id: node.id.id,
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

async function readProp(
  h: HeadlessHost,
  id: ElementId,
  path: string,
): Promise<unknown> {
  const props = await h.host.document.elementProperties(id);
  for (const e of props?.entries ?? []) {
    if (e.path === path) return e.value;
  }
  return undefined;
}

/** Undo until the document is pristine again — used only where the
 *  count is NOT what the test is about (the undo counts get their own
 *  exact assertions below). */
async function undoTo(h: HeadlessHost, steps: number): Promise<void> {
  for (let i = 0; i < steps; i++) await h.host.document.undo();
}

const anchorAt = (p: [number, number]) => ({
  anchor: [p[0], p[1]] as [number, number],
  left: [p[0], p[1]] as [number, number],
  right: [p[0], p[1]] as [number, number],
});

describe("draw conformance — PATTERN EDITING v1 (a re-editable tile FIELD; the swatch it saves)", () => {
  describe("the panel and the commands", () => {
    it("the panel says what a field is and what the swatch is", () => {
      // The panel says it in plain words AND adds the limits its own
      // form cannot hide.
      expect(t(PATTERN_PANEL_NOTE)).toContain(
        "Save swatch turns the tile, the tile type, spacing and overlap into a pattern swatch",
      );
      expect(t(PATTERN_PANEL_NOTE)).toContain(
        "The copies always sit above the original",
      );
      expect(t(PATTERN_PANEL_NOTE)).toContain(
        "Dimming sets the copies' opacity; with Dim preview only it is a preview",
      );
      // Baking, re-planning and saving are ONE undo step each (measured
      // below and in pattern-swatch.spec.ts).
      expect(t(PATTERN_PANEL_NOTE)).toContain(
        "Making, re-planning, releasing and deleting the copies and saving the swatch are one undo step each",
      );
      expect(t(PATTERN_PANEL_NOTE)).not.toContain("two undo steps");
      expect(t(PATTERN_PANEL_NOTE)).toContain(
        "While Update automatically is on, editing the original re-plans the copies in the same undo step",
      );
    });

    it("every command TITLE carries what the contract has no field to say", () => {
      expect(PATTERN_COMMAND_IDS).toEqual([
        "media.paged.draw.command.makePatternFromSelection",
        "media.paged.draw.command.editPatternField",
        "media.paged.draw.command.selectPatternTiles",
        "media.paged.draw.command.deletePatternTiles",
        "media.paged.draw.command.releasePatternField",
        "media.paged.draw.command.savePatternSwatch",
      ]);
    });
  });

  describe("against the real engine (F6)", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(F6_RING_PAIR.bytes());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    beforeEach(async () => {
      await h.host.selection.set([]);
      await resetLibrary(h.host, "pattern.json", {
        v: 1,
        fields: [],
      });
    });

    it("BAKE places 8 copies, paints, links, groups and saves the recipe", async () => {
      const before = await leafIds(h);
      await h.host.selection.set([INNER]);
      const created = await applyMakePattern(h.host, { name: "Ring field" });
      expect(created).toHaveLength(8);

      const group = await groupShape(h);
      expect(group!.members).toHaveLength(9);
      expect(group!.members).toContain(F6_RING_PAIR.innerId);
      expect(await leafIds(h)).toHaveLength(before.length + 8);

      // Every copy carries the source's paint …
      expect(await readProp(h, created[0], "frameFillColor")).toEqual({
        type: "colorRef",
        value: "Color/Black",
      });
      // … and its tile link, naming the field it belongs to.
      const tileOf = async (id: ElementId) =>
        (await h.host.document.getMetadata(id))!.data;
      expect(await tileOf(created[0]!)).toMatchObject({
        patternTile: { pattern: "pat-1", of: INNER, col: 1, row: 0 },
      });
      expect(await tileOf(created[7]!)).toMatchObject({
        patternTile: { pattern: "pat-1", of: INNER, col: 2, row: 2 },
      });
      // The SOURCE carries the back-link.
      expect(await tileOf(INNER)).toMatchObject({
        patternSource: { pattern: "pat-1", index: 0 },
      });

      // The recipe is a REAL container part, at the declared path.
      const bytes = await h.host.parts.read("pattern.json");
      const library = JSON.parse(new TextDecoder().decode(bytes!));
      expect(library.fields).toHaveLength(1);
      expect(library.fields[0].id).toBe("pat-1");
      expect(library.fields[0].name).toBe("Ring field");
      const { tile: _, ...kept } = PATTERN_DEFAULTS;
      expect(library.fields[0].params).toEqual(kept);
      expect(library.fields[0].sources).toEqual([
        { kind: "polygon", id: F6_RING_PAIR.innerId },
      ]);

      // Tile (1,0) really is the source, moved one step right.
      const src = await compoundSourceOf(h.host, INNER);
      const tile = await compoundSourceOf(h.host, created[0]);
      expect(tile!.table.anchors[0].anchor).toEqual([
        src!.table.anchors[0].anchor[0] + 106,
        src!.table.anchors[0].anchor[1],
      ]);
    });

    it("UNDO — the bake is exactly ONE batch (C-15: assert, never claim)", async () => {
      // (continues from the bake above) ONE undo unwinds the whole bake —
      // the inserts, the paint, the links and the group together. It
      // was two: the first used to leave eight unpainted paths behind.
      expect(await leafIds(h)).toHaveLength(3 + 8);
      await h.host.document.undo();
      expect(await groupShape(h)).toBeNull();
      expect(await recipeIdOf(h.host, "pattern", INNER)).toBeNull();
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("ARTBOARD FIT — every placed tile is READABLE (v0 left five of eight blind)", async () => {
      // OUTER is 300 pt wide on a 612 × 792 page, so a default 3 × 3
      // grid steps clean off it. v1 fits the count to the page …
      await h.host.selection.set([OUTER]);
      const fitted = await applyMakePattern(h.host);
      expect(fitted).toHaveLength(1);
      for (const id of fitted) {
        // The whole point of the fit: a placed tile ANSWERS.
        expect(await compoundSourceOf(h.host, id)).not.toBeNull();
      }
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);

      // … and the v0 behaviour is still reachable, still measured, and
      // still exactly as bad: eight tiles created, five of them
      // unreadable because `pathAnchors` / `elementGeometry` are
      // PAGE-KEYED and an item outside every page belongs to no page
      // (RFI C-23).
      await h.host.selection.set([OUTER]);
      const loose = await applyMakePattern(h.host, { fitToArtboard: false });
      expect(loose).toHaveLength(8);
      const readable: string[] = [];
      for (const id of loose) {
        if (await compoundSourceOf(h.host, id)) readable.push(String(id.id));
      }
      expect(readable).toHaveLength(3);
      expect(await leafIds(h)).toHaveLength(3 + 8);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("BRICK + DIMMING land on the page, and the dim is a real property", async () => {
      await h.host.selection.set([INNER]);
      const tiles = await applyMakePattern(h.host, {
        layout: "brick",
        columns: 2,
        rows: 2,
        spacing: 0,
        dim: 40,
      });
      expect(tiles).toHaveLength(3);
      // Row 1 is shifted by half a step (offset defaults to 0.5).
      const src = await compoundSourceOf(h.host, INNER);
      const shifted = await compoundSourceOf(h.host, tiles[1]);
      expect(shifted!.table.anchors[0].anchor).toEqual([
        src!.table.anchors[0].anchor[0] + 50,
        src!.table.anchors[0].anchor[1] + 100,
      ]);
      // Every copy is dimmed; the SOURCE is not.
      for (const id of tiles) {
        expect(await readProp(h, id, "frameOpacity")).toEqual({
          type: "length",
          value: 40,
        });
      }
      expect(await readProp(h, INNER, "frameOpacity")).toEqual({
        type: "length",
        value: null,
      });
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("NEGATIVE spacing really overlaps, and the overlap ORDER is paint order", async () => {
      await h.host.selection.set([INNER]);
      // -60 pt on a 100 pt tile ⇒ a 40 pt step: the copies overlap.
      const tiles = await applyMakePattern(h.host, {
        columns: 3,
        rows: 1,
        spacing: -60,
        overlap: { horizontal: "leftInFront", vertical: "bottomInFront" },
      });
      expect(tiles).toHaveLength(2);
      const first = await compoundSourceOf(h.host, tiles[0]);
      const src = await compoundSourceOf(h.host, INNER);
      // "left in front" emits the RIGHTMOST column first, so tiles[0] is
      // column 2 (two steps out) and tiles[1] is column 1 …
      expect(first!.table.anchors[0].anchor[0]).toBe(
        src!.table.anchors[0].anchor[0] + 80,
      );
      const column = async (id: ElementId) =>
        (
          (await h.host.document.getMetadata(id))!.data as {
            patternTile: { col: number };
          }
        ).patternTile.col;
      expect(await column(tiles[0]!)).toBe(2);
      expect(await column(tiles[1]!)).toBe(1);
      // … and insertion order IS tree order, so column 1 really does
      // paint above column 2 (the only z-control the wire offers).
      const order = await leafIds(h);
      expect(order.indexOf(String(tiles[1].id))).toBeGreaterThan(
        order.indexOf(String(tiles[0].id)),
      );
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("RE-PLAN rebuilds the field with new parameters and FRESH geometry", async () => {
      await h.host.selection.set([INNER]);
      const first = await applyMakePattern(h.host, { columns: 2, rows: 1 });
      expect(first).toHaveLength(1);

      // Move the SOURCE — v0's residual was that this changed nothing.
      const moved = await h.host.document.mutate({
        op: "pathPointSet",
        args: {
          elementId: INNER,
          index: 0,
          role: "anchor",
          position: [210, 210],
        },
      });
      expect(moved.applied).toBe(true);
      // Still nothing, by itself: the tiles are copies.
      expect(
        (await compoundSourceOf(h.host, first[0]))!.table.anchors[0].anchor,
      ).toEqual([306, 200]);

      // A re-plan picks the edit up AND applies the new parameters.
      const replanned = await applyEditPattern(h.host, {
        columns: 3,
        rows: 1,
        dim: 50,
      });
      expect(replanned).toHaveLength(2);
      // Fresh geometry: the moved anchor rode along.
      expect(
        (await compoundSourceOf(h.host, replanned[0]))!.table.anchors[0].anchor,
      ).toEqual([316, 210]);
      // New parameters: dimmed now, where the first bake was not.
      expect(await readProp(h, replanned[0], "frameOpacity")).toEqual({
        type: "length",
        value: 50,
      });
      // The OLD tile is gone and the field is one group again.
      expect(await leafIds(h)).not.toContain(String(first[0].id));
      const group = await groupShape(h);
      expect(group!.members).toHaveLength(3);
      // The recipe kept the field id and took the new parameters.
      const fields = await recipesOfKind(h.host, "pattern");
      expect(fields.map((f) => f.id)).toEqual(["pat-1"]);
      expect(fields[0]!.pattern).toMatchObject({ columns: 3, dim: 50 });

      // UNDO — a re-plan is exactly ONE batch, like a bake: one step and
      // the old field is back whole — its tile, its group, no leftovers.
      await h.host.document.undo();
      expect(await leafIds(h)).toContain(String(first[0].id));
      expect(await leafIds(h)).toHaveLength(3 + 1);
      expect((await groupShape(h))!.members).toHaveLength(2);
      // …and then the source move, then the first bake.
      await undoTo(h, 2);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("SELECT TILES puts the field's copies on the selection", async () => {
      await h.host.selection.set([INNER]);
      const tiles = await applyMakePattern(h.host, { columns: 2, rows: 2 });
      expect(tiles).toHaveLength(3);
      const selected = await applySelectPatternTiles(h.host, {});
      expect(selected.map((s) => String(s.id)).sort()).toEqual(
        tiles.map((t) => String(t.id)).sort(),
      );
      expect(h.host.selection.get()).toHaveLength(3);
      // …and, on request, the sources too.
      const withSources = await applySelectPatternTiles(h.host, {
        includeSources: true,
      });
      expect(withSources).toHaveLength(4);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("DELETE TILES un-bakes in ONE batch: copies gone, sources untouched", async () => {
      await h.host.selection.set([INNER]);
      const tiles = await applyMakePattern(h.host, { columns: 2, rows: 2 });
      expect(tiles).toHaveLength(3);
      const sourceBefore = await compoundSourceOf(h.host, INNER);

      const removed = await applyDeletePatternTiles(h.host, {});
      expect(removed).toBe(3);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      expect(await groupShape(h)).toBeNull();
      // The source kept its geometry AND lost only the pattern link.
      expect((await compoundSourceOf(h.host, INNER))!.table.anchors).toEqual(
        sourceBefore!.table.anchors,
      );
      expect(await recipeIdOf(h.host, "pattern", INNER)).toBeNull();
      // The recipe is gone from the container part.
      expect(await recipesOfKind(h.host, "pattern")).toEqual([]);

      // ONE batch ⇒ one undo step brings the whole field back.
      await h.host.document.undo();
      expect(await leafIds(h)).toHaveLength(3 + 3);
      expect((await recipeFor(h.host, "pattern", "pat-1"))!.made).toHaveLength(
        3,
      );
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("RELEASE keeps every piece of artwork and drops only the tracking", async () => {
      await h.host.selection.set([INNER]);
      const tiles = await applyMakePattern(h.host, { columns: 2, rows: 2 });
      expect(tiles).toHaveLength(3);

      expect(await applyReleasePattern(h.host, {})).toBe(true);
      // Artwork AND group survive …
      expect(await leafIds(h)).toHaveLength(3 + 3);
      expect(await groupShape(h)).not.toBeNull();
      // … every link is gone …
      expect(await h.host.document.getMetadata(INNER)).toBeNull();
      // … and so is the recipe.
      expect(await recipesOfKind(h.host, "pattern")).toEqual([]);

      // ONE batch ⇒ one undo step restores the links (not the recipe —
      // a container write is not on the undo stack).
      await h.host.document.undo();
      expect((await recipeFor(h.host, "pattern", "pat-1"))!.made).toHaveLength(
        3,
      );
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("a COMPOUND source tiles WITH its hole ", async () => {
      const before = new Set(await leafIds(h));
      const ins = await h.host.document.mutate({
        op: "batch",
        args: {
          ops: [
            {
              op: "insertPath",
              args: {
                pageId: F6_RING_PAIR.pageId,
                anchors: [
                  anchorAt([100, 500]),
                  anchorAt([200, 500]),
                  anchorAt([200, 600]),
                  anchorAt([100, 600]),
                ],
                open: false,
              },
            },
            {
              op: "insertPath",
              args: {
                pageId: F6_RING_PAIR.pageId,
                anchors: [
                  anchorAt([130, 530]),
                  anchorAt([170, 530]),
                  anchorAt([170, 570]),
                  anchorAt([130, 570]),
                ],
                open: false,
              },
            },
          ],
        },
      });
      expect(ins.applied).toBe(true);
      const [small, hole] = (await leafIds(h))
        .filter((id) => !before.has(id))
        .map(poly);

      await h.host.selection.set([small, hole]);
      expect(await applyMakeCompoundPath(h.host)).toBe(2);

      await h.host.selection.set([small]);
      const created = await applyMakePattern(h.host, { columns: 2, rows: 2 });
      expect(created).toHaveLength(3);
      for (const id of created) {
        expect(
          (await h.host.document.pathAnchors(id))!.subpathStarts,
        ).toHaveLength(2);
      }

      // Unwind: pattern (1) + make compound (1) + the setup insert (1).
      await undoTo(h, 3);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("refuses honestly: no selection, a text frame, and an oversized field", async () => {
      await h.host.selection.set([]);
      expect(await applyMakePattern(h.host)).toEqual([]);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      expect(await groupShape(h)).toBeNull();

      // A TEXT FRAME stops the command: a field without its text is not
      // the field that was asked for.
      await h.host.selection.set([
        { kind: "textFrame", id: "utext" } as ElementId,
      ]);
      expect(await applyMakePattern(h.host)).toEqual([]);

      // The copy ceiling REFUSES rather than truncating.
      await h.host.selection.set([INNER]);
      expect(
        await applyMakePattern(h.host, {
          columns: 40,
          rows: 40,
          fitToArtboard: false,
        }),
      ).toEqual([]);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);

      // Nothing to release / un-bake / re-plan is a no-op, never a throw.
      expect(await applyReleasePattern(h.host, { patternId: "pat-9" })).toBe(
        false,
      );
      expect(
        await applyDeletePatternTiles(h.host, { patternId: "pat-9" }),
      ).toBe(0);
      expect(await applyEditPattern(h.host, { patternId: "pat-9" })).toEqual(
        [],
      );
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("a v0-stamped field is releasable but NOT re-plannable", async () => {
      // Stamp a v0-shaped tile link (no `pattern` field) by hand.
      const stamped = await h.host.document.setMetadata(poly("uopen"), {
        v: 1,
        data: { patternTile: { of: INNER, col: 1, row: 0 } },
      });
      expect(stamped.applied).toBe(true);
      expect(
        await recipeFor(h.host, "pattern", PATTERN_LEGACY_FIELD),
      ).toMatchObject({ made: [poly("uopen")] });
      // Re-plan refuses with the reason, because v0 stored no parameters.
      expect(
        await applyEditPattern(h.host, { patternId: PATTERN_LEGACY_FIELD }),
      ).toEqual([]);
      // Release still works on it.
      expect(
        await applyReleasePattern(h.host, { patternId: PATTERN_LEGACY_FIELD }),
      ).toBe(true);
      expect(await h.host.document.getMetadata(poly("uopen"))).toBeNull();
      await undoTo(h, 2);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("the panel's row label reports requested AND placed", () => {
      const field = (pattern: Partial<PatternParams>) =>
        recipeInfo({
          kind: "pattern",
          pattern: { ...PATTERN_DEFAULTS, ...pattern },
          made: someItems(1),
        });
      expect(
        patternRowLabel(field({ layout: "hex", columns: 3, rows: 3 })),
      ).toBe("Hex · 3 × 3 (8 copies requested, 1 placed)");
      expect(patternRowLabel(field({ columns: 2, rows: 1 }))).toBe(
        "Grid · 2 × 1 (1 copy requested, 1 placed)",
      );
    });

    it("the RECORDED commands drive the same lane and the selection", async () => {
      const make = commandFor(h, MAKE_PATTERN_COMMAND_ID);
      expect(make.title).toContain("NOT a pattern swatch");
      expect(make.category).toBe("Pattern");
      expect(commandFor(h, EDIT_PATTERN_COMMAND_ID).title).toContain("Re-plan");
      expect(commandFor(h, SELECT_PATTERN_TILES_COMMAND_ID).title).toContain(
        "Select the field's tiles",
      );
      expect(commandFor(h, DELETE_PATTERN_TILES_COMMAND_ID).title).toContain(
        "un-bake",
      );
      expect(commandFor(h, RELEASE_PATTERN_COMMAND_ID).title).toContain(
        "keep the artwork",
      );

      await h.host.selection.set([INNER]);
      await make.handler({} as never, { columns: 2, rows: 2 } as never);
      const group = await groupShape(h);
      expect(group).not.toBeNull();
      // The new group is selected, so a follow-up command addresses the
      // field as one object.
      expect(h.host.selection.get().map((s) => s.id)).toEqual([group!.id]);

      await commandFor(h, RELEASE_PATTERN_COMMAND_ID).handler(
        {} as never,
        undefined as never,
      );
      expect(await recipesOfKind(h.host, "pattern")).toEqual([]);
      await undoTo(h, 2);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    // Every bake is ONE batch and ONE undo step, and that step takes the
    // document back to where it was.
    describe("a neighbour's group", () => {
      /** A view of `host` that keeps what is logged. */
      const recording = (host: BundleHost, logged: string[]): BundleHost =>
        new Proxy(host, {
          get: (target, key, receiver) =>
            key === "log"
              ? { ...target.log, warn: (m: unknown) => logged.push(String(m)) }
              : (Reflect.get(target, key, receiver) as unknown),
        });

      it("a re-plan under another group is ONE step, and one undo restores the old field", async () => {
        await h.host.selection.set([INNER]);
        const first = await applyMakePattern(h.host, { columns: 2, rows: 1 });
        expect(first).toHaveLength(1);
        await h.host.selection.set([poly("uopen")]);
        const above = await applyMakePattern(h.host, {
          columns: 2,
          rows: 1,
          fitToArtboard: false,
        });
        expect(above).toHaveLength(1);
        const before = await leafIds(h);
        const oldTiles = (await recipeFor(
          h.host,
          "pattern",
          "pat-1",
        ))!.made.map((t) => String(t.id));
        expect(oldTiles.length).toBeGreaterThan(0);

        const logged: string[] = [];
        const { host, work } = countingHost(recording(h.host, logged));
        const replanned = await applyEditPattern(host, {
          patternId: "pat-1",
          columns: 3,
          rows: 1,
        });
        expect(work.mutations.map((m) => m.op)).toEqual(["updateRecipe"]);
        expect(logged.join("\n")).not.toContain(
          "a member already belongs to another group",
        );
        // The field now has the new tiles, linked; the old ones are gone.
        expect(replanned).toHaveLength(2);
        expect(
          (await recipeFor(h.host, "pattern", "pat-1"))!.made
            .map((t) => String(t.id))
            .sort(),
        ).toEqual(replanned.map((t) => String(t.id)).sort());
        const now = await leafIds(h);
        for (const old of oldTiles) expect(now).not.toContain(old);
        // ONE undo puts the old field back.
        await undoTo(h, 1);
        expect(await leafIds(h)).toEqual(before);
        await undoTo(h, 2);
        expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      });
    });
  });
});
