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

// THE RECIPE COMMANDS with no engine (`unit-kit.ts`) — blends, repeats,
// patterns, objects on a path, live paint, symbols, graphic styles, the
// appearance stack and Image Trace. A record is built by its "make"
// command on the fake document (whose batches report `minted` the way
// the engine does), then every other command of the family runs against
// it: what it sends, as how many writes, what it does to the record's
// library part and to the selection, and that with no record selected it
// sends nothing and says why. The engine's answer is
// `test/headless/commands-recipes.spec.ts`.

import { describe, expect, it } from "bun:test";

import type { ElementId, Mutation, RecipeKind } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { pngBytes } from "../fixtures/build-idml";
import { ringPixels } from "../fixtures/corpus";
import { pngDecodeImage } from "../headless/png-decoder";
import { recipeInfo, recipesReply } from "../recipe-records";
import { openEl, rectEl, unitRig, type FakeElement } from "./unit-kit";

const C = "media.paged.draw.command";
const A = { kind: "polygon", id: "ua" } as ElementId;
const B = { kind: "polygon", id: "ub" } as ElementId;
const POLY = { kind: "polygon", id: "upoly" } as ElementId;
/** What the rig's recipe made. */
const MADE = { kind: "polygon", id: "umade" } as ElementId;
const LINE = { kind: "graphicLine", id: "uline" } as ElementId;

const doc = (): FakeElement[] => [
  rectEl("polygon", "ua", [100, 100, 300, 300]),
  rectEl("polygon", "ub", [200, 200, 400, 400]),
  openEl("upoly", [
    [100, 400],
    [250, 600],
    [400, 400],
  ]),
  openEl(
    "uline",
    [
      [650, 100],
      [700, 400],
    ],
    {},
    "graphicLine",
  ),
];

const ops = (ms: Mutation[]) => ms.map((m) => m.op);
const count = (ms: Mutation[], op: string) =>
  ms.filter((m) => m.op === op).length;
const part = (r: ReturnType<typeof unitRig>, name: string) =>
  JSON.stringify(r.parts()[`paged/media.paged.draw/${name}.json`] ?? null);

/** What makes the rig's recipe again, with `args`. */
const updates = (args: object) => ({
  op: "updateRecipe",
  args: { recipe: "r-1", ...args },
});
const releases = (keepArtwork: boolean) => ({
  op: "releaseRecipe",
  args: { recipe: "r-1", keepArtwork },
});

const paints = (args: object) => ({
  op: "paintLivePaint",
  args: { recipe: "r-1", ...args },
});

/** `run` sent nothing and logged why (a refusal is never silent). */
async function refuses(
  selection: ElementId[],
  id: string,
  payload?: unknown,
): Promise<void> {
  const r = unitRig(doc(), { selection });
  r.reset();
  await r.run(id, payload);
  expect(r.sent(), `${id} sent something`).toEqual([]);
  expect(
    r.logs.some((l) => /^(warn|info|debug): /.test(l) && l.includes(id)),
    `${id} refused without a word`,
  ).toBe(true);
}

/** An engine whose document has one recipe of `kind`, made from A and B. */
const one = (kind: RecipeKind) =>
  recipesReply(
    recipeInfo({
      kind,
      sources: [A, B],
      made: [MADE],
      repeat: {},
      pattern: {},
      blend: { reverseSpine: false, reverseFrontToBack: true },
      onPath: {},
      livePaint: {
        gapSize: 0,
        faces: [{ face: "0#0", fill: "Color/Black", item: MADE }],
        edges: [],
      },
    }),
  );

/** Command, payload, what it sends; `selects` what it leaves selected. */
type Row = [
  id: string,
  payload: object | undefined,
  sends: object | null,
  selects?: ElementId[],
];

