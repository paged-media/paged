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

// Live paint's edges, gaps and questions against the engine (draw ADR 378,
// engine ADRs 1508 and 1552).

import type {
  CanvasPointerEvent,
  ElementId,
  Mutation,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import {
  applyCloseLivePaintGap,
  applyFillLivePaintFace,
  applyMakeLivePaintGroup,
  applyPaintLivePaintEdge,
  applyRegenerateLivePaint,
  applyReleaseLivePaint,
  applySetLivePaintGapSize,
  createLivePaintBucketHandler,
  drawBundle,
  framePathMutationFor,
  livePaintFacts,
  livePaintGroups,
} from "../../src";
import { setLivePaintStroke } from "../../src/handlers/live-paint";
import { F4_OVERLAP } from "../fixtures/corpus";
import { openHost } from "./host";

type P = [number, number];
const A = { kind: "polygon", id: F4_OVERLAP.ids.polygon! } as ElementId;
const B = { kind: "polygon", id: F4_OVERLAP.secondId } as ElementId;
const OVERLAP = "0-1#0";

let h: HeadlessHost;

beforeAll(async () => {
  h = await openHost();
  h.loadBundle(drawBundle);
});
afterAll(() => h?.dispose());
beforeEach(() => h.load(F4_OVERLAP.bytes()));

/** The paint of the one group. */
const only = async () => (await livePaintGroups(h.host))[0]!.livePaint;
/** What its paths divide the page into: its gaps, by whether they count as
 *  closed, and the regions they open. */
async function look() {
  const facts = (await livePaintFacts(h.host, "lp-1"))!;
  return {
    gaps: facts.gaps.filter((g) => !g.bridged),
    bridged: facts.gaps.filter((g) => g.bridged),
    opened: facts.faces.filter((f) => f.gaps.length > 0).map((f) => f.id),
  };
}
const fills = async () => (await only()).faces.flatMap((f) => f.item ?? []);

async function order(): Promise<string[]> {
  const out: string[] = [];
  const walk = (nodes: readonly { id?: unknown; children?: unknown }[]) => {
    for (const n of nodes) {
      if (n.id) out.push(String((n.id as { id: unknown }).id));
      walk((n.children as typeof nodes) ?? []);
    }
  };
  walk(await h.host.document.tree());
  return out;
}

const paint = (id: ElementId, value: string | null): Mutation => ({
  op: "setElementProperty",
  args: {
    elementId: id,
    path: "frameFillColor",
    value: { type: "colorRef", value },
  },
});

const closed = (...points: P[]) => ({
  anchors: points.map((p) => ({ anchor: p, left: p, right: p })),
  subpathStarts: [0],
  subpathOpen: [false],
});

async function outlined(): Promise<void> {
  const out = await h.host.document.mutate({
    op: "batch",
    args: { ops: [paint(A, null), paint(B, null)] },
  });
  expect(out.applied).toBe(true);
}

async function valueOf(id: ElementId, path: string): Promise<unknown> {
  const read = await h.host.document.elementProperties(id);
  const value = read?.entries.find((e) => e.path === path)?.value;
  return (value as { value?: unknown } | null | undefined)?.value;
}

/** Put an open or closed polyline on F4's page. */
async function put(points: P[], isOpen: boolean): Promise<ElementId> {
  const page = (await h.host.document.pathAnchors(A))!.pageId!;
  const before = new Set(await order());
  const out = await h.host.document.mutate({
    op: "insertPath",
    args: {
      pageId: page,
      anchors: points.map((p) => ({ anchor: p, left: p, right: p })),
      open: isOpen,
    },
  } as Mutation);
  expect(out.applied).toBe(true);
  const id = (await order()).find((x) => !before.has(x))!;
  const node = (await h.host.document.tree()) as unknown[];
  const kind = JSON.stringify(node).includes(`"graphicLine","id":"${id}"`)
    ? "graphicLine"
    : "polygon";
  return { kind, id } as ElementId;
}

async function group(...members: ElementId[]): Promise<void> {
  await h.host.selection.set(members);
  expect(await applyMakeLivePaintGroup(h.host)).not.toBeNull();
}

describe("where the paint goes", () => {
  it("a fill goes under outlined members, so their strokes stay whole", async () => {
    await outlined();
    await group(A, B);
    await applyFillLivePaintFace(h.host, { face: OVERLAP });
    const fill = (await fills())[0]!;
    expect(await order()).toEqual([String(fill.id), "ua", "ub"]);
    // Painted again, and updated: still there, and one of it.
    await applyFillLivePaintFace(h.host, { face: "0#0" });
    await applyRegenerateLivePaint(h.host);
    expect((await order()).slice(-2)).toEqual(["ua", "ub"]);
    expect(await order()).toHaveLength(4);
  });

  it("a filled member would hide it: the fill goes over that one", async () => {
    await outlined();
    await h.host.document.mutate(paint(A, "Color/Black"));
    await group(A, B);
    await applyFillLivePaintFace(h.host, { face: OVERLAP });
    const fill = (await fills())[0]!;
    expect(await order()).toEqual(["ua", String(fill.id), "ub"]);
  });
});

describe("painted edges", () => {
  it("one is a stroked open path over the members, in one step", async () => {
    await outlined();
    await group(A, B);
    const facts = (await livePaintFacts(h.host, "lp-1"))!;
    const at = facts.edges.find((e) => e.drawn)!;
    const stroke = { stroke: "Color/Black", weight: 3 };
    expect(
      await applyPaintLivePaintEdge(h.host, { edge: at.id, ...stroke }),
    ).toEqual([at.id]);
    const { edges } = await only();
    expect(edges).toMatchObject([{ edge: at.id, ...stroke }]);
    const id = edges[0]!.item!;
    expect((await order()).at(-1)).toBe(String(id.id));
    const table = (await h.host.document.pathAnchors(id))!;
    expect(table.anchors).toHaveLength(at.outline.anchors.length);
    expect(table.subpathOpen).toEqual([true]);
    expect(await valueOf(id, "frameStrokeColor")).toBe("Color/Black");
    expect(await valueOf(id, "frameStrokeWeight")).toBe(3);

    await h.host.document.undo();
    expect((await only()).edges).toEqual([]);
  });

  it("is named by a point, repainted in place, and taken off", async () => {
    await outlined();
    await group(A, B);
    const near = { x: 202, y: 250 };
    const [id] = await applyPaintLivePaintEdge(h.host, { ...near, weight: 1 });
    expect(id).toBeDefined();
    await applyPaintLivePaintEdge(h.host, { ...near, weight: 4 });
    const { edges } = await only();
    expect(edges).toHaveLength(1);
    expect(await valueOf(edges[0]!.item!, "frameStrokeWeight")).toBe(4);
    await applyPaintLivePaintEdge(h.host, { ...near, stroke: null });
    expect(await order()).toEqual(["ua", "ub"]);
    expect((await only()).edges).toEqual([]);
  });

  it("survives an update of a moved member, and Release keeps it", async () => {
    await outlined();
    await group(A, B);
    await applyPaintLivePaintEdge(h.host, { x: 202, y: 250 });
    await h.host.document.mutate(
      framePathMutationFor(
        B,
        closed([210, 210], [410, 210], [410, 410], [210, 410]),
      ),
    );
    const out = await applyRegenerateLivePaint(h.host);
    expect(out).toMatchObject({ dropped: [], asked: [] });
    const { edges } = await only();
    expect(edges).toHaveLength(1);
    await applyReleaseLivePaint(h.host);
    expect(await order()).toContain(String(edges[0]!.item!.id));
    expect(await livePaintGroups(h.host)).toEqual([]);
  });

  it("Shift with the Bucket paints the edges it crosses", async () => {
    await outlined();
    await group(A, B);
    setLivePaintStroke({ stroke: "Color/Black", weight: 2 });
    const page = (await h.host.document.pathAnchors(A))!.pageId!;
    const event = (point: P): CanvasPointerEvent => ({
      pageId: page,
      pagePoint: point,
      docPoint: point,
      modifiers: { shift: true, alt: false, cmd: false, ctrl: false },
      maxDelta: 0,
      button: 0,
      target: null,
      pressure: 0.5,
      tiltX: 0,
      tiltY: 0,
      pointerType: "mouse",
    });
    const tool = createLivePaintBucketHandler(h.host);
    tool.onActivate?.({} as never);
    const wait = () => new Promise((r) => setTimeout(r, 60));
    await wait();
    tool.onPointerMove?.(event([201, 250]));
    await wait();
    tool.onPointerDown?.(event([201, 250]));
    tool.onPointerUp?.(event([201, 250]));
    for (let i = 0; i < 50 && !(await only()).edges.length; i++) await wait();
    expect((await only()).edges).toHaveLength(1);
    tool.onDeactivate?.("switch" as never);
  });
});

describe("gaps", () => {
  // A square open at the top by 2 pt, beside a closed one.
  const cup: P[] = [
    [60, 500],
    [60, 560],
    [120, 560],
    [120, 500],
    [62, 500],
  ];
  const far: P[] = [
    [200, 500],
    [240, 500],
    [240, 540],
    [200, 540],
  ];

  it("one no wider than the gap size counts as closed; the path stays open", async () => {
    const member = await put(cup, true);
    await group(member, await put(far, false));
    const open = await look();
    expect(open.gaps).toHaveLength(1);
    const face = open.opened[0]!;
    expect(await applyFillLivePaintFace(h.host, { face })).toEqual([]);

    expect(await applySetLivePaintGapSize(h.host, { size: 3 })).toBe(true);
    const bridged = await look();
    expect([bridged.gaps.length, bridged.bridged.length]).toEqual([0, 1]);
    expect(await applyFillLivePaintFace(h.host, { face })).toEqual([face]);
    expect(await applyRegenerateLivePaint(h.host)).toMatchObject({
      rebuilt: 1,
      dropped: [],
    });
    expect((await h.host.document.pathAnchors(member))!.subpathOpen).toEqual([
      true,
    ]);

    // Closed for good: the fill needs no gap size any more.
    expect(await applyCloseLivePaintGap(h.host)).toHaveLength(1);
    expect((await h.host.document.pathAnchors(member))!.subpathOpen).toEqual([
      false,
    ]);
    await applySetLivePaintGapSize(h.host, { size: 0 });
    expect((await look()).opened).toEqual([]);
    expect(await applyRegenerateLivePaint(h.host)).toMatchObject({
      rebuilt: 1,
    });
  });

  it("ends that stop short of another path reach it", async () => {
    const wall = await put(
      [
        [60, 502],
        [60, 560],
        [120, 560],
        [120, 502],
      ],
      true,
    );
    const lid = await put(
      [
        [40, 480],
        [140, 480],
        [140, 500],
        [40, 500],
      ],
      false,
    );
    await group(wall, lid);
    expect((await look()).gaps).toHaveLength(1);
    await applySetLivePaintGapSize(h.host, { size: 2.5 });
    expect((await look()).bridged).toHaveLength(1);
    expect(await applyCloseLivePaintGap(h.host)).toHaveLength(1);
    const table = (await h.host.document.pathAnchors(wall))!;
    const ys = [table.anchors[0]!, table.anchors.at(-1)!].map(
      (a) => a.anchor[1] + (table.itemTransform?.[5] ?? 0),
    );
    expect(ys.map(Math.round)).toEqual([500, 500]);
    const after = await look();
    expect([after.gaps.length, after.bridged.length]).toEqual([0, 0]);
  });
});

describe("an update asks before it guesses", () => {
  it("a region a path now divides waits, and is painted once answered", async () => {
    const wide = await put(
      [
        [60, 500],
        [260, 500],
        [260, 540],
        [60, 540],
      ],
      false,
    );
    const bar = await put(
      [
        [150, 600],
        [170, 600],
        [170, 680],
        [150, 680],
      ],
      false,
    );
    await group(wide, bar);
    const [paint] = await livePaintGroups(h.host);
    const face = paint!.sources.findIndex((i) => i.id === wide.id);
    await applyFillLivePaintFace(h.host, { face: `${face}#0` });
    const fill = (await fills())[0]!;
    // The bar now crosses the band.
    const stored = (await h.host.document.pathAnchors(bar))!;
    await h.host.document.mutate(
      framePathMutationFor(bar, {
        anchors: stored.anchors.map((a) => {
          const p: P = [a.anchor[0], a.anchor[1] - 120];
          return { anchor: p, left: p, right: p };
        }),
        subpathStarts: [0],
        subpathOpen: [false],
      }),
    );
    const asked = await applyRegenerateLivePaint(h.host);
    expect(asked.asked).toMatchObject([{ kind: "split", target: "face" }]);
    expect(asked.dropped).toEqual([]);
    // Nothing was touched.
    expect(await order()).toContain(String(fill.id));
    expect((await only()).faces).toHaveLength(1);

    const done = await applyRegenerateLivePaint(h.host, {
      answers: { [asked.asked[0]!.id]: "all" },
    });
    expect(done).toMatchObject({ rebuilt: 2, asked: [] });
    expect(await fills()).toHaveLength(2);
    expect((await only()).faces).toHaveLength(2);
  });
});
