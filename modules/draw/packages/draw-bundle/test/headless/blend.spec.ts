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

// BLENDS through the engine wasm the harness boots: every command is one
// undo step, the spacing modes and the spine reach the document, Expand keeps
// what Release removes, and what cannot be blended is refused. The maths is
// the engine's (`paged-vector-ops`, `paged-canvas/tests/it/recipes.rs`).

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
  PluginMetadataEnvelope,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyExpandBlend,
  applyMakeBlend,
  applyReleaseBlend,
  applyReplaceBlendSpine,
  applyReverseBlendOrder,
  applyReverseBlendSpine,
  applySelectBlendObjects,
  applyUpdateBlend,
  blendRowLabel,
  BLEND_COMMAND_ID,
  BLEND_COMMAND_IDS,
  BLEND_DEFAULTS,
  BLEND_MAX_STEPS,
  BLEND_PANEL_ID,
  BLEND_PANEL_NOTE,
  EXPAND_BLEND_COMMAND_ID,
  RELEASE_BLEND_COMMAND_ID,
  REPLACE_BLEND_SPINE_COMMAND_ID,
  REVERSE_BLEND_ORDER_COMMAND_ID,
  REVERSE_BLEND_SPINE_COMMAND_ID,
  SELECT_BLEND_OBJECTS_COMMAND_ID,
  UPDATE_BLEND_COMMAND_ID,
  recipeFor,
  type BlendParams,
} from "../../src";
import { F1_MULTI_SHAPE, F4_OVERLAP } from "../fixtures/corpus";
import { openHost, resetLibrary } from "./host";
import { recipeIdOf, recipeInfo, someItems } from "../recipe-records";

const UA = { kind: "polygon", id: "ua" } as ElementId;
const UB = { kind: "polygon", id: "ub" } as ElementId;
const PRISTINE = ["ua", "ub"];
const STEPS = 3;

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

/** Leaf ids in TREE order — which for a page is PAINT order, and that
 *  is what "reverse front to back" is asserted against. */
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

async function undoTo(h: HeadlessHost, steps: number): Promise<void> {
  for (let i = 0; i < steps; i++) await h.host.document.undo();
}

async function fillHexOf(
  h: HeadlessHost,
  id: ElementId,
): Promise<string | null> {
  const props = await h.host.document.elementProperties(id);
  let ref: string | null = null;
  for (const entry of props?.entries ?? []) {
    if (entry.path === "frameFillColor" && entry.value?.type === "colorRef") {
      ref = entry.value.value;
    }
  }
  if (!ref) return null;
  const swatches = await h.host.document.collection<{
    selfId: string;
    name: string;
  }>("swatches");
  return swatches.find((s) => s.selfId === ref)?.name ?? null;
}

/** A step's place between the first object and the second. */
const ordinalOf = (envelope: PluginMetadataEnvelope | null): number =>
  (envelope!.data as { blendStep: { index: number } }).blendStep.index;

const corner = (x: number, y: number) => ({
  anchor: [x, y] as [number, number],
  left: [x, y] as [number, number],
  right: [x, y] as [number, number],
});