const RECIPES: Record<RecipeKind, { make: Row[]; have: Row[] }> = {
  blend: {
    make: [
      [
        "blendSelected",
        { steps: 2, name: "Reds" },
        {
          op: "makeBlend",
          args: { items: [A, B], settings: { steps: 2 }, name: "Reds" },
        },
      ],
    ],
    have: [
      ["updateBlend", { steps: 4 }, updates({ blend: { steps: 4 } })],
      ["reverseBlendSpine", {}, updates({ blend: { reverseSpine: true } })],
      [
        "reverseBlendFrontToBack",
        {},
        updates({ blend: { reverseFrontToBack: false } }),
      ],
      ["selectBlendObjects", {}, null, [A, B]],
      ["selectBlendObjects", { which: "steps" }, null, [MADE]],
      ["expandBlend", {}, releases(true)],
      ["releaseBlend", {}, releases(false), [A, B]],
    ],
  },
  repeat: {
    make: (
      [
        ["makeRadialRepeat", "radial"],
        ["makeGridRepeat", "grid"],
        ["makeMirrorRepeat", "mirror"],
      ] as const
    ).map(([id, kind]) => [
      id,
      { count: 4 },
      {
        op: "makeRepeat",
        args: { items: [A, B], settings: { kind, count: 4 } },
      },
    ]),
    have: [
      ["updateRepeat", { count: 8 }, updates({ repeat: { count: 8 } })],
      ["selectRepeatInstances", {}, null, [MADE]],
      ["expandRepeat", {}, releases(true)],
      ["releaseRepeat", {}, releases(false), [A, B]],
    ],
  },
  pattern: {
    make: [
      [
        "makePatternFromSelection",
        { columns: 2, rows: 2 },
        {
          op: "makePattern",
          args: { items: [A, B], settings: { columns: 2, rows: 2 } },
        },
      ],
    ],
    have: [
      ["editPatternField", { rows: 1 }, updates({ pattern: { rows: 1 } })],
      ["selectPatternTiles", {}, null, [MADE]],
      ["deletePatternTiles", {}, releases(false), [A, B]],
      ["releasePatternField", {}, releases(true)],
      [
        "savePatternSwatch",
        { name: "Dots", exit: true },
        {
          op: "savePatternSwatch",
          args: { recipe: "r-1", name: "Dots", release: true },
        },
      ],
    ],
  },
  objectsOnPath: {
    make: [
      [
        "makeObjectsOnPath",
        { alignToPath: false },
        {
          op: "putObjectsOnPath",
          args: { items: [A], path: B, settings: { alignToPath: false } },
        },
      ],
    ],
    have: [
      [
        "updateObjectsOnPath",
        { startOffsetPt: 30 },
        updates({ onPath: { startOffsetPt: 30 } }),
      ],
      ["selectObjectsOnPath", {}, null, [A, B]],
      ["expandObjectsOnPath", {}, releases(true)],
      ["releaseObjectsOnPath", {}, releases(false), [A, B]],
    ],
  },
  livePaint: {
    make: [
      [
        "makeLivePaintGroup",
        { name: "Shield" },
        { op: "makeLivePaint", args: { items: [A, B], name: "Shield" } },
      ],
    ],
    have: [
      [
        "fillLivePaintFace",
        { face: "0#0", fill: "Color/Cyan" },
        paints({ faces: ["0#0"], fill: "Color/Cyan" }),
      ],
      [
        "fillLivePaintFace",
        { x: 1, y: 2, fill: null },
        paints({ point: [1, 2], fill: "Swatch/None" }),
      ],
      [
        "paintLivePaintEdge",
        { edge: "0~0", weight: 2 },
        paints({ edges: ["0~0"], stroke: "Color/Black", weight: 2 }),
      ],
      [
        "paintLivePaintEdge",
        { edge: "0~0", stroke: null },
        paints({ edges: ["0~0"], clear: true }),
      ],
      [
        "deleteLivePaintFace",
        { faces: ["0#0"] },
        paints({ faces: ["0#0"], clear: true }),
      ],
      ["selectLivePaintFaces", {}, null, [MADE]],
      ["selectLivePaintFaces", { face: "1#0" }, null, []],
      [
        "setLivePaintGapSize",
        { size: 3 },
        updates({ livePaint: { gapSize: 3 }, settingsOnly: true }),
      ],
      [
        "closeLivePaintGap",
        { gap: "0/0" },
        { op: "closeLivePaintGap", args: { recipe: "r-1", gaps: ["0/0"] } },
      ],
      [
        "regenerateLivePaint",
        { answers: { q: "all" } },
        updates({ answers: [{ question: "q", answer: "all" }] }),
      ],
      ["releaseLivePaint", {}, releases(true)],
    ],
  },
};

