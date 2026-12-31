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

// Live paint against the engine: what each command and tool does to the
// document and in how many undo steps. What a region or an edge becomes after
// an edit is `paged_vector_ops::live_paint`'s to test; painting edges, the gap
// size and the questions of an update are `live-paint-edges.spec.ts`.

import { t } from "@paged-media/strings";
import {
  describe,
  expect,
  it,
  beforeAll,
  afterAll,
  beforeEach,
  spyOn,
} from "bun:test";

import type {
  CanvasPointerEvent,
  CommandContribution,
  ElementId,
} from "@paged-media/plugin-api";
import type { AnchorTable } from "@paged-media/vector-geometry";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyDeleteLivePaintFace,
  applyFillLivePaintFace,
  applyMakeLivePaintGroup,
  applyRegenerateLivePaint,
  applyReleaseLivePaint,
  applySelectLivePaintFaces,
  createLivePaintBucketHandler,
  createLivePaintSelectHandler,
  fillLivePaintFaces,
  framePathMutationFor,
  getLivePaintFill,
  insertPathMutationFor,
  livePaintFacts,
  livePaintGroup,
  livePaintGroups,
  livePaintRowLabel,
  readPlanarRegions,
  setLivePaintFill,
  BIND_LIVE_PAINT_FACE,
  CLOSE_LIVE_PAINT_GAP_COMMAND_ID,
  PAINT_LIVE_PAINT_EDGE_COMMAND_ID,
  SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID,
  DELETE_LIVE_PAINT_FACE_COMMAND_ID,
  FILL_LIVE_PAINT_FACE_COMMAND_ID,
  LIVE_PAINT_COMMAND_IDS,
  LIVE_PAINT_DEFAULT_FILL,
  LIVE_PAINT_NOTE,
  LIVE_PAINT_PANEL_ID,
  LIVE_PAINT_TOOL_IDS,
  MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
  REGENERATE_LIVE_PAINT_COMMAND_ID,
  RELEASE_LIVE_PAINT_COMMAND_ID,
  SELECT_LIVE_PAINT_FACES_COMMAND_ID,
} from "../../src";
import { F4_OVERLAP, F5_OVER_CAP, F6_RING_PAIR } from "../fixtures/corpus";
import { openHost } from "./host";

/** The back square (100…300)². */
const A = { kind: "polygon", id: F4_OVERLAP.ids.polygon! } as ElementId;
/** The front square (200…400)²: the topmost path is number 0. */
const B = { kind: "polygon", id: F4_OVERLAP.secondId } as ElementId;
const OVERLAP = "0-1#0";

const anchorAt = (p: [number, number]) => ({
  anchor: [p[0], p[1]] as [number, number],
  left: [p[0], p[1]] as [number, number],
  right: [p[0], p[1]] as [number, number],
});

/** An axis-aligned rectangle as an anchor table. */
const rect = (x0: number, y0: number, x1: number, y1: number): AnchorTable => ({
  anchors: [
    anchorAt([x0, y0]),
    anchorAt([x1, y0]),
    anchorAt([x1, y1]),
    anchorAt([x0, y1]),
  ],
  subpathStarts: [0],
  subpathOpen: [false],
});

function pointer(
  pageId: string,
  point: [number, number],
  button = 0,
): CanvasPointerEvent {
  return {
    pageId,
    pagePoint: point,
    docPoint: point,
    modifiers: { shift: false, alt: false, cmd: false, ctrl: false },
    maxDelta: 0,
    button,
    target: null,
    pressure: 0.5,
    tiltX: 0,
    tiltY: 0,
    pointerType: "mouse",
  };
}

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

async function leaves(h: HeadlessHost): Promise<ElementId[]> {
  const out: ElementId[] = [];
  const walk = (nodes: { id?: unknown; children?: unknown[] }[]) => {
    for (const node of nodes) {
      if (node.id) out.push(node.id as ElementId);
      if (node.children) walk(node.children as never);
    }
  };
  walk((await h.host.document.tree()) as never);
  return out;
}

const idsOf = (els: readonly ElementId[]): string[] =>
  els.map((e) => String((e as { id: unknown }).id));

