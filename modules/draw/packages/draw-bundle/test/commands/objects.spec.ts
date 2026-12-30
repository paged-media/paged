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

// THE OBJECT COMMANDS with no engine (`unit-kit.ts`) — Pathfinder,
// compound paths, inserted shapes, Select Same, type on a
// path, Create Outlines and the Path Options "…" commands: what each one
// sends (or selects, or raises) for the selection, as how many writes,
// and that it sends nothing where it does not apply. The engine's answer
// is `test/headless/commands-objects.spec.ts`.

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { openEl, PAGE, rectEl, unitRig, type FakeElement } from "./unit-kit";

const C = "media.paged.draw.command";
const A = { kind: "polygon", id: "ua" } as ElementId;
const B = { kind: "polygon", id: "ub" } as ElementId;
const POLY = { kind: "polygon", id: "upoly" } as ElementId;
const LINE = { kind: "graphicLine", id: "uline" } as ElementId;

/** F4's overlapping pair (black fill, 1 pt stroke) plus an open polygon
 *  and a line (no fill, 2 pt stroke). */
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

const rig = (
  selection: ElementId[],
  extra: Parameters<typeof unitRig>[1] = {},
) => unitRig(doc(), { selection, ...extra });

const ids = (s: readonly ElementId[]) => s.map((e) => String(e.id)).sort();

describe("paged.draw commands, no engine — compound paths", () => {
  it("Make compound path asks for one of the selected paths; one path alone sends nothing", async () => {
    covers("command:media.paged.draw.command.makeCompoundPath");
    const r = rig([A, B]);
    await r.run(`${C}.makeCompoundPath`);
    expect(r.sent()).toEqual([
      { op: "makeCompoundPath", args: { items: [A, B] } },
    ]);
    const one = rig([A]);
    await one.run(`${C}.makeCompoundPath`);
    expect(one.sent()).toEqual([]);
  });

  it("Release compound path asks for the selected ones apart; nothing selected sends nothing", async () => {
    covers("command:media.paged.draw.command.releaseCompoundPath");
    const r = rig([A]);
    await r.run(`${C}.releaseCompoundPath`);
    expect(r.sent()).toEqual([
      { op: "releaseCompoundPath", args: { items: [A] } },
    ]);
    const none = rig([]);
    await none.run(`${C}.releaseCompoundPath`);
    expect(none.sent()).toEqual([]);
  });
});

describe("paged.draw commands, no engine — inserted shapes", () => {
  const inserts = async (op: string) => {
    const r = rig([]);
    await r.run(`${C}.${op}`);
    expect(r.sent()).toMatchObject([{ op, args: { page: PAGE } }]);
  };

  it("Insert arc is one operation", async () => {
    covers("command:media.paged.draw.command.insertArc");
    await inserts("insertArc");
  });

  it("Insert spiral is one operation", async () => {
    covers("command:media.paged.draw.command.insertSpiral");
    await inserts("insertSpiral");
  });

  it("Insert rectangular grid is one operation", async () => {
    covers("command:media.paged.draw.command.insertRectGrid");
    await inserts("insertRectGrid");
  });

  it("Insert polar grid is one operation", async () => {
    covers("command:media.paged.draw.command.insertPolarGrid");
    await inserts("insertPolarGrid");
  });
});

describe("paged.draw commands, no engine — Select Same", () => {
  it("Select same fill selects every element filled like the selection, and writes nothing", async () => {
    covers("command:media.paged.draw.command.selectSameFill");
    const r = rig([A]);
    await r.run(`${C}.selectSameFill`);
    expect(ids(r.fake.selection())).toEqual(["ua", "ub"]);
    expect(r.sent()).toEqual([]);
    const none = rig([]);
    await none.run(`${C}.selectSameFill`);
    expect(none.fake.selection()).toEqual([]);
  });

  it("Select same stroke selects every element stroked in that colour", async () => {
    covers("command:media.paged.draw.command.selectSameStroke");
    const r = rig([POLY]);
    await r.run(`${C}.selectSameStroke`);
    expect(ids(r.fake.selection())).toEqual(["ua", "ub", "uline", "upoly"]);
    expect(r.sent()).toEqual([]);
    const none = rig([]);
    await none.run(`${C}.selectSameStroke`);
    expect(none.fake.selection()).toEqual([]);
  });

  it("Select same stroke weight selects every element of that weight", async () => {
    covers("command:media.paged.draw.command.selectSameStrokeWeight");
    const r = rig([POLY]);
    await r.run(`${C}.selectSameStrokeWeight`);
    expect(ids(r.fake.selection())).toEqual(["uline", "upoly"]);
    expect(r.sent()).toEqual([]);
    const none = rig([]);
    await none.run(`${C}.selectSameStrokeWeight`);
    expect(none.fake.selection()).toEqual([]);
  });
});