describe.each(Object.keys(RECIPES) as RecipeKind[])(
  "paged.draw commands, no engine — %s",
  (kind) => {
    const { make, have } = RECIPES[kind];

    it.each(make)(
      "%s: asks the engine to make it from the selection",
      async (id, payload, sends) => {
        covers(`command:${C}.${id}`);
        const r = unitRig(doc(), { selection: [A, B], reply: one(kind) });
        await r.run(`${C}.${id}`, payload);
        expect(r.sent()).toMatchObject([sends!]);
      },
    );

    it.each(have.map(([id, p, sends, left]) => [id, p, sends, left ?? null]))(
      "%s %j: is about the recipe the selection belongs to; without one it sends nothing",
      async (id, payload, sends, selects) => {
        covers(`command:${C}.${id}`);
        const r = unitRig(doc(), { selection: [A], reply: one(kind) });
        await r.run(`${C}.${id}`, payload);
        expect(r.sent()).toMatchObject(sends ? [sends] : []);
        if (selects) expect(r.fake.selection()).toEqual(selects);
        await refuses([POLY], `${C}.${id}`, payload);
      },
    );
  },
);

it("paged.draw commands, no engine — replaceBlendSpine: the selected path that is not the blend's; none sends nothing", async () => {
  covers("command:media.paged.draw.command.replaceBlendSpine");
  const r = unitRig(doc(), { selection: [POLY], reply: one("blend") });
  await r.run(`${C}.replaceBlendSpine`);
  expect(r.sent()).toMatchObject([updates({ path: POLY })]);
  await refuses([POLY], `${C}.replaceBlendSpine`);
});

