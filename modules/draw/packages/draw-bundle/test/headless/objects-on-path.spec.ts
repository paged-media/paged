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

// OBJECTS ON A PATH through the engine wasm the harness boots. It MOVES what
// is selected and copies nothing: the ids and the leaf count stay, a foreign
// module's metadata survives, Update places from the remembered home, and
// Release puts every object back exactly. An object that would leave the page
// stays home; a pageless one is still released. The placement maths is the
// engine's (`paged-vector-ops`, `paged-canvas/tests/it/recipes.rs`).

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
  CommandContribution,
  ElementId,
  Mutation,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyExpandObjectsOnPath,
  applyMakeObjectsOnPath,
  applyReleaseObjectsOnPath,
  applySelectObjectsOnPath,
  applyUpdateObjectsOnPath,
  objectsOnPathRowLabel,
  EXPAND_OBJECTS_ON_PATH_COMMAND_ID,
  MAKE_OBJECTS_ON_PATH_COMMAND_ID,
  OBJECTS_ON_PATH_COMMAND_IDS,
  OBJECTS_ON_PATH_DEFAULTS,
  OBJECTS_ON_PATH_PANEL_ID,
  OBJECTS_ON_PATH_PANEL_NOTE,
  RELEASE_OBJECTS_ON_PATH_COMMAND_ID,
  SELECT_OBJECTS_ON_PATH_COMMAND_ID,
  UPDATE_OBJECTS_ON_PATH_COMMAND_ID,
  recipeFor,
  recipesOfKind,
  type ObjectsOnPathParams,
} from "../../src";
import { IDENTITY_AFFINE } from "@paged-media/vector-geometry";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { openHost, resetLibrary } from "./host";
import { recipeIdOf, recipeInfo, someItems } from "../recipe-records";
import { frameTransformMutationFor } from "../frame-transform";

const poly = (id: string): ElementId => ({ kind: "polygon", id }) as ElementId;

/** F6: `uinner` 200..300², `uouter` 100..400², `uopen` an open 3-anchor
 *  path spanning x 500..600, y 100..300 — the PATH here. */
const INNER = poly("uinner");
const OUTER = poly("uouter");
const OPEN = poly("uopen");

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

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

/** An element's CURRENT item transform, or null when it is unreadable. */
async function transformOf(
  h: HeadlessHost,
  id: ElementId,
): Promise<number[] | null> {
  const g = await h.host.document.elementGeometry([id]);
  return g[0] ? ((g[0].itemTransform as number[] | null) ?? null) : null;
}