describe("paged.draw commands, no engine — Select Same, WP6.1 criteria [plugin-draw.select-same]", () => {
  const S = (id: string) => ({ kind: "polygon", id }) as ElementId;
  const R = (id: string) => ({ kind: "rectangle", id }) as ElementId;
  const env = (data: Record<string, unknown>) => ({ v: 1, data });
  /** How the items are painted, as the engine answers it. */
  const painted = (item: ElementId, look: string, style?: string) => ({
    item,
    fills: [],
    strokes: [],
    look,
    ...(style ? { style } : {}),
  });
  const appearances = [
    painted(S("p1"), "half"),
    painted(S("p2"), "half"),
    painted(S("p3"), "plain"),
    painted(S("p4"), "plain"),
    painted(R("r1"), "red", "gs-1"),
    painted(R("r2"), "red", "gs-1"),
  ];
  /** Six squares and an oval-ish rectangle, varied one property at a time. */
  const many = (): FakeElement[] => [
    rectEl("polygon", "p1", [0, 0, 10, 10], {
      frameOpacity: { type: "length", value: 50 },
      frameBlendMode: { type: "text", value: "Multiply" },
    }),
    rectEl("polygon", "p2", [20, 0, 30, 10], {
      frameOpacity: { type: "length", value: 50 },
      frameBlendMode: { type: "text", value: "multiply" },
    }),
    rectEl("polygon", "p3", [40, 0, 50, 10], {
      frameOpacity: { type: "length", value: 100 },
      frameBlendMode: { type: "text", value: "" },
    }),
    rectEl("polygon", "p4", [60, 0, 70, 10], {
      frameOpacity: { type: "length", value: 100 },
      frameBlendMode: { type: "text", value: "Normal" },
    }),
    {
      ...rectEl("rectangle", "r1", [0, 40, 10, 50]),
    },
    {
      ...rectEl("rectangle", "r2", [20, 40, 30, 50]),
    },
    {
      ...rectEl("polygon", "s1", [0, 80, 10, 90]),
      meta: env({
        symbolInstance: { symbol: "sym-1", instance: "si-1", piece: 0 },
      }),
    },
    {
      ...rectEl("polygon", "s2", [20, 80, 30, 90]),
      meta: env({
        symbolInstance: { symbol: "sym-1", instance: "si-2", piece: 0 },
      }),
    },
    {
      ...rectEl("polygon", "s3", [40, 80, 50, 90]),
      meta: env({
        symbolInstance: { symbol: "sym-2", instance: "si-3", piece: 0 },
      }),
    },
  ];
  const run = async (id: string, selection: ElementId[]) => {
    const r = unitRig(many(), {
      selection,
      reply: (m) => {
        const q = m.payload as { kind: string; items?: ElementId[] };
        if (m.kind !== "requestLookup" || q.kind !== "appearances") return;
        const asked = new Set((q.items ?? []).map((i) => String(i.id)));
        const answer = appearances.filter(
          (row) => asked.size === 0 || asked.has(String(row.item.id)),
        );
        return { kind: "lookup", payload: { kind: q.kind, answer } } as never;
      },
    });
    await r.run(`${C}.${id}`);
    expect(r.sent()).toEqual([]);
    expect(r.steps()).toBe(0);
    return ids(r.fake.selection());
  };

  it("Select same opacity matches the reference's opacity, and writes nothing", async () => {
    covers("command:media.paged.draw.command.selectSameOpacity");
    expect(await run("selectSameOpacity", [S("p1")])).toEqual(["p1", "p2"]);
    expect(await run("selectSameOpacity", [S("p3")])).toEqual(["p3", "p4"]);
  });

  it("Select same blending mode: names compare case-blind, unset is Normal", async () => {
    covers("command:media.paged.draw.command.selectSameBlendMode");
    expect(await run("selectSameBlendMode", [S("p1")])).toEqual(["p1", "p2"]);
    expect(await run("selectSameBlendMode", [S("p3")])).toEqual(["p3", "p4"]);
  });

  it("Select same appearance follows the look the engine names", async () => {
    covers("command:media.paged.draw.command.selectSameAppearance");
    expect(await run("selectSameAppearance", [R("r1")])).toEqual(["r1", "r2"]);
    expect(await run("selectSameAppearance", [S("p3")])).toEqual(["p3", "p4"]);
    expect(await run("selectSameAppearance", [S("p1")])).toEqual(["p1", "p2"]);
  });

  it("Select same graphic style follows the link, overridden or not", async () => {
    covers("command:media.paged.draw.command.selectSameGraphicStyle");
    expect(await run("selectSameGraphicStyle", [R("r1")])).toEqual([
      "r1",
      "r2",
    ]);
    // An unlinked reference has nothing to match on.
    expect(await run("selectSameGraphicStyle", [S("p1")])).toEqual(["p1"]);
  });

  it("Select same symbol instance selects every instance of that symbol", async () => {
    covers("command:media.paged.draw.command.selectSameSymbolInstance");
    expect(await run("selectSameSymbolInstance", [S("s1")])).toEqual([
      "s1",
      "s2",
    ]);
    expect(await run("selectSameSymbolInstance", [S("p1")])).toEqual(["p1"]);
  });

  it("Select same shape kind matches the element's own kind", async () => {
    covers("command:media.paged.draw.command.selectSameShapeKind");
    expect(await run("selectSameShapeKind", [R("r1")])).toEqual(["r1", "r2"]);
    expect(await run("selectSameShapeKind", [S("p1")])).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
      "s1",
      "s2",
      "s3",
    ]);
  });
});