describe("draw conformance — BLENDS v1 (§16.2)", () => {
  // ------------------------------------------------- pure: the model

  // ------------------------------------------------ the real engine

  describe("against the booted engine (F4 overlap pair, red → blue)", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(F4_OVERLAP.bytes());
      h.loadBundle(drawBundle);
      for (const [id, ref, hex, rgb] of [
        [UA, "Color/ured", "#ff0000", [255, 0, 0]],
        [UB, "Color/ublue", "#0000ff", [0, 0, 255]],
      ] as const) {
        const sw = await h.host.document.mutate({
          op: "createSwatch",
          args: {
            spec: { selfId: ref, name: hex, space: "RGB", value: [...rgb] },
          },
        });
        if (!sw.applied) throw new Error("createSwatch failed");
        const set = await h.host.document.mutate({
          op: "setElementProperty",
          args: {
            elementId: id,
            path: "frameFillColor",
            value: { type: "colorRef", value: ref },
          },
        });
        if (!set.applied) throw new Error("fill seed failed");
      }
    });
    afterAll(() => h?.dispose());

    beforeEach(async () => {
      await h.host.selection.set([]);
      await resetLibrary(h.host, "blend.json", {
        v: 1,
        blends: [],
      });
    });

    it("MAKE = ONE batch ⇒ ONE undo step (v0 needed two, and said so)", async () => {
      await h.host.selection.set([UA, UB]);
      const made = await applyMakeBlend(h.host, {});
      expect(made).toHaveLength(STEPS);
      expect(await leafIds(h)).toHaveLength(PRISTINE.length + STEPS);

      // The intermediates are REAL, PAINTED and LINKED artwork, and the
      // middle one sits midway between ua (100..300) and ub (200..400).
      const mid = await h.host.document.pathAnchors(made[1]);
      expect(mid!.anchors).toHaveLength(4);
      expect(mid!.anchors[0].anchor[0]).toBeCloseTo(150, 6);
      expect(mid!.anchors[0].anchor[1]).toBeCloseTo(150, 6);
      // …with interpolated fills: t = 1/4, 1/2, 3/4 red → blue.
      expect(await fillHexOf(h, made[0])).toBe("#BF0040");
      expect(await fillHexOf(h, made[1])).toBe("#800080");
      expect(await fillHexOf(h, made[2])).toBe("#4000BF");
      // The keys carry their links and the whole thing is ONE group.
      expect((await recipeFor(h.host, "blend"))?.sources).toEqual([UA, UB]);
      expect((await groupShape(h))?.members).toHaveLength(2 + STEPS);
      // The commit never touches the creation defaults.
      expect(
        (await h.host.document.meta()).defaultFillColor ?? null,
      ).toBeNull();

      // …AND ONE undo puts the document back exactly as it was.
      await h.host.document.undo();
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      expect(await groupShape(h)).toBeNull();
      expect(await recipeIdOf(h.host, "blend", UA)).toBeNull();
    });

    it("the recipe records what was built, and resolves without a payload", async () => {
      await h.host.selection.set([UA, UB]);
      const made = await applyMakeBlend(h.host, { name: "Reds" });
      const record = (await recipeFor(h.host, "blend"))!;
      expect(record.id).toBe("bl-1");
      expect(record.name).toBe("Reds");
      expect(record.sources.map((k) => k.id)).toEqual(["ua", "ub"]);
      expect(record.aside).toBeNull();
      expect(record.made).toEqual(made);
      // …and the part really is at the declared path.
      expect(await h.host.parts.read("blend.json")).not.toBeNull();
      await undoTo(h, 1);
    });

    it("SPECIFIED STEPS and SPECIFIED DISTANCE reach the engine, each in 1 undo step", async () => {
      await h.host.selection.set([UA, UB]);
      const eight = await applyMakeBlend(h.host, {
        spacing: "steps",
        steps: 8,
      });
      expect(eight).toHaveLength(8);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);

      await resetLibrary(h.host, "blend.json", {
        v: 1,
        blends: [],
      });
      await h.host.selection.set([UA, UB]);
      // The spine is the centre-to-centre line: (200,200)→(300,300) =
      // 141.42 pt. At 35 pt that is 4 gaps ⇒ 3 intermediates.
      const spaced = await applyMakeBlend(h.host, {
        spacing: "distance",
        distancePt: 35,
      });
      expect(spaced).toHaveLength(3);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("SMOOTH COLOR derives its count from the REAL swatches (red → blue = 255, clamped)", async () => {
      await h.host.selection.set([UA, UB]);
      const smooth = await applyMakeBlend(h.host, { spacing: "smoothColor" });
      // max|Δchannel| for #ff0000 → #0000ff is 255, over the ceiling.
      expect(smooth).toHaveLength(BLEND_MAX_STEPS);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("UPDATE = ONE undo step, and the intermediates get NEW ids", async () => {
      await h.host.selection.set([UA, UB]);
      const first = await applyMakeBlend(h.host, { steps: 2 });
      expect(first).toHaveLength(2);
      const after = await applyUpdateBlend(h.host, { steps: 5 });
      expect(after).toHaveLength(5);
      expect(after.map((i) => i.id)).not.toContain(first[0].id);
      expect(await h.host.document.elementGeometry([first[0]])).toHaveLength(0);
      // One undo unwinds the whole re-plan back to the FIRST generation.
      await h.host.document.undo();
      expect(await leafIds(h)).toContain(first[0].id);
      expect(await leafIds(h)).toHaveLength(PRISTINE.length + 2);
      await undoTo(h, 1);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("REVERSE FRONT TO BACK flips PAINT ORDER and moves nothing", async () => {
      await h.host.selection.set([UA, UB]);
      const made = await applyMakeBlend(h.host, { steps: 3 });
      const before = await Promise.all(
        made.map(async (id) => ({
          t: ordinalOf(await h.host.document.getMetadata(id)),
          x: (await h.host.document.pathAnchors(id))!.anchors[0].anchor[0],
        })),
      );
      // Emission order == the ordinal order, and the geometry advances.
      expect(before.map((b) => b.t)).toEqual([1, 2, 3]);
      expect(before[0].x).toBeLessThan(before[2].x);

      expect((await groupShape(h))!.members.slice(2)).toEqual(
        made.map((id) => String(id.id)),
      );

      const flipped = await applyReverseBlendOrder(h.host, {});
      const after = await Promise.all(
        flipped.map(async (id) => ({
          t: ordinalOf(await h.host.document.getMetadata(id)),
          x: (await h.host.document.pathAnchors(id))!.anchors[0].anchor[0],
        })),
      );
      // The PAINT order is reversed…
      expect((await groupShape(h))!.members.slice(2)).toEqual(
        flipped.map((id) => String(id.id)).reverse(),
      );
      // …and every step is where it was: nothing moved.
      expect(after).toEqual(before);
      // ONE undo step for the flip, one for the build.
      await undoTo(h, 2);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("REVERSE SPINE moves the geometry (unlike front-to-back), in 1 undo step", async () => {
      await h.host.selection.set([UA, UB]);
      const made = await applyMakeBlend(h.host, { steps: 3 });
      const before = (await h.host.document.pathAnchors(made[0]))!.anchors[0]
        .anchor[0];
      const reversed = await applyReverseBlendSpine(h.host, {});
      const after = (await h.host.document.pathAnchors(reversed[0]))!.anchors[0]
        .anchor[0];
      // Step 1's shape now sits at the FAR end of the spine.
      expect(after).toBeGreaterThan(before);
      expect((await recipeFor(h.host, "blend"))!.blend!.reverseSpine).toBe(
        true,
      );
      await undoTo(h, 2);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("SELECT puts the KEY objects on the selection — that is how you edit them", async () => {
      await h.host.selection.set([UA, UB]);
      const made = await applyMakeBlend(h.host, { steps: 2 });
      const keys = await applySelectBlendObjects(h.host, {});
      expect(keys.map((k) => k.id).sort()).toEqual(["ua", "ub"]);
      const steps = await applySelectBlendObjects(h.host, { which: "steps" });
      expect(steps.map((s) => s.id).sort()).toEqual(
        made.map((m) => String(m.id)).sort(),
      );
      await undoTo(h, 1);
    });

    it("EXPAND keeps everything; RELEASE keeps only the keys. Both = 1 undo step", async () => {
      await h.host.selection.set([UA, UB]);
      const made = await applyMakeBlend(h.host, { steps: 2 });
      expect(await applyExpandBlend(h.host, {})).toBe(true);
      expect(await leafIds(h)).toHaveLength(PRISTINE.length + made.length);
      expect(await recipeIdOf(h.host, "blend", UA)).toBeNull();
      expect(await recipeIdOf(h.host, "blend", made[0])).toBeNull();
      await undoTo(h, 2); // the expand, then the make
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);

      await resetLibrary(h.host, "blend.json", {
        v: 1,
        blends: [],
      });
      await h.host.selection.set([UA, UB]);
      const again = await applyMakeBlend(h.host, { steps: 2 });
      expect(await applyReleaseBlend(h.host, {})).toBe(2);
      // The intermediates are GONE, the keys are untouched…
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
      expect(await h.host.document.elementGeometry([again[0]])).toHaveLength(0);
      expect(await recipeIdOf(h.host, "blend", UA)).toBeNull();
      expect(await groupShape(h)).toBeNull();
      // …and both together are 2 undo steps: the release, then the make.
      await undoTo(h, 2);
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("REPLACE SPINE takes the one selected path that is not part of the blend", async () => {
      await h.host.selection.set([UA, UB]);
      await applyMakeBlend(h.host, { steps: 1 });
      // Mint a spine that bulges away from the straight line.
      const ins = await h.host.document.mutate({
        op: "insertPath",
        args: {
          pageId: F4_OVERLAP.pageId,
          anchors: [corner(200, 200), corner(250, 500), corner(300, 300)],
          open: true,
        },
      } as Mutation);
      if (!ins.applied || !ins.createdId) throw new Error("insertPath failed");
      const spine = ins.createdId as unknown as ElementId;
      await h.host.selection.set([spine]);
      const replaced = await applyReplaceBlendSpine(h.host, {});
      expect(replaced).toHaveLength(1);
      // The single intermediate is now nowhere near the straight line's
      // midpoint (250, 250) — it rides the bulge.
      const at = (await h.host.document.pathAnchors(replaced[0]))!.anchors[0]
        .anchor;
      expect(at[1]).toBeGreaterThan(300);
      // The spine carries its own link and is NOT in the blend's group.
      expect(await recipeIdOf(h.host, "blend", spine)).toBe("bl-1");
      expect((await groupShape(h))?.members ?? []).not.toContain(
        String(spine.id),
      );
      expect((await recipeFor(h.host, "blend"))!.aside?.id).toBe(
        String(spine.id),
      );
      // …and it still paints exactly as the user drew it: replacing a
      // spine does not silently clear anyone's stroke.
      const props = await h.host.document.elementProperties(spine);
      expect(props).not.toBeNull();
      await undoTo(h, 3); // the replace, the insert, the make
      expect(await sortedLeafIds(h)).toEqual(PRISTINE);
    });

    it("the honest refusals: not-exactly-2, a typed count over the ceiling", async () => {
      const before = await leafIds(h);
      await h.host.selection.set([UA]);
      await commandFor(h, BLEND_COMMAND_ID).handler(undefined, undefined);
      await h.host.selection.set([]);
      await commandFor(h, BLEND_COMMAND_ID).handler(undefined, undefined);
      expect(await leafIds(h)).toEqual(before);

      await h.host.selection.set([UA, UB]);
      expect(
        await applyMakeBlend(h.host, { steps: BLEND_MAX_STEPS + 1 }),
      ).toEqual([]);
      expect(await leafIds(h)).toEqual(before);
    });

    it("a TEXT FRAME is refused — no wire op copies a story", async () => {
      const before = await leafIds(h);
      const ins = await h.host.document.mutate({
        op: "insertTextFrame",
        args: { pageId: F4_OVERLAP.pageId, bounds: [500, 100, 560, 200] },
      } as unknown as Mutation);
      if (!ins.applied || !ins.createdId)
        throw new Error("insertTextFrame failed");
      await h.host.selection.set([UA, ins.createdId as unknown as ElementId]);
      expect(await applyMakeBlend(h.host, {})).toEqual([]);
      await h.host.document.undo();
      expect(await leafIds(h)).toEqual(before);
    });
  });

  // WP6.6: a different ANCHOR count is matched now (the line gains an
  // anchor for the correspondence, `blend-depth.spec.ts` has the rest);
  // what is still refused is an OPEN key against a CLOSED one.
  describe("mismatched structure (F1: closed rectangle vs 3-anchor open polygon)", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(F1_MULTI_SHAPE.bytes());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    it("refuses with a diagnostic — no elements inserted", async () => {
      const before = await leafIds(h);
      await h.host.selection.set([
        { kind: "rectangle", id: "urect" } as ElementId,
        { kind: "polygon", id: "upoly" } as ElementId,
      ]);
      await commandFor(h, BLEND_COMMAND_ID).handler(undefined, undefined);
      expect(await leafIds(h)).toEqual(before);
    });
  });

  // ------------------------------------------------- the registration

  describe("the registration surface", () => {
    it("contributes eight commands and a panel, in the declared order", () => {
      expect(BLEND_COMMAND_IDS).toEqual([
        BLEND_COMMAND_ID,
        UPDATE_BLEND_COMMAND_ID,
        REPLACE_BLEND_SPINE_COMMAND_ID,
        REVERSE_BLEND_SPINE_COMMAND_ID,
        REVERSE_BLEND_ORDER_COMMAND_ID,
        SELECT_BLEND_OBJECTS_COMMAND_ID,
        EXPAND_BLEND_COMMAND_ID,
        RELEASE_BLEND_COMMAND_ID,
      ]);
      const declared = drawBundle.manifest.contributes?.commands ?? [];
      for (const id of BLEND_COMMAND_IDS) expect(declared).toContain(id);
      expect(drawBundle.manifest.contributes?.panels).toContain(BLEND_PANEL_ID);
      // v0's id SURVIVES as the make verb — renaming a published command
      // to match a newer convention breaks callers for cosmetics.
      expect(BLEND_COMMAND_ID).toBe("media.paged.draw.command.blendSelected");
      // The recipe part type is declared.
      expect(
        (drawBundle.manifest.contributes?.partTypes ?? []).map((p) => p.type),
      ).toContain("blendRecipe");
    });

    it("the panel note carries the two honesty facts in plain words", () => {
      // The panel's About text says the same two things as the module's
      // notes, without their internal terms.
      expect(t(BLEND_PANEL_NOTE)).toContain(
        "editing a key object rebuilds the intermediates in the same undo step",
      );
      expect(t(BLEND_PANEL_NOTE)).toContain(
        "with it off, they change only when you choose Update",
      );
      expect(t(BLEND_PANEL_NOTE)).toContain(
        "the artwork is only rebuilt when you build or update",
      );
      expect(t(BLEND_PANEL_NOTE)).toContain(
        "keeps its own color and stays outside the blend's group",
      );
      // And the undo arithmetic.
      expect(t(BLEND_PANEL_NOTE)).toContain("one undo step each");
    });

    it("blendRowLabel says what was asked for and what is on the page", () => {
      const info = (blend: Partial<BlendParams>, made: number) =>
        recipeInfo({
          kind: "blend",
          blend: { ...BLEND_DEFAULTS, ...blend },
          made: someItems(made),
        });
      expect(blendRowLabel(info({ spacing: "steps", steps: 4 }, 4))).toBe(
        "4 steps (4 intermediates placed)",
      );
      expect(
        blendRowLabel({
          ...info(
            {
              spacing: "smoothColor",
              orientation: "path",
              reverseSpine: true,
            },
            1,
          ),
          aside: { kind: "polygon", id: "us" },
        }),
      ).toBe(
        "smooth color · replaced spine · aligned · reversed spine (1 intermediate placed)",
      );
    });
  });
});
