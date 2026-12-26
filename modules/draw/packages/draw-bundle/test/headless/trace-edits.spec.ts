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
// Draw ADR 377 — a trace edited by hand is replaced only when the person says
// so, by the command and by the live re-trace alike; and a cropped picture is
// traced at the resolution of the crop. REAL tracer, REAL engine.

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type {
  BundleHost,
  ElementId,
  Mutation,
  Notification,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import {
  applyImageTrace,
  applyKeepEditedTrace,
  applyRetraceImage,
  clipToOutline,
  decodeSideFor,
  drawBundle,
  imageTraceOf,
  isUntouched,
  liveRetraceOf,
  traceEditsOf,
  traceGenerationOf,
  tracedRegionOf,
  traceSwatchMutationFor,
  withImageTrace,
} from "../../src";
import { linkIndex } from "../../src/link-index";
import { imageItem, packageWithSpread, pngBytes } from "../fixtures/build-idml";
import { oneDocument } from "../one-document";
import { openHost } from "./host";

const IMG = { kind: "rectangle", id: "upic" } as ElementId;
type Rgba = [number, number, number, number];

/** `size` square pixels painted by `paint`. */
function pixels(size: number, paint: (x: number, y: number) => Rgba) {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) out.set(paint(x, y), (y * size + x) * 4);
  return out;
}

const WHITE: Rgba = [255, 255, 255, 255];
const INKS: Rgba[] = [
  [220, 30, 30, 255],
  [30, 160, 60, 255],
  [30, 60, 200, 255],
];
/** Three coloured blocks side by side, moved right by `shift`. */
const blocks = (shift = 0) =>
  pixels(48, (x, y) => {
    const n = Math.floor((x - shift - 2) / 15);
    const inner = (x - shift - 2) % 15;
    return y >= 10 && y < 36 && n >= 0 && n < 3 && inner < 11
      ? INKS[n]!
      : WHITE;
  });

const doc = () =>
  packageWithSpread(
    imageItem(
      "upic",
      "100 100 292 292",
      "file:blocks.png",
      pngBytes(48, 48, blocks()),
      { width: 48, height: 48 },
    ),
  );

const set = (elementId: ElementId, path: string, value: unknown) =>
  ({
    op: "setElementProperty",
    args: { elementId, path, value },
  }) as unknown as Mutation;