describe("paged.draw commands, no engine — Global Edit [plugin-draw.select-same]", () => {
  const L: [number, number][] = [
    [0, 0],
    [30, 0],
    [30, 10],
    [10, 10],
    [10, 40],
    [0, 40],
  ];
  const at = (dx: number, dy: number, k = 1): [number, number][] =>
    L.map(([x, y]) => [x * k + dx, y * k + dy]);
  const shape = (id: string, pts: [number, number][]): FakeElement => ({
    ...openEl(id, pts),
    open: false,
  });
  const shapes = (): FakeElement[] => [
    shape("g1", at(100, 100)),
    shape("g2", at(300, 120)),
    shape("g3", at(500, 100, 2)),
    shape(
      "g4",
      at(100, 400).map(([x, y], i) => (i === 3 ? [x + 3, y] : [x, y])),
    ),
    rectEl("polygon", "g5", [0, 0, 30, 40]),
  ];
  const run = async (payload?: unknown) => {
    const r = unitRig(shapes(), {
      selection: [{ kind: "polygon", id: "g1" } as ElementId],
    });
    await r.run(`${C}.globalEdit`, payload);
    expect(r.sent()).toEqual([]);
    expect(r.steps()).toBe(0);
    return ids(r.fake.selection());
  };

  it("Global Edit selects every object of the same shape, wherever it sits", async () => {
    covers("command:media.paged.draw.command.globalEdit");
    expect(await run()).toEqual(["g1", "g2"]);
  });

  it("anySize matches a scaled copy; a tolerance takes in a nudged point", async () => {
    expect(await run({ anySize: true })).toEqual(["g1", "g2", "g3"]);
    expect(await run({ tolerance: 3 })).toEqual(["g1", "g2", "g4"]);
  });

  it("no selection, or a reference with no geometry, is a no-op", async () => {
    const r = unitRig(shapes(), { selection: [] });
    await r.run(`${C}.globalEdit`);
    expect(r.fake.selection()).toEqual([]);
  });
});