/** The bounding box of an element's anchor table, rounded to whole pt. */
async function bboxOf(
  h: HeadlessHost,
  id: ElementId,
): Promise<number[] | null> {
  const t = await h.host.document.pathAnchors(id);
  if (!t || t.anchors.length === 0) return null;
  const xs = t.anchors.map((a) => a.anchor[0]);
  const ys = t.anchors.map((a) => a.anchor[1]);
  return [
    Math.round(Math.min(...xs)),
    Math.round(Math.min(...ys)),
    Math.round(Math.max(...xs)),
    Math.round(Math.max(...ys)),
  ];
}

async function until(
  predicate: () => Promise<boolean>,
  what: string,
): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 3));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** The painted regions of the first group, with the shape of each. */
async function fills(h: HeadlessHost) {
  const [group] = await livePaintGroups(h.host);
  return (group?.livePaint.faces ?? []).flatMap(({ face, fill, item }) =>
    item ? [{ face, fill, id: item }] : [],
  );
}

describe("draw: what live paint says", () => {
  it("the panel note states regenerable-not-live, gaps, edges, questions, the caps and the z-order", () => {
    const note = t(LIVE_PAINT_NOTE);
    expect(note).toContain("nothing is repainted until you choose Update this");
    expect(note).toContain("treats small gaps as closed");
    expect(note).toContain("Show edge marks where a path stops short");
    expect(note).toContain("Hold Shift with the Bucket to paint an edge");
    expect(note).toContain("that paint stays as it is until you answer");
    expect(note).toContain("at most 1000 paths and 100 000 areas");
    expect(note).toContain("under the paths that bound it");
    expect(note).toContain(
      "Undo takes the group's record back with the artwork",
    );
  });

  it("the command titles carry the honest verbs", () => {
    expect(LIVE_PAINT_COMMAND_IDS).toEqual([
      MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
      FILL_LIVE_PAINT_FACE_COMMAND_ID,
      REGENERATE_LIVE_PAINT_COMMAND_ID,
      SELECT_LIVE_PAINT_FACES_COMMAND_ID,
      DELETE_LIVE_PAINT_FACE_COMMAND_ID,
      RELEASE_LIVE_PAINT_COMMAND_ID,
      PAINT_LIVE_PAINT_EDGE_COMMAND_ID,
      SET_LIVE_PAINT_GAP_SIZE_COMMAND_ID,
      CLOSE_LIVE_PAINT_GAP_COMMAND_ID,
    ]);
  });
});