describe("draw conformance — a trace edited by hand (ADR 377)", () => {
  let h: HeadlessHost;
  let regions: ElementId[];
  let told: Notification[];
  let host: BundleHost;

  const names = (ids: readonly ElementId[]) =>
    ids.map((id) => String(id.id)).sort();
  const current = async () =>
    (
      await traceGenerationOf(
        h.host,
        IMG,
        imageTraceOf(await h.host.document.getMetadata(IMG)),
      )
    ).regions;
  const apply = async (m: Mutation) =>
    expect((await h.host.document.mutate(m)).applied).toBe(true);
  const relink = () =>
    h.host.document.mutateWithBytes(
      { op: "replaceImageBytes", args: { elementId: "upic", bytes: [] } },
      pngBytes(48, 48, blocks(1)),
    );

  /** The host with notices kept in `told` and `own` in place of its parts. */
  const standIn = (own: Partial<BundleHost>): BundleHost =>
    oneDocument(
      new Proxy(h.host, {
        get(target, prop, receiver) {
          if (prop === "supports")
            return (f: string) => f === "notify@1" || target.supports(f);
          if (prop === "notify") return (n: Notification) => void told.push(n);
          return prop in own
            ? own[prop as keyof BundleHost]
            : (Reflect.get(target, prop, receiver) as unknown);
        },
      }),
    );

  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  beforeEach(async () => {
    await h.load(doc());
    await h.host.selection.set([IMG]);
    regions = await applyImageTrace(h.host, { live: true });
    expect(regions).toHaveLength(3);
    await liveRetraceOf(h.host)!.idle();
    told = [];
    host = standIn({});
  });

  it("a fresh trace is untouched, and says how it was sampled", async () => {
    const edits = (await traceEditsOf(h.host, IMG))!;
    expect(edits).toMatchObject({
      regions: 3,
      edited: 0,
      removed: 0,
      unknown: 0,
      group: false,
    });
    expect(edits.record.count).toBe(3);
    expect(edits.record.traced).toEqual([48, 48]);
    expect(isUntouched(edits)).toBe(true);
  });

  it("a fresh centreline trace is untouched", async () => {
    await applyRetraceImage(h.host, { sourceId: IMG, preset: "lineArt" });
    const edits = (await traceEditsOf(h.host, IMG))!;
    expect(edits.record.options.mode).toBe("centerline");
    expect(isUntouched(edits)).toBe(true);
  });

  const HAND: [string, (id: ElementId) => Promise<Mutation>][] = [
    [
      "a moved point",
      async (id) => {
        const [x, y] = (await h.host.document.pathAnchors(id))!.anchors[0]!
          .anchor;
        return {
          op: "pathPointSet",
          args: {
            elementId: id,
            index: 0,
            role: "anchor",
            position: [x + 4, y],
          },
        } as unknown as Mutation;
      },
    ],
    [
      "a moved handle",
      async (id) => {
        const [x, y] = (await h.host.document.pathAnchors(id))!.anchors[0]!
          .left;
        return {
          op: "pathPointSet",
          args: { elementId: id, index: 0, role: "left", position: [x + 6, y] },
        } as unknown as Mutation;
      },
    ],
    [
      "its swatch recoloured",
      async (id) => {
        const { linked } = await linkIndex(h.host).snapshot();
        const paint = linked
          .filter((l) => l.id.id === id.id)
          .map((l) => tracedRegionOf(l.envelope)?.paint)[0]!;
        const { spec } = (
          traceSwatchMutationFor(paint, [255, 0, 255]) as {
            args: { spec: unknown };
          }
        ).args;
        return {
          op: "editSwatch",
          args: { swatchId: paint, spec },
        } as unknown as Mutation;
      },
    ],
    [
      "a stroke added",
      async (id) =>
        set(id, "frameStrokeColor", { type: "colorRef", value: "Color/Black" }),
    ],
    [
      "its opacity changed",
      async (id) => set(id, "frameOpacity", { type: "length", value: 40 }),
    ],
    [
      "a region deleted",
      async (id) =>
        ({
          op: "deleteFrame",
          args: { frameId: String(id.id) },
        }) as unknown as Mutation,
    ],
  ];

  for (const [name, edit] of HAND)
    it(`${name}: the command leaves the trace alone until told to replace it`, async () => {
      covers("command:media.paged.draw.command.retraceImage");
      await apply(await edit(regions[1]!));
      const before = names(await current());
      const steps = (await h.host.document.undoLog()).undo.length;
      expect(isUntouched((await traceEditsOf(h.host, IMG))!)).toBe(false);

      expect(await applyRetraceImage(host, { sourceId: IMG })).toEqual([]);
      expect(names(await current())).toEqual(before);
      expect((await h.host.document.undoLog()).undo).toHaveLength(steps);
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({
        outcome: "blocked",
        documentChanged: false,
        remedy: { args: { sourceId: IMG } },
      });

      const replaced = await applyRetraceImage(host, {
        sourceId: IMG,
        replaceEdited: true,
      });
      expect(replaced).toHaveLength(3);
      await h.host.document.undo();
      expect(names(await current())).toEqual(before);
    });

  it("the group's own look counts", async () => {
    const { group } = await traceGenerationOf(
      h.host,
      IMG,
      imageTraceOf(await h.host.document.getMetadata(IMG)),
    );
    await apply(set(group!, "frameOpacity", { type: "length", value: 50 }));
    expect((await traceEditsOf(h.host, IMG))!.group).toBe(true);
  });

  it("a new picture under a LIVE trace that was edited leaves it alone; Keep edited stops asking", async () => {
    const live = liveRetraceOf(h.host)!;
    for (const [, edit] of HAND.slice(0, 2))
      await apply(await edit(regions[0]!));
    await live.idle();
    expect((await relink()).applied).toBe(true);
    await live.idle();
    await live.idle();
    expect(names(await current())).toEqual(names(regions));
    expect((await traceEditsOf(h.host, IMG))!.edited).toBe(1);

    expect(await applyKeepEditedTrace(h.host, IMG)).toBe(true);
    const record = imageTraceOf(await h.host.document.getMetadata(IMG))!;
    expect(record.live).toBe(false);
    expect(record.count).toBe(3);
    await h.host.document.undo();
    expect(imageTraceOf(await h.host.document.getMetadata(IMG))!.live).toBe(
      true,
    );
  });

  it("a new picture under an untouched LIVE trace is still traced again", async () => {
    const live = liveRetraceOf(h.host)!;
    expect((await relink()).applied).toBe(true);
    await live.idle();
    await live.idle();
    expect(names(await current())).not.toEqual(names(regions));
  });

  it("a trace of an older version cannot be judged, so it is not replaced unasked", async () => {
    const { linked } = await linkIndex(h.host).snapshot();
    for (const { id, envelope } of linked) {
      const marker = tracedRegionOf(envelope);
      if (!marker) continue;
      const { color: _color, ...older } = marker;
      await h.host.document.setMetadata(id, {
        v: 1,
        data: { tracedRegion: older },
      });
    }
    const envelope = await h.host.document.getMetadata(IMG);
    const { count: _count, ...record } = imageTraceOf(envelope)!;
    await h.host.document.setMetadata(IMG, withImageTrace(envelope, record));
    expect((await traceEditsOf(h.host, IMG))!.unknown).toBe(3);
    expect(await applyRetraceImage(host, { sourceId: IMG })).toEqual([]);
    expect(names(await current())).toEqual(names(regions));
    expect(told).toHaveLength(1);
  });

  /** `host`, with `meanwhile` run while the picture is decoded. */
  const during = (meanwhile: () => Promise<unknown>): BundleHost => {
    const assets = Object.create(h.host.assets) as BundleHost["assets"];
    assets.decodeImage = async (...args) => {
      await meanwhile();
      return h.host.assets.decodeImage!(...args);
    };
    return standIn({ assets });
  };

  it("an edit made while the picture is traced again is kept", async () => {
    const slow = during(async () => apply(await HAND[0]![1](regions[0]!)));
    expect(await applyRetraceImage(slow, { sourceId: IMG })).toEqual([]);
    expect(names(await current())).toEqual(names(regions));
    expect(told.map((n) => n.outcome)).toEqual(["blocked"]);
  });

  it("a picture replaced or deleted while it is traced: nothing is written from the old one", async () => {
    expect(await applyKeepEditedTrace(h.host, IMG)).toBe(true);
    const replaced = during(relink);
    expect(await applyRetraceImage(replaced, { sourceId: IMG })).toEqual([]);
    expect(told.map((n) => n.outcome)).toEqual(["conflict"]);
    const deleted = during(() =>
      apply({
        op: "deleteFrame",
        args: { frameId: "upic" },
      } as unknown as Mutation),
    );
    expect(await applyRetraceImage(deleted, { sourceId: IMG })).toEqual([]);
    expect(told.map((n) => n.outcome)).toEqual(["conflict", "conflict"]);
  });
});