describe("paged.draw commands, no engine — symbols", () => {
  // The verbs run on the engine's symbols (engine ADR 1039): the fake's
  // `instance` element and `symbols` collection stand in for its store,
  // and each verb sends the one op it maps onto.
  const SYM = "Symbol/s1";
  const I1 = { kind: "instance", id: "i1" } as ElementId;
  const withInstance = (selection: ElementId[]) =>
    unitRig(
      [
        ...doc(),
        {
          id: I1,
          bounds: [-10, -10, 10, 10],
          transform: [2, 0, 0, 2, 500, 500],
          props: {
            frameTransform: {
              type: "transform",
              value: [2, 0, 0, 2, 500, 500],
            },
            symbolInstanceSymbol: { type: "text", value: SYM },
          },
        },
      ],
      {
        selection,
        collections: {
          symbols: [
            {
              id: SYM,
              name: "Tile",
              revision: 0,
              bounds: [-10, -10, 10, 10],
              nineSlice: null,
              itemCount: 1,
              instances: ["instance:i1"],
            },
          ],
        },
      },
    );

  it("Define symbol makes a symbol of the selection in one write; nothing selected sends nothing", async () => {
    covers("command:media.paged.draw.command.defineSymbol");
    const r = unitRig(doc(), { selection: [A] });
    await r.run(`${C}.defineSymbol`, { name: "Tile" });
    expect(r.sent()).toEqual([
      {
        op: "createSymbol",
        args: { name: "Tile", elementIds: [A], replace: false },
      },
    ]);
    await refuses([], `${C}.defineSymbol`, { name: "Tile" });
  });

  it("Place instance places one instance at the point, in one write", async () => {
    covers("command:media.paged.draw.command.placeSymbolInstance");
    const r = withInstance([]);
    r.reset();
    await r.run(`${C}.placeSymbolInstance`, { symbolId: SYM, x: 500, y: 500 });
    expect(r.steps()).toBe(1);
    const [sent] = r.sent() as { op: string; args: Record<string, unknown> }[];
    expect(sent!.op).toBe("placeSymbolInstance");
    expect(sent!.args.symbolId).toBe(SYM);
    expect(sent!.args.at).toEqual([500, 500]);
  });

  it("Redefine symbol makes the selection the symbol's artwork in one write; nothing selected sends nothing", async () => {
    covers("command:media.paged.draw.command.redefineSymbol");
    const r = withInstance([B]);
    r.reset();
    await r.run(`${C}.redefineSymbol`, { symbolId: SYM });
    expect(r.sent()).toEqual([
      {
        op: "redefineSymbol",
        args: { symbolId: SYM, elementIds: [B], replace: false },
      },
    ]);
    await refuses([], `${C}.redefineSymbol`, { symbolId: SYM });
  });

  it("Break link breaks the selected instance in one write; a plain path sends nothing", async () => {
    covers("command:media.paged.draw.command.breakSymbolLink");
    const r = withInstance([I1]);
    r.reset();
    await r.run(`${C}.breakSymbolLink`);
    expect(r.steps()).toBe(1);
    expect(r.leaves()).toEqual([
      { op: "breakSymbolLink", args: { elementId: I1 } },
    ]);
    await refuses([B], `${C}.breakSymbolLink`);
  });

  it("Reset transform keeps the instance's place and drops its scale, in one write; a plain path sends nothing", async () => {
    covers("command:media.paged.draw.command.resetSymbolTransform");
    const r = withInstance([I1]);
    r.reset();
    await r.run(`${C}.resetSymbolTransform`);
    expect(r.steps()).toBe(1);
    expect(r.leaves()).toEqual([
      {
        op: "setElementProperty",
        args: {
          elementId: I1,
          path: "frameTransform",
          value: { type: "transform", value: [1, 0, 0, 1, 500, 500] },
        },
      },
    ]);
    await refuses([B], `${C}.resetSymbolTransform`);
  });

  it("Rename symbol renames it in one write; an empty name sends nothing", async () => {
    covers("command:media.paged.draw.command.renameSymbol");
    const r = withInstance([]);
    r.reset();
    await r.run(`${C}.renameSymbol`, { symbolId: SYM, name: "Badge" });
    expect(r.sent()).toEqual([
      { op: "redefineSymbol", args: { symbolId: SYM, name: "Badge" } },
    ]);
    await refuses([], `${C}.renameSymbol`, { symbolId: SYM, name: " " });
  });

  it("Delete symbol deletes it in one write; no symbol named sends nothing", async () => {
    covers("command:media.paged.draw.command.deleteSymbol");
    const r = withInstance([]);
    r.reset();
    await r.run(`${C}.deleteSymbol`, { symbolId: SYM });
    expect(r.sent()).toEqual([{ op: "deleteSymbol", args: { symbolId: SYM } }]);
    await refuses([], `${C}.deleteSymbol`, {});
  });
});