describe("draw: live paint on two overlapping squares", () => {
  let h: HeadlessHost;

  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());

  beforeEach(async () => {
    await h.load(F4_OVERLAP.bytes());
    await h.host.selection.set([]);
    setLivePaintFill(LIVE_PAINT_DEFAULT_FILL);
  });

  const made = async () => {
    await h.host.selection.set([A, B]);
    return (await applyMakeLivePaintGroup(h.host))!;
  };

  it("has nine commands, two tools and a panel on the right", () => {
    for (const id of LIVE_PAINT_COMMAND_IDS)
      expect(commandFor(h, id).category).toBe("Live Paint");
    const panel = h
      .panelsContributed()
      .find((p) => p.id === LIVE_PAINT_PANEL_ID);
    expect(panel!.title).toBe("Live paint");
    expect(panel!.defaultDock).toBe("right");
  });

  it("INV-REG-1: the bucket is on its catalog key `k`; the selection avoids `shift+l`, which is taken", () => {
    const tools = h
      .toolsContributed()
      .filter((t) => (LIVE_PAINT_TOOL_IDS as readonly string[]).includes(t.id));
    expect(tools.map((t) => t.id)).toEqual([...LIVE_PAINT_TOOL_IDS]);
    const shortcuts = tools.map((t) => t.shortcut);
    // Illustrator's own keys: `k` (bucket) — free since the editor
    // retired its dead built-in Measure, so the bucket is on it — and
    // `shift+l` (selection), held by paged.image. Nothing in the bundle
    // collides either.
    expect(shortcuts).toEqual(["k", "shift+v"]);
    // Unique KEYS: a keyless tool (Repeat, Knife — see tools.ts) has no
    // key to collide, so it is not counted as one.
    const all = h
      .toolsContributed()
      .map((t) => t.shortcut)
      .filter((k): k is string => k !== undefined);
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter((k) => k === "k")).toHaveLength(1);
    expect(all).not.toContain("shift+l");
  });

  it("makes a group of the paths, topmost first, in one undo step", async () => {
    await h.host.selection.set([A, B]);
    const group = await applyMakeLivePaintGroup(h.host, { name: "Shield" });
    expect(group).toMatchObject({ id: "lp-1", name: "Shield" });
    expect(group!.sources).toEqual([B, A]);
    expect(group!.livePaint).toEqual({ gapSize: 0, faces: [], edges: [] });
    expect(livePaintRowLabel(group!)).toBe("2 members · 0 painted faces");
    await h.host.document.undo();
    expect(await livePaintGroups(h.host)).toEqual([]);
    expect(await h.host.document.getMetadata(A)).toBeNull();
  });

  it("makes none of a single path", async () => {
    await h.host.selection.set([A]);
    expect(await applyMakeLivePaintGroup(h.host)).toBeNull();
    expect(await livePaintGroups(h.host)).toEqual([]);
  });

  it("fills the region at a point, in one undo step", async () => {
    await made();
    const before = await leaves(h);
    const at = { x: 250, y: 250, fill: "Color/Black" };
    expect(await applyFillLivePaintFace(h.host, at)).toEqual([OVERLAP]);
    expect(await leaves(h)).toHaveLength(before.length + 1);
    const [fill] = await fills(h);
    expect(fill).toMatchObject({ face: OVERLAP, fill: "Color/Black" });
    expect(await bboxOf(h, fill!.id)).toEqual([200, 200, 300, 300]);
    // The paths stay as they are.
    expect(await bboxOf(h, A)).toEqual([100, 100, 300, 300]);
    expect(await bboxOf(h, B)).toEqual([200, 200, 400, 400]);
    // Both squares are filled, which would hide a fill under them.
    expect(idsOf(await leaves(h))).toEqual(["ua", "ub", String(fill!.id.id)]);
    await h.host.document.undo();
    expect(idsOf(await leaves(h))).toEqual(idsOf(before));
    expect(await fills(h)).toEqual([]);
  });

  it("fills a region again in place of its fill", async () => {
    await made();
    await applyFillLivePaintFace(h.host, { face: OVERLAP });
    const once = await leaves(h);
    await applyFillLivePaintFace(h.host, { face: OVERLAP, fill: "Color/Cyan" });
    expect(await leaves(h)).toHaveLength(once.length);
    expect(await fills(h)).toMatchObject([{ fill: "Color/Cyan" }]);
  });

  it("paints nothing for a region there is not, or a point outside", async () => {
    await made();
    const before = await leaves(h);
    expect(await applyFillLivePaintFace(h.host, { face: "9-9#9" })).toEqual([]);
    expect(await applyFillLivePaintFace(h.host, { x: 20, y: 20 })).toEqual([]);
    expect(await leaves(h)).toHaveLength(before.length);
  });

  it("follows an edit of a path only with an update, in one undo step", async () => {
    await made();
    await applyFillLivePaintFace(h.host, { faces: [OVERLAP, "0#0"] });
    const [fill] = await fills(h);
    await h.host.document.mutate(
      framePathMutationFor(B, rect(250, 250, 450, 450)),
    );
    expect(await bboxOf(h, fill!.id)).toEqual([200, 200, 300, 300]);
    const before = idsOf(await leaves(h));

    const result = await applyRegenerateLivePaint(h.host, { groupId: "lp-1" });
    expect(result).toEqual({ rebuilt: 2, dropped: [], asked: [] });
    const after = (await fills(h)).find((f) => f.face === OVERLAP)!;
    expect(await bboxOf(h, after.id)).toEqual([250, 250, 300, 300]);
    expect(await leaves(h)).toHaveLength(before.length);
    await h.host.document.undo();
    expect(idsOf(await leaves(h))).toEqual(before);
  });

  it("an update removes the fill of a region that is gone, and says which", async () => {
    await made();
    await applyFillLivePaintFace(h.host, { face: OVERLAP });
    await h.host.document.mutate(
      framePathMutationFor(B, rect(600, 600, 700, 700)),
    );
    const result = await applyRegenerateLivePaint(h.host, { groupId: "lp-1" });
    expect(result).toEqual({ rebuilt: 0, dropped: [OVERLAP], asked: [] });
    expect((await livePaintGroup(h.host))!.livePaint.faces).toEqual([]);
  });

  it("selects the shapes that fill the regions", async () => {
    await made();
    await applyFillLivePaintFace(h.host, { faces: [OVERLAP, "0#0"] });
    const group = { groupId: "lp-1" };
    expect(await applySelectLivePaintFaces(h.host, group)).toHaveLength(2);
    expect(h.host.selection.get()).toHaveLength(2);
    const one = await applySelectLivePaintFaces(h.host, {
      ...group,
      face: OVERLAP,
    });
    expect(await bboxOf(h, one[0]!)).toEqual([200, 200, 300, 300]);
    // A region without paint has no shape.
    const facts = (await livePaintFacts(h.host, "lp-1"))!;
    expect(facts.faces.map((f) => f.id)).toContain("1#0");
    const bare = { ...group, face: "1#0" };
    expect(await applySelectLivePaintFaces(h.host, bare)).toEqual([]);
  });

  it("removes the fill of a region, in one undo step", async () => {
    await made();
    await applyFillLivePaintFace(h.host, { face: OVERLAP });
    const filled = await leaves(h);
    expect(await applyDeleteLivePaintFace(h.host, { face: OVERLAP })).toEqual([
      OVERLAP,
    ]);
    expect(await leaves(h)).toHaveLength(filled.length - 1);
    expect((await livePaintGroup(h.host))!.livePaint.faces).toEqual([]);
    await h.host.document.undo();
    expect(idsOf(await leaves(h))).toEqual(idsOf(filled));
  });

  it("a released group leaves its paths and fills, in one undo step", async () => {
    await made();
    await applyFillLivePaintFace(h.host, { face: OVERLAP });
    const before = idsOf(await leaves(h));
    expect(await applyReleaseLivePaint(h.host, { groupId: "lp-1" })).toBe(true);
    expect(idsOf(await leaves(h))).toEqual(before);
    expect(await livePaintGroups(h.host)).toEqual([]);
    expect(await h.host.document.getMetadata(A)).toBeNull();
    await h.host.document.undo();
    expect(await fills(h)).toHaveLength(1);
  });

  describe("the live gesture tools (synthetic pointer events, real engine)", () => {
    /** Arm a handler over a document that already carries a group. */
    const armed = async (
      make: (
        host: HeadlessHost["host"],
      ) => ReturnType<typeof createLivePaintBucketHandler>,
    ) => {
      await h.host.selection.set([A, B]);
      await applyMakeLivePaintGroup(h.host);
      const handler = make(h.host);
      handler.onActivate(undefined as never);
      // Let the recipe resolve off the selection.
      await new Promise((r) => setTimeout(r, 30));
      return handler;
    };

    it("the BUCKET hovers a face and PREVIEWS its outline through the overlay", async () => {
      const handler = await armed(createLivePaintBucketHandler);
      handler.onPointerMove(pointer(F4_OVERLAP.pageId, [250, 250]));
      await until(async () => {
        const p = h.lastToolPreview();
        return p !== null && "anchors" in p;
      }, "the face highlight");
      const preview = h.lastToolPreview() as unknown as {
        pageId: string;
        anchors: ReadonlyArray<{ anchor: [number, number] }>;
        close?: boolean;
      };
      expect(preview.pageId).toBe(F4_OVERLAP.pageId);
      expect(preview.close).toBe(true);
      const xs = preview.anchors.map((a) => a.anchor[0]);
      const ys = preview.anchors.map((a) => a.anchor[1]);
      expect([
        Math.round(Math.min(...xs)),
        Math.round(Math.min(...ys)),
        Math.round(Math.max(...xs)),
        Math.round(Math.max(...ys)),
      ]).toEqual([200, 200, 300, 300]);
      // The resolved face id is published, so a panel can name it even
      // before it carries paint.
      expect(h.host.bindings.get(BIND_LIVE_PAINT_FACE)).toBe(OVERLAP);
      handler.onDeactivate("switch");
    });

    it("a BUCKET click fills the hovered face", async () => {
      const handler = await armed(createLivePaintBucketHandler);
      const before = await leaves(h);
      setLivePaintFill("Color/Black");
      expect(getLivePaintFill()).toBe("Color/Black");

      handler.onPointerDown(pointer(F4_OVERLAP.pageId, [250, 250]));
      await new Promise((r) => setTimeout(r, 40));
      handler.onPointerUp(pointer(F4_OVERLAP.pageId, [250, 250]));

      await until(
        async () => (await leaves(h)).length === before.length + 1,
        "the bucket fill",
      );
      const now = await fills(h);
      expect(now).toHaveLength(1);
      expect(now[0]!.face).toBe(OVERLAP);
      expect(await bboxOf(h, now[0]!.id)).toEqual([200, 200, 300, 300]);
      handler.onDeactivate("switch");
    });

    it("a BUCKET drag fills every face it crosses, in ONE plan", async () => {
      const handler = await armed(createLivePaintBucketHandler);
      const before = await leaves(h);

      // ua-only (150,150) → the overlap (250,250) → ub-only (370,370).
      handler.onPointerDown(pointer(F4_OVERLAP.pageId, [150, 150]));
      await new Promise((r) => setTimeout(r, 40));
      handler.onPointerMove(pointer(F4_OVERLAP.pageId, [250, 250]));
      handler.onPointerMove(pointer(F4_OVERLAP.pageId, [370, 370]));
      await new Promise((r) => setTimeout(r, 20));
      handler.onPointerUp(pointer(F4_OVERLAP.pageId, [370, 370]));

      await until(
        async () => (await leaves(h)).length === before.length + 3,
        "the three-face drag",
      );
      const now = await fills(h);
      expect(new Set(now.map((f) => f.face))).toEqual(
        new Set([OVERLAP, "0#0", "1#0"]),
      );
      handler.onDeactivate("switch");
    });

    it("the SELECTION tool picks a painted face's artwork, and says so when there is none", async () => {
      const handler = await armed(createLivePaintSelectHandler);
      await fillLivePaintFaces(
        h.host,
        (await livePaintGroup(h.host))!,
        [OVERLAP],
        "Color/Black",
      );
      const fillId = (await fills(h))[0]!.id;

      handler.onPointerDown(pointer(F4_OVERLAP.pageId, [250, 250]));
      await new Promise((r) => setTimeout(r, 40));
      handler.onPointerUp(pointer(F4_OVERLAP.pageId, [250, 250]));
      await until(
        async () => idsOf(h.host.selection.get())[0] === String(fillId.id),
        "the face selection",
      );
      expect(h.host.selection.get()).toHaveLength(1);
      handler.onDeactivate("switch");
    });

    it("a gesture over empty space is an honest no-op", async () => {
      const handler = await armed(createLivePaintBucketHandler);
      const before = await leaves(h);
      handler.onPointerDown(pointer(F4_OVERLAP.pageId, [20, 20]));
      await new Promise((r) => setTimeout(r, 30));
      handler.onPointerUp(pointer(F4_OVERLAP.pageId, [20, 20]));
      await new Promise((r) => setTimeout(r, 40));
      expect(await leaves(h)).toHaveLength(before.length);
      handler.onDeactivate("switch");
    });
  });
});