describe("draw conformance — a cropped picture is traced at its own resolution (ADR 377)", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());

  const SIZE = 1536;
  const [CX, CY, CROP] = [700, 300, 512];
  /** Fine bars and a half-transparent block, different everywhere. */
  const big = pixels(SIZE, (x, y) => {
    if (x % 64 < 20 && y % 96 < 5 + ((x >> 6) % 7)) return [20, 20, 20, 255];
    if (x % 128 > 70 && x % 128 < 110 && y % 96 > 40 && y % 96 < 80)
      return [200, 40, 40, 128];
    return WHITE;
  });
  const cut = pixels(CROP, (x, y) => {
    const at = ((y + CY) * SIZE + x + CX) * 4;
    return [...big.subarray(at, at + 4)] as Rgba;
  });

  const trace = async (png: Uint8Array, side: number, transform: string) => {
    await h.load(
      packageWithSpread(
        imageItem(
          "upic",
          "100 100 356 356",
          "file:big.png",
          png,
          { width: side, height: side },
          transform,
        ),
      ),
    );
    await h.host.selection.set([IMG]);
    await applyImageTrace(h.host, { pathMode: "polygon" });
    const record = imageTraceOf(await h.host.document.getMetadata(IMG))!;
    const { linked } = await linkIndex(h.host).snapshot();
    return {
      record,
      shapes: linked
        .flatMap((l) => {
          const m = tracedRegionOf(l.envelope);
          return m ? [`${m.color} ${m.shape}`] : [];
        })
        .sort(),
    };
  };

  it("a 512 px crop of a larger picture traces as the same crop decoded alone", async () => {
    const cropped = await trace(
      pngBytes(SIZE, SIZE, big),
      SIZE,
      `0.5 0 0 0.5 ${100 - CX / 2} ${100 - CY / 2}`,
    );
    const alone = await trace(
      pngBytes(CROP, CROP, cut),
      CROP,
      "0.5 0 0 0.5 100 100",
    );
    expect(cropped.record.traced).toEqual([CROP, CROP]);
    expect(cropped.record.scale).toBe(1);
    expect(cropped.shapes.length).toBeGreaterThan(20);
    expect(cropped.shapes).toEqual(alone.shapes);
  }, 60_000);

  it("the size asked for fills the budget with what the frame shows", () => {
    const budget = { maxDimension: 4096, maxPixels: 1024 * 1024 };
    const side = (scale: number) =>
      decodeSideFor({
        bounds: [0, 0, 512, 512],
        links: [
          { hostSelfId: "u", imageTransform: [scale, 0, 0, scale, 0, 0] },
        ],
        selfId: "u",
        width: 6000,
        height: 4000,
        budget,
      });
    // The frame shows 512 of 6000 pixels: all of them are read.
    expect(side(1)).toBe(6000);
    // It shows 2048: half of them fit.
    expect(side(0.25)).toBe(3000);
    // It shows the whole picture: what the budget gives it.
    expect(side(512 / 6000)).toBe(1254);
  });

  it("pixels outside the frame's outline are not traced", () => {
    const n = 40;
    const data = new Uint8ClampedArray(n * n * 4).fill(255);
    const corner = (x: number, y: number) => ({
      anchor: [x, y] as [number, number],
      left: [x, y] as [number, number],
      right: [x, y] as [number, number],
    });
    const outline = (points: [number, number][]) =>
      ({
        anchors: points.map(([x, y]) => corner(x, y)),
        subpathStarts: [0],
      }) as never;
    const base = {
      data,
      width: n,
      height: n,
      bounds: [0, 0, 40, 40] as [number, number, number, number],
    };
    const diamond = clipToOutline({
      ...base,
      outline: outline([
        [20, 0],
        [40, 20],
        [20, 40],
        [0, 20],
      ]),
      pixelToFrame: [1, 0, 0, 1, 0, 0],
    });
    const alpha = (d: Uint8ClampedArray, x: number, y: number) =>
      d[(y * n + x) * 4 + 3];
    expect(alpha(diamond, 20, 20)).toBe(255);
    expect(alpha(diamond, 1, 1)).toBe(0);
    expect(alpha(diamond, 38, 38)).toBe(0);
    const inside = diamond.filter((v, i) => i % 4 === 3 && v > 0).length;
    expect(Math.abs(inside - 800)).toBeLessThan(45);
    const box = outline([
      [0, 0],
      [40, 0],
      [40, 40],
      [0, 40],
    ]);
    // An upright picture in a plain frame is already cut to it.
    expect(
      clipToOutline({
        ...base,
        outline: box,
        pixelToFrame: [1, 0, 0, 1, 0, 0],
      }),
    ).toBe(data);
    // A picture turned by 45° shows its corners' pixels nowhere.
    const c = Math.SQRT1_2;
    const turned = clipToOutline({
      ...base,
      outline: box,
      pixelToFrame: [c, c, -c, c, 20, -8.284],
    });
    expect(alpha(turned, 20, 20)).toBe(255);
    expect(alpha(turned, 0, 0)).toBe(0);
  });
});
