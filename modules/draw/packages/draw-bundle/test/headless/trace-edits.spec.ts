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
  drawBundle,
  imageTraces,
  liveRetraceOf,
} from "../../src";
import { linkIndex } from "../../src/link-index";
import { imageItem, packageWithSpread, pngBytes } from "../fixtures/build-idml";
import { oneDocument } from "../one-document";
import { openHost } from "./host";
import { standInWorkers } from "./stand-in-workers";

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

/** The trace of the picture. */
const traceOf = async (h: HeadlessHost) =>
  (await imageTraces(h.host, [IMG]))[0]!;

/** What the document keeps of the trace on each of its paths. */
type Marker = { color?: string; shape?: string } & Record<string, unknown>;
const markersOf = async (h: HeadlessHost) =>
  (await linkIndex(h.host).snapshot()).linked.flatMap(({ id, envelope }) => {
    const marker = envelope?.data?.tracedRegion as Marker | undefined;
    return marker ? [{ id, marker }] : [];
  });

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
  const current = async () => (await traceOf(h)).regions;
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
            return (f: string) =>
              f === "notify@1" ||
              (f === "workers@1" && "workers" in own) ||
              target.supports(f);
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
    const made = await traceOf(h);
    expect(made).toMatchObject({ made: 3, edited: 0, removed: 0, unknown: 0 });
    expect(made.regions).toHaveLength(3);
    expect(made.groupEdited).toBeFalsy();
    expect(made.size).toEqual([48, 48]);
  });

  it("a fresh centreline trace is untouched", async () => {
    await applyRetraceImage(h.host, { sourceId: IMG, preset: "lineArt" });
    expect(await traceOf(h)).toMatchObject({
      settings: { mode: "centerline" },
      edited: 0,
      unknown: 0,
    });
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
        const read = await h.host.document.elementProperties(id);
        const fill = read!.entries.find((e) => e.path === "frameFillColor");
        const swatchId = fill!.value!.value as string;
        const spec = {
          selfId: swatchId,
          space: "RGB",
          value: [255, 0, 255],
        };
        return {
          op: "editSwatch",
          args: { swatchId, spec },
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
      const { edited, removed } = await traceOf(h);
      expect(edited + removed).toBe(1);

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
    const { group } = await traceOf(h);
    await apply(set(group!, "frameOpacity", { type: "length", value: 50 }));
    expect((await traceOf(h)).groupEdited).toBe(true);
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
    expect((await traceOf(h)).edited).toBe(1);

    expect(await applyKeepEditedTrace(h.host, IMG)).toBe(true);
    expect(await traceOf(h)).toMatchObject({ live: false, made: 3 });
    await h.host.document.undo();
    expect((await traceOf(h)).live).toBe(true);
  });

  it("a new picture under an untouched LIVE trace is still traced again", async () => {
    const live = liveRetraceOf(h.host)!;
    expect((await relink()).applied).toBe(true);
    await live.idle();
    await live.idle();
    expect(names(await current())).not.toEqual(names(regions));
  });

  it("a trace of an older version cannot be judged, so it is not replaced unasked", async () => {
    for (const { id, marker } of await markersOf(h)) {
      const { color: _color, ...older } = marker;
      await h.host.document.setMetadata(id, {
        v: 1,
        data: { tracedRegion: older },
      });
    }
    const envelope = (await h.host.document.getMetadata(IMG))!;
    const { count: _count, ...record } = envelope.data.imageTrace as Record<
      string,
      unknown
    >;
    await h.host.document.setMetadata(IMG, {
      ...envelope,
      data: { ...envelope.data, imageTrace: record },
    });
    expect((await traceOf(h)).unknown).toBe(3);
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
    const { workers } = standInWorkers();
    return standIn({ assets, workers });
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
    expect(told.map((n) => n.outcome)).toEqual(["blocked"]);
    const deleted = during(() =>
      apply({
        op: "deleteFrame",
        args: { frameId: "upic" },
      } as unknown as Mutation),
    );
    expect(await applyRetraceImage(deleted, { sourceId: IMG })).toEqual([]);
    expect(told.map((n) => n.outcome)).toEqual(["blocked", "blocked"]);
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
    const shapes = (await markersOf(h)).map(
      ({ marker }) => `${marker.color} ${marker.shape}`,
    );
    return { made: await traceOf(h), shapes: shapes.sort() };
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
    expect(cropped.made.size).toEqual([CROP, CROP]);
    expect(cropped.made.scale).toBe(1);
    expect(cropped.shapes.length).toBeGreaterThan(20);
    expect(cropped.shapes).toEqual(alone.shapes);
  }, 60_000);
});