describe("draw: how many paths live paint takes", () => {
  let h: HeadlessHost;
  let ids: ElementId[];

  beforeAll(async () => {
    h = await openHost();
    await h.load(F5_OVER_CAP.bytes());
    h.loadBundle(drawBundle);
    ids = Array.from(
      { length: F5_OVER_CAP.count },
      (_, i) => ({ kind: "polygon", id: F5_OVER_CAP.idAt(i) }) as ElementId,
    );
  });
  afterAll(() => h?.dispose());

  it("refuses 1001 with the engine's sentence, and changes nothing", async () => {
    await h.host.selection.set(ids);
    const warn = spyOn(h.host.log, "warn");
    expect(await applyMakeLivePaintGroup(h.host)).toBeNull();
    expect(String(warn.mock.calls[0])).toContain(
      "planar arrangement takes at most 1000",
    );
    warn.mockRestore();
    expect(await livePaintGroups(h.host)).toEqual([]);
    expect(await h.host.document.getMetadata(ids[0]!)).toBeNull();
  });

  it("takes forty", async () => {
    await h.host.selection.set(ids.slice(0, 40));
    const group = await applyMakeLivePaintGroup(h.host);
    expect(group!.sources).toHaveLength(40);
  });
});

describe("draw: the regions the engine reads", () => {
  let h: HeadlessHost;

  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());

  it("GAPS: two open paths that ALMOST enclose a square do not bound it", async () => {
    await h.load(F4_OVERLAP.bytes());
    // Two open polylines tracing a 200 × 200 box with a 10 pt gap at the
    // top-left corner. Illustrator's Live Paint fills that box with a
    // gap tolerance; here there is no tolerance to set, so it is not a
    // face at all — and the caller is told rather than shown an empty
    // bucket.
    const leg = (points: [number, number][]) =>
      insertPathMutationFor(
        F4_OVERLAP.pageId,
        points.map((p) => ({ anchor: p, left: p, right: p })),
        true,
      );
    const before = idsOf(await leaves(h));
    await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          leg([
            [100, 100],
            [300, 100],
            [300, 300],
          ]),
          leg([
            [300, 300],
            [100, 300],
            [100, 110],
          ]),
        ],
      },
    });
    const minted = (await leaves(h)).filter(
      (e) => !before.includes(String(e.id)),
    );
    expect(minted).toHaveLength(2);

    const result = await readPlanarRegions(h.host, minted);
    expect(result).not.toBeNull();
    expect(result!.found).toBe(true);
    // The 200 × 200 box would be 40,000 pt². Nothing that big comes
    // back: each OPEN subpath is implicitly CLOSED on itself by the
    // kernel's path conversion (a straight chord from its last anchor to
    // its first), which is a DIFFERENT arrangement — two triangles — and
    // not gap bridging.
    const areas = result!.faces.map((f) => f.area);
    expect(areas.length).toBeGreaterThan(0);
    expect(Math.max(...areas)).toBeLessThan(39500);
    expect(areas.reduce((n, a) => n + a, 0)).toBeLessThan(39500);
  });

  it("GAPS: an OPEN member contributes its implicit closure, with real area", async () => {
    await h.load(F6_RING_PAIR.bytes());
    const outer = {
      kind: "polygon",
      id: F6_RING_PAIR.ids.polygon!,
    } as ElementId;
    const open = { kind: "polygon", id: F6_RING_PAIR.openId } as ElementId;
    const result = await readPlanarRegions(h.host, [outer, open]);
    expect(result!.found).toBe(true);
    // The open 3-anchor path is DISJOINT from the outer quad, so it can
    // only contribute a face by being closed — which it is. Its face is
    // the triangle (500,100)-(600,200)-(500,300): 10,000 pt².
    const areas = result!.faces
      .map((f) => Math.round(f.area))
      .sort((a, b) => a - b);
    expect(areas).toContain(10000);
  });

  it("EDGES: a face names the edges round it; nothing strokes them", async () => {
    await h.load(F4_OVERLAP.bytes());
    const result = await readPlanarRegions(h.host, [B, A]);
    expect(result!.found).toBe(true);
    const face = result!.faces.find((f) => f.id === OVERLAP)!;
    // The per-face vocabulary: the outline and, since engine ADR 1395, the
    // ids of the edges round it. A closed face names no gap. Stroking an
    // edge is still not built, so nothing here writes one.
    expect(Object.keys(face).sort()).toEqual([
      "anchors",
      "area",
      "edgeIds",
      "id",
      "inside",
      "signature",
      "subpathStarts",
    ]);
    // A face's outline is a closed loop through SEVERAL members (four
    // corners of the overlap, two from each square), so its edges come
    // from both inputs: `<inputs>~<n>`, each id once.
    expect(face.anchors).toHaveLength(4);
    expect(face.signature).toEqual([0, 1]);
    const edges = face.edgeIds ?? [];
    expect(new Set(edges).size).toBe(edges.length);
    for (const id of edges) expect(id).toMatch(/^\d+(-\d+)*~\d+$/);
    const inputs = new Set(edges.map((id) => id.split("~")[0]));
    expect([...inputs].sort()).toEqual(["0", "1"]);
  });
});