describe("paged.draw commands, no engine — graphic styles", () => {
  async function styled() {
    const r = unitRig(doc(), { selection: [A] });
    await r.run(`${C}.saveGraphicStyle`, { name: "Heavy" });
    r.reset();
    return r;
  }

  it("Save style records the selection's appearance in the library and links the source, in one write; nothing selected sends nothing", async () => {
    covers("command:media.paged.draw.command.saveGraphicStyle");
    const r = unitRig(doc(), { selection: [A] });
    await r.run(`${C}.saveGraphicStyle`, { name: "Heavy" });
    expect(r.steps()).toBe(1);
    expect(part(r, "graphic-styles")).toContain("Heavy");
    expect(r.metaOf(A)?.data).toHaveProperty("graphicStyle");
    await refuses([], `${C}.saveGraphicStyle`, { name: "Heavy" });
  });

  it("Apply style paints and links the selection in one write; an unknown style sends nothing", async () => {
    covers("command:media.paged.draw.command.applyGraphicStyle");
    const r = await styled();
    r.fake.setSelection([POLY]);
    await r.run(`${C}.applyGraphicStyle`, { styleId: "gs-1" });
    expect(r.steps()).toBe(1);
    expect(count(r.leaves(), "setElementProperty")).toBe(3);
    expect(r.metaOf(POLY)?.data).toHaveProperty("graphicStyle");
    await refuses([POLY], `${C}.applyGraphicStyle`, { styleId: "gs-404" });
  });

  it("Redefine style updates the library and repaints each linked element (DRW-3: one batch); an unknown style sends nothing", async () => {
    covers("command:media.paged.draw.command.redefineGraphicStyle");
    const r = await styled();
    r.fake.setSelection([POLY]);
    await r.run(`${C}.applyGraphicStyle`, { styleId: "gs-1" });
    r.fake.setSelection([LINE]);
    r.reset();
    await r.run(`${C}.redefineGraphicStyle`, { styleId: "gs-1" });
    // Two linked elements (the source and the polygon): one batch.
    expect(r.steps()).toBe(1);
    expect(count(r.leaves(), "setPluginMetadata")).toBe(2);
    await refuses([LINE], `${C}.redefineGraphicStyle`, { styleId: "gs-404" });
  });

  it("Break style link drops the link and keeps the paint, in one write; an unlinked path sends nothing", async () => {
    covers("command:media.paged.draw.command.breakGraphicStyleLink");
    const r = await styled();
    r.fake.setSelection([A]);
    await r.run(`${C}.breakGraphicStyleLink`);
    expect(r.steps()).toBe(1);
    expect(ops(r.leaves())).toEqual(["setPluginMetadata"]);
    expect(r.metaOf(A)?.data ?? {}).not.toHaveProperty("graphicStyle");
    await refuses([POLY], `${C}.breakGraphicStyleLink`);
  });

  it("Rename style renames it in the library and writes nothing; an unknown style leaves it alone", async () => {
    covers("command:media.paged.draw.command.renameGraphicStyle");
    const r = await styled();
    await r.run(`${C}.renameGraphicStyle`, {
      styleId: "gs-1",
      name: "Heavy rule",
    });
    expect(r.sent()).toEqual([]);
    expect(part(r, "graphic-styles")).toContain("Heavy rule");
    const before = part(r, "graphic-styles");
    await r.run(`${C}.renameGraphicStyle`, { styleId: "gs-404", name: "x" });
    expect(part(r, "graphic-styles")).toBe(before);
  });

  it("Delete style breaks its link and drops it from the library; an unknown style sends nothing", async () => {
    covers("command:media.paged.draw.command.deleteGraphicStyle");
    const r = await styled();
    await r.run(`${C}.deleteGraphicStyle`, { styleId: "gs-1" });
    expect(r.steps()).toBe(1);
    expect(ops(r.leaves())).toEqual(["setPluginMetadata"]);
    expect(part(r, "graphic-styles")).not.toContain("Heavy");
    await refuses([], `${C}.deleteGraphicStyle`, { styleId: "gs-404" });
  });
});

describe("paged.draw commands, no engine — Image Trace", () => {
  const IMAGE = { kind: "rectangle", id: "uimg" } as ElementId;
  const PNG = pngBytes(48, 48, ringPixels(48));
  const image: FakeElement = rectEl("rectangle", "uimg", [100, 100, 196, 196]);

  it("traces the selected image's own pixels into paths in one batch (DRW-6); a path sends nothing", async () => {
    covers("command:media.paged.draw.command.imageTrace");
    {
      const r = unitRig([image], {
        selection: [IMAGE],
        decodeImage: pngDecodeImage,
        reply: (m) =>
          m.kind === "requestPlacedAssetBytes"
            ? {
                kind: "placedAssetBytes",
                payload: {
                  elementId: "uimg",
                  found: true,
                  uri: "file:ring-48.png",
                  width: 48,
                  height: 48,
                  encoded: Array.from(PNG),
                },
              }
            : undefined,
      });
      // The fake's geometry answers no image: say there is one.
      const geometry = r.fake.editor.client.elementGeometry.bind(
        r.fake.editor.client,
      );
      r.fake.editor.client.elementGeometry = async (ids) =>
        (await geometry(ids)).map((g) => ({ ...g, hasImage: true }));
      await r.run(`${C}.imageTrace`, { mode: "bw" });
      expect(r.steps()).toBe(1);
      // The ring traces to one compound region: one path, then its paint.
      expect(count(r.leaves(), "insertPath")).toBeGreaterThan(0);
      const path = unitRig(doc(), { selection: [POLY] });
      await path.run(`${C}.imageTrace`, { mode: "bw" });
      expect(path.sent()).toEqual([]);
    }
  }, 30_000);
});