describe("paged.draw commands, no engine — type on a path", () => {
  it("Attach story to path flows the named story along the selected line and stamps the record; nothing selected sends nothing", async () => {
    covers("command:media.paged.draw.command.attachTextToPath");
    const r = rig([LINE]);
    await r.run(`${C}.attachTextToPath`, { storyId: "st1" });
    expect(r.steps()).toBe(1);
    const [attach, stamp] = r.leaves();
    expect(attach).toMatchObject({
      op: "attachTextToPath",
      args: { elementId: LINE, storyId: "st1" },
    });
    expect(stamp!.op).toBe("setPluginMetadata");
    expect(r.metaOf(LINE)?.data).toHaveProperty("textOnPath");
    const none = rig([]);
    await none.run(`${C}.attachTextToPath`, { storyId: "st1" });
    expect(none.sent()).toEqual([]);
    expect(none.logs.some((l) => l.includes("nothing selected"))).toBe(true);
  });

  it("Detach text from path unflows the story and clears the record, in one batch; nothing selected sends nothing", async () => {
    covers("command:media.paged.draw.command.detachTextFromPath");
    const r = rig([LINE]);
    await r.run(`${C}.attachTextToPath`, { storyId: "st1" });
    r.reset();
    await r.run(`${C}.detachTextFromPath`);
    expect(r.steps()).toBe(1);
    expect(r.leaves()[0]).toEqual({
      op: "detachTextFromPath",
      args: { elementId: LINE },
    });
    expect(r.metaOf(LINE)?.data ?? {}).not.toHaveProperty("textOnPath");
    const none = rig([]);
    await none.run(`${C}.detachTextFromPath`);
    expect(none.sent()).toEqual([]);
  });
});

describe("paged.draw commands, no engine — Create Outlines", () => {
  it("asks for the outlines of the selected text frames; a path sends nothing", async () => {
    covers("command:media.paged.draw.command.createOutlines");
    const FRAME = { kind: "textFrame", id: "tf" } as ElementId;
    const r = unitRig([rectEl("textFrame", "tf", [40, 300, 400, 380])], {
      selection: [FRAME],
    });
    await r.run(`${C}.createOutlines`);
    expect(r.sent()).toEqual([
      { op: "createOutlines", args: { items: [FRAME] } },
    ]);
    const none = rig([A]);
    await none.run(`${C}.createOutlines`);
    expect(none.sent()).toEqual([]);
  });
});

describe("paged.draw commands, no engine — the Path Options “…” commands raise the panel", () => {
  /** A "…" command on a host with shell doors: the Path Options panel is
   *  raised, the focus binding names the section, nothing is written. */
  const raises = async (id: string, section: string) => {
    const r = rig([A], { shell: true });
    await r.run(id);
    expect(r.opened).toEqual(["media.paged.draw.panel.pathOptions"]);
    expect(
      r.host.bindings.get("media.paged.draw.pathOptions.focus"),
    ).toMatchObject({ section, seq: 1 });
    expect(r.sent()).toEqual([]);
  };

  it("Offset path… raises Path Options at Offset path and writes nothing", async () => {
    covers("command:media.paged.draw.command.offsetPathOptions");
    await raises(`${C}.offsetPathOptions`, "offset");
  });

  it("Simplify… raises Path Options at Simplify", async () => {
    covers("command:media.paged.draw.command.simplifyPathOptions");
    await raises(`${C}.simplifyPathOptions`, "simplify");
  });

  it("Outline stroke… raises Path Options at Outline stroke", async () => {
    covers("command:media.paged.draw.command.outlineStrokeOptions");
    await raises(`${C}.outlineStrokeOptions`, "outlineStroke");
  });

  it("Arc… raises Path Options at Arc", async () => {
    covers("command:media.paged.draw.command.insertArcOptions");
    await raises(`${C}.insertArcOptions`, "arc");
  });

  it("Spiral… raises Path Options at Spiral", async () => {
    covers("command:media.paged.draw.command.insertSpiralOptions");
    await raises(`${C}.insertSpiralOptions`, "spiral");
  });

  it("Rectangular grid… raises Path Options at Rectangular grid", async () => {
    covers("command:media.paged.draw.command.insertRectGridOptions");
    await raises(`${C}.insertRectGridOptions`, "rectGrid");
  });

  it("Polar grid… raises Path Options at Polar grid", async () => {
    covers("command:media.paged.draw.command.insertPolarGridOptions");
    await raises(`${C}.insertPolarGridOptions`, "polarGrid");
  });

  it("Flare… raises Path Options at Flare [plugin-draw.tool-wave-3]", async () => {
    covers("command:media.paged.draw.command.insertFlareOptions");
    await raises(`${C}.insertFlareOptions`, "flare");
  });

  it("Rasterize… raises Path Options at Rasterize [plugin-platform.render-snapshot-v2]", async () => {
    covers("command:media.paged.draw.command.rasterizeOptions");
    await raises(`${C}.rasterizeOptions`, "rasterize");
  });

  it("Stroke weight within… raises Path Options at Select same weight", async () => {
    covers("command:media.paged.draw.command.selectSameStrokeWeightOptions");
    await raises(`${C}.selectSameStrokeWeightOptions`, "selectSameWeight");
  });
});