describe("draw conformance — OBJECTS ON A PATH (§16.3)", () => {
  // ------------------------------------------------- pure: the model

  // ------------------------------------------------ the real engine

  describe("against the booted engine (F6: two quads + an open path)", () => {
    let h: HeadlessHost;
    // Two 60 x 60 squares, small enough that BOTH ends of `uopen` are on
    // the page for them. `uouter` is 300 x 300 and deliberately is not —
    // it is the fit guard's specimen further down.
    let SMALL_A: ElementId;
    let SMALL_B: ElementId;
    let ALL: ElementId[];

    const square = (x: number, y: number) => [
      { anchor: [x, y], left: [x, y], right: [x, y] },
      { anchor: [x + 60, y], left: [x + 60, y], right: [x + 60, y] },
      {
        anchor: [x + 60, y + 60],
        left: [x + 60, y + 60],
        right: [x + 60, y + 60],
      },
      { anchor: [x, y + 60], left: [x, y + 60], right: [x, y + 60] },
    ];

    beforeAll(async () => {
      h = await openHost();
      await h.load(F6_RING_PAIR.bytes());
      h.loadBundle(drawBundle);
      const mint = async (x: number, y: number) => {
        const out = await h.host.document.mutate({
          op: "insertPath",
          args: {
            pageId: F6_RING_PAIR.pageId,
            anchors: square(x, y),
            open: false,
          },
        } as unknown as Mutation);
        if (!out.applied || !out.createdId)
          throw new Error("insertPath failed");
        return out.createdId as unknown as ElementId;
      };
      SMALL_A = await mint(20, 20);
      SMALL_B = await mint(20, 120);
      ALL = [INNER, OUTER, OPEN, SMALL_A, SMALL_B];
    });
    afterAll(() => h?.dispose());

    // Reset the WORLD, not just the selection: these tests assert
    // ABSOLUTE transforms, and a test that fails mid-way would otherwise
    // poison every one after it.
    beforeEach(async () => {
      await h.host.selection.set([]);
      await resetLibrary(h.host, "objects-on-path.json", {
        v: 1,
        associations: [],
      });
      await h.host.document.mutate({
        op: "batch",
        args: {
          ops: [
            ...ALL.map((id) => frameTransformMutationFor(id, IDENTITY_AFFINE)),
            ...ALL.map((id) => ({
              op: "setPluginMetadata",
              args: {
                elementId: id,
                key: "x-paged:media.paged.draw",
                value: null,
                caller: "media.paged.draw",
              },
            })),
          ],
        },
      } as unknown as Mutation);
    });

    it("MAKE MOVES the objects: no new elements, the SAME ids, ONE undo step", async () => {
      const before = await sortedLeafIds(h);
      // The PATH is the LAST selected item.
      await h.host.selection.set([SMALL_A, SMALL_B, OPEN]);
      const moved = await applyMakeObjectsOnPath(h.host, {
        alignToPath: false,
      });

      // (1) NOTHING WAS CREATED — the leaf set is byte-for-byte the same.
      expect(await sortedLeafIds(h)).toEqual(before);
      // (2) The objects are the ones that were selected, by id.
      expect(moved.map((m) => String(m.id)).sort()).toEqual(
        [String(SMALL_A.id), String(SMALL_B.id)].sort(),
      );
      // (3) They really moved: two objects over an open path spanning
      // (500,100)→(600,200)→(500,300) land on its two ends, so each
      // object's CENTRE (the default pivot) sits there.
      // A is a 60² box at (20, 20) — centre (50, 50) — so landing its
      // centre on (500, 100) is a translation of (450, 50); B sits 100 pt
      // lower and lands on the path's far end (500, 300).
      expect(await transformOf(h, SMALL_A)).toEqual([1, 0, 0, 1, 450, 50]);
      expect(await transformOf(h, SMALL_B)).toEqual([1, 0, 0, 1, 450, 150]);
      // (4) The links are on, and the path carries its own.
      expect(await recipeIdOf(h.host, "objectsOnPath", SMALL_A)).toBe("op-1");
      expect(await recipeIdOf(h.host, "objectsOnPath", OPEN)).toBe("op-1");
      // …and each object's link REMEMBERS its way home.
      expect((await h.host.document.getMetadata(SMALL_A))!.data).toMatchObject({
        onPathObject: { home: [1, 0, 0, 1, 0, 0] },
      });

      // ONE undo puts everything back — the transforms AND the links.
      await h.host.document.undo();
      expect(await transformOf(h, SMALL_A)).toEqual([1, 0, 0, 1, 0, 0]);
      expect(await transformOf(h, SMALL_B)).toEqual([1, 0, 0, 1, 0, 0]);
      expect(await h.host.document.getMetadata(SMALL_A)).toBeNull();
    });

    it("a FOREIGN plugin's metadata on an object SURVIVES — nothing was re-created", async () => {
      await h.host.document.mutate({
        op: "setPluginMetadata",
        args: {
          elementId: SMALL_A,
          key: "x-paged:media.paged.draw",
          value: JSON.stringify({
            v: 1,
            data: { graphicStyle: { style: "gs-7" } },
          }),
          caller: "media.paged.draw",
        },
      } as unknown as Mutation);
      await h.host.selection.set([SMALL_A, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: false });
      const env = await h.host.document.getMetadata(SMALL_A);
      expect((env?.data as { graphicStyle?: unknown }).graphicStyle).toEqual({
        style: "gs-7",
      });
      expect(await recipeIdOf(h.host, "objectsOnPath", SMALL_A)).toBe("op-1");
    });

    it("UPDATE is IDEMPOTENT — every object is placed from its HOME, not from where it sits", async () => {
      await h.host.selection.set([SMALL_A, SMALL_B, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: false });
      const first = await transformOf(h, SMALL_A);
      // Running the SAME update twice more changes nothing: every object
      // is placed from its HOME transform, never from where it sits — so
      // the placement cannot accumulate.
      await applyUpdateObjectsOnPath(h.host, {});
      expect(await transformOf(h, SMALL_A)).toEqual(first);
      await applyUpdateObjectsOnPath(h.host, {});
      expect(await transformOf(h, SMALL_A)).toEqual(first);
      // …and a REAL parameter change does move it, in ONE undo step.
      await applyUpdateObjectsOnPath(h.host, { startOffsetPt: 30 });
      const shifted = await transformOf(h, SMALL_A);
      expect(shifted).not.toEqual(first);
      await h.host.document.undo();
      expect(await transformOf(h, SMALL_A)).toEqual(first);
    });

    it("ALIGN TO PATH turns the objects, and the pivot decides about what", async () => {
      await h.host.selection.set([SMALL_A, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: true });
      const turned = await transformOf(h, SMALL_A);
      // A single object takes slot 0, and the first leg of `uopen` runs
      // (500,100)→(600,200) — i.e. 45° in the y-down page frame.
      expect(turned![0]).toBeCloseTo(Math.SQRT1_2, 5);
      expect(turned![1]).toBeCloseTo(Math.SQRT1_2, 5);
      await h.host.document.undo();

      await resetLibrary(h.host, "objects-on-path.json", {
        v: 1,
        associations: [],
      });
      await h.host.selection.set([SMALL_A, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: false });
      const flat = await transformOf(h, SMALL_A);
      expect(flat![0]).toBeCloseTo(1, 9);
      expect(flat![1]).toBeCloseTo(0, 9);
    });

    it("SPACING mode and REVERSE ORDER reach the engine", async () => {
      await h.host.selection.set([SMALL_A, SMALL_B, OPEN]);
      await applyMakeObjectsOnPath(h.host, {
        distribute: "spacing",
        spacingPt: 40,
        alignToPath: false,
      });
      const forwardA = await transformOf(h, SMALL_A);
      const forwardB = await transformOf(h, SMALL_B);
      // A spacing walk starts at the path's START, so A takes s = 0 and B
      // takes s = 40 — they are NOT on the two ends the count mode uses.
      expect(forwardA).toEqual([1, 0, 0, 1, 450, 50]);
      expect(forwardB![4]).toBeGreaterThan(450);

      await applyUpdateObjectsOnPath(h.host, { reverseOrder: true });
      // The two objects swapped slots.
      expect(await transformOf(h, SMALL_A)).not.toEqual(forwardA);
      expect(await transformOf(h, SMALL_B)).not.toEqual(forwardB);
      // A slot is a POINT, not a transform: B's home centre is 100 pt
      // lower than A's, so reaching the same point costs A 100 pt more
      // than it cost B. The placement is per-object, never shared.
      // (`toBeCloseTo`, not `toEqual`: the wire rounds a transform.)
      const swapped = await transformOf(h, SMALL_A);
      expect(swapped![4]).toBeCloseTo(forwardB![4], 4);
      expect(swapped![5]).toBeCloseTo(forwardB![5] + 100, 4);
      await h.host.document.undo();
      expect(await transformOf(h, SMALL_A)).toEqual(forwardA);
    });

    it("fitToArtboard refuses a too-big object rather than stranding it", async () => {
      // `uouter` is 300 × 300; centring it on the path (x ≈ 500) would
      // put its right edge at ~650 on a 612 pt page.
      await h.host.selection.set([OUTER, OPEN]);
      const kept = await applyMakeObjectsOnPath(h.host, { alignToPath: false });
      // NOTHING was moved…
      expect(kept).toEqual([]);
      expect(await transformOf(h, OUTER)).toEqual([1, 0, 0, 1, 0, 0]);
      // …no association is kept, and the object is still readable — which
      // is the whole point of the guard.
      expect(await recipeIdOf(h.host, "objectsOnPath", OUTER)).toBeNull();
      expect(await h.host.document.elementGeometry([OUTER])).toHaveLength(1);
    });

    it("the guard is STRICTER than the reads: a partial overhang is still readable", async () => {
      // Worth pinning, because it is the difference between the rule the
      // guard applies (fully INSIDE the page rect) and the rule the
      // engine applies (fully OUTSIDE it and you disappear). With the
      // guard off, `uouter` centred on (500, 100) overhangs the 612 pt
      // page by ~38 pt and the top by 50 — and still answers everything.
      await h.host.selection.set([OUTER, OPEN]);
      const forced = await applyMakeObjectsOnPath(h.host, {
        alignToPath: false,
        fitToArtboard: false,
      });
      expect(forced).toHaveLength(1);
      expect(await transformOf(h, OUTER)).toEqual([1, 0, 0, 1, 250, -150]);
      expect(await h.host.document.elementGeometry([OUTER])).toHaveLength(1);
      expect(await recipeIdOf(h.host, "objectsOnPath", OUTER)).not.toBeNull();
    });

    it("a STRANDED object is still LINKED — Release finds it and brings it home", async () => {
      await h.host.selection.set([SMALL_A, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: false });
      // Push it fully off the page rect, the way `fitToArtboard: false`
      // plus a far-away path could.
      await h.host.document.mutate(
        frameTransformMutationFor(SMALL_A, [1, 0, 0, 1, 9000, 9000]),
      );
      // C-23: pageless, not absent — the stranded object still answers.
      const stranded = await h.host.document.elementGeometry([SMALL_A]);
      expect(stranded).toHaveLength(1);
      expect(stranded[0].pageId ?? null).toBeNull();
      // The LINK WALK still sees it — this is the assertion that keeps
      // the module header honest about which doors C-23 actually takes.
      expect((await recipeFor(h.host, "objectsOnPath"))!.sources).toEqual([
        SMALL_A,
      ]);
      // Update cannot PLACE it (nothing can measure it) but does not
      // forget it either: it keeps its seat and its way home.
      await applyUpdateObjectsOnPath(h.host, {});
      const record = (await recipeFor(h.host, "objectsOnPath", "op-1"))!;
      expect(record.sources.map((o) => o.id)).toContain(String(SMALL_A.id));
      // …and Release brings it home exactly. The batch writes the
      // transform BEFORE it clears the link, so the element is back on
      // the page by the time that runs.
      expect(await applyReleaseObjectsOnPath(h.host, {})).toBe(1);
      expect(await transformOf(h, SMALL_A)).toEqual([1, 0, 0, 1, 0, 0]);
      expect(await h.host.document.getMetadata(SMALL_A)).toBeNull();
    });

    it("SELECT reaches the objects and the path", async () => {
      await h.host.selection.set([SMALL_A, SMALL_B, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: false });
      expect(
        (await applySelectObjectsOnPath(h.host, {}))
          .map((i) => String(i.id))
          .sort(),
      ).toEqual([String(SMALL_A.id), String(SMALL_B.id)].sort());
      expect(
        (await applySelectObjectsOnPath(h.host, { which: "path" })).map((i) =>
          String(i.id),
        ),
      ).toEqual(["uopen"]);
      expect(
        await applySelectObjectsOnPath(h.host, { which: "all" }),
      ).toHaveLength(3);
    });

    it("RELEASE puts every object back EXACTLY; EXPAND leaves them on the path. 1 undo each", async () => {
      // RELEASE
      await h.host.selection.set([SMALL_A, SMALL_B, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: true });
      const placed = await transformOf(h, SMALL_A);
      expect(placed).not.toEqual([1, 0, 0, 1, 0, 0]);
      expect(await applyReleaseObjectsOnPath(h.host, {})).toBe(2);
      // Back at the identity, EXACTLY — frameTransform REPLACES, so this
      // is a restore and not an accumulated inverse (an aligned
      // placement carries a rotation, which an inverse would leave
      // residue from).
      expect(await transformOf(h, SMALL_A)).toEqual([1, 0, 0, 1, 0, 0]);
      expect(await transformOf(h, SMALL_B)).toEqual([1, 0, 0, 1, 0, 0]);
      expect(await h.host.document.getMetadata(SMALL_A)).toBeNull();
      expect(await h.host.document.getMetadata(OPEN)).toBeNull();
      // ONE undo step for the release: everything is back on the path.
      await h.host.document.undo();
      expect(await transformOf(h, SMALL_A)).toEqual(placed);

      // EXPAND
      await h.host.document.undo(); // …and one more unwinds the make
      await resetLibrary(h.host, "objects-on-path.json", {
        v: 1,
        associations: [],
      });
      await h.host.selection.set([SMALL_A, SMALL_B, OPEN]);
      await applyMakeObjectsOnPath(h.host, { alignToPath: true });
      const onPath = await transformOf(h, SMALL_A);
      expect(await applyExpandObjectsOnPath(h.host, {})).toBe(true);
      // Still on the path…
      expect(await transformOf(h, SMALL_A)).toEqual(onPath);
      // …and nothing tracks it any more.
      expect(await h.host.document.getMetadata(SMALL_A)).toBeNull();
      expect(await recipesOfKind(h.host, "objectsOnPath")).toEqual([]);
      // ONE undo step for the expand: the links come back.
      await h.host.document.undo();
      expect(await recipeIdOf(h.host, "objectsOnPath", SMALL_A)).toBe("op-1");
    });

    it("the recipe records the association and resolves without a payload", async () => {
      await h.host.selection.set([SMALL_A, SMALL_B, OPEN]);
      await applyMakeObjectsOnPath(h.host, {
        name: "Beads",
        alignToPath: false,
      });
      const record = (await recipeFor(h.host, "objectsOnPath", "op-1"))!;
      expect(record.name).toBe("Beads");
      expect(record.aside?.id).toBe("uopen");
      expect(record.sources.map((o) => o.id).sort()).toEqual(
        [String(SMALL_A.id), String(SMALL_B.id)].sort(),
      );
      expect(await h.host.parts.read("objects-on-path.json")).not.toBeNull();
    });

    it("the honest refusals: nothing selected, only the path, an unmeasurable path", async () => {
      const before = await Promise.all(ALL.map((id) => transformOf(h, id)));
      await h.host.selection.set([]);
      await commandFor(h, MAKE_OBJECTS_ON_PATH_COMMAND_ID).handler(
        undefined,
        undefined,
      );
      // Only the path selected: nothing to put on it.
      await h.host.selection.set([OPEN]);
      expect(await applyMakeObjectsOnPath(h.host, {})).toEqual([]);
      // …and a "path" that answers no anchors at all is refused.
      await h.host.selection.set([SMALL_A, poly("unope")]);
      expect(await applyMakeObjectsOnPath(h.host, {})).toEqual([]);
      expect(await Promise.all(ALL.map((id) => transformOf(h, id)))).toEqual(
        before,
      );
    });

    it("a CLOSED path works too — and it WRAPS rather than running out of room", async () => {
      // `uouter` is a CLOSED 300 × 300 quad: a 1200 pt perimeter. Two
      // objects at a 700 pt spacing would run off an OPEN path of that
      // length; on a closed one the second simply carries on round.
      await h.host.selection.set([SMALL_A, SMALL_B, OUTER]);
      const moved = await applyMakeObjectsOnPath(h.host, {
        distribute: "spacing",
        spacingPt: 700,
        alignToPath: false,
      });
      expect(moved).toHaveLength(2);
      // s = 0 is the quad's top-left corner (100, 100); s = 700 is 100 pt
      // down its LEFT edge on the way back — i.e. past the far end.
      // s = 0 is the quad's top-left corner (100, 100). s = 700 is 300
      // (top) + 300 (right) + 100 along the BOTTOM edge, walking back —
      // i.e. (300, 400), which an open path of the same length could not
      // have reached.
      expect(await transformOf(h, SMALL_A)).toEqual([1, 0, 0, 1, 50, 50]);
      expect(await transformOf(h, SMALL_B)).toEqual([1, 0, 0, 1, 250, 250]);
    });
  });

  // ------------------------------------------------- the registration

  describe("the registration surface", () => {
    it("contributes five commands and a panel, in the declared order", () => {
      expect(OBJECTS_ON_PATH_COMMAND_IDS).toEqual([
        MAKE_OBJECTS_ON_PATH_COMMAND_ID,
        UPDATE_OBJECTS_ON_PATH_COMMAND_ID,
        SELECT_OBJECTS_ON_PATH_COMMAND_ID,
        EXPAND_OBJECTS_ON_PATH_COMMAND_ID,
        RELEASE_OBJECTS_ON_PATH_COMMAND_ID,
      ]);
      const declared = drawBundle.manifest.contributes?.commands ?? [];
      for (const id of OBJECTS_ON_PATH_COMMAND_IDS)
        expect(declared).toContain(id);
      expect(drawBundle.manifest.contributes?.panels).toContain(
        OBJECTS_ON_PATH_PANEL_ID,
      );
      expect(
        (drawBundle.manifest.contributes?.partTypes ?? []).map((p) => p.type),
      ).toContain("objectsOnPathRecipe");
    });

    it("the panel note carries the two facts the form cannot show", () => {
      // The panel's About text says both facts in plain words.
      expect(t(OBJECTS_ON_PATH_PANEL_NOTE)).toContain(
        "This moves the objects you selected; it does not copy them",
      );
      expect(t(OBJECTS_ON_PATH_PANEL_NOTE)).toContain("Text frames work too");
      expect(t(OBJECTS_ON_PATH_PANEL_NOTE)).toContain(
        "Objects are kept on the page",
      );
      // It says what the automatic update does, as the other recipe
      // panels' notes do.
      expect(t(OBJECTS_ON_PATH_PANEL_NOTE)).toContain(
        "While Update automatically is on, editing the path or one of the objects places them again in the same undo step",
      );
      // …and the undo arithmetic.
      expect(t(OBJECTS_ON_PATH_PANEL_NOTE)).toContain("one undo step each");
    });

    it("objectsOnPathRowLabel says what was asked for and what is on the path", () => {
      const info = (onPath: Partial<ObjectsOnPathParams>, count: number) =>
        recipeInfo({
          kind: "objectsOnPath",
          onPath: { ...OBJECTS_ON_PATH_DEFAULTS, ...onPath },
          sources: someItems(count),
        });
      expect(objectsOnPathRowLabel(info({}, 2))).toBe(
        "2 even · aligned · pivot center (2 objects on the path)",
      );
      expect(
        objectsOnPathRowLabel(
          info(
            {
              distribute: "spacing",
              spacingPt: 20,
              alignToPath: false,
              startOffsetPt: 5,
              reverseOrder: true,
            },
            1,
          ),
        ),
      ).toBe(
        "every 20 pt · pivot center · offset 5 pt · reversed (1 object on the path)",
      );
    });
  });
});
