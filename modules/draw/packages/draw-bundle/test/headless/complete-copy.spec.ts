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

// COPIES AND PIECES KEEP THE WHOLE LOOK (draw ADR 376): a repeat's and a
// pattern's copies, the pieces of the Knife, all carry every fill and stroke
// of what they came from, and one undo takes them back. What cannot be
// copied is named, and nothing is written.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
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
  appearanceMutation,
  applyKnife,
  applyMakePattern,
  applyMakeRepeat,
  applySavePatternSwatch,
  drawBundle,
  readNativeAppearance,
  type NativePaintLayer,
} from "../../src";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { oneDocument } from "../one-document";
import { openHost } from "./host";

const poly = (id: string): ElementId => ({ kind: "polygon", id }) as ElementId;
const INNER = poly(F6_RING_PAIR.innerId);

const LAYERS: NativePaintLayer[] = [
  { kind: "fill", color: "Color/Red", opacityPct: 90 },
  { kind: "stroke", color: "Color/Black", weight: 3 },
  { kind: "fill", color: "Color/Black", opacityPct: 40 },
];

describe("a copy or a piece keeps the whole look", () => {
  let h: HeadlessHost;
  let steps = 0;

  beforeAll(async () => {
    h = await openHost();
    await h.load(F6_RING_PAIR.bytes());
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());

  beforeEach(async () => {
    for (; steps > 0; steps--) await h.host.document.undo();
    const dressed = await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          appearanceMutation(INNER, LAYERS),
          {
            op: "setElementProperty",
            args: {
              elementId: INNER,
              path: "frameOpacity",
              value: { type: "length", value: 70 },
            },
          },
        ],
      },
    });
    expect(dressed).toMatchObject({ applied: true });
    steps = 1;
    await h.host.selection.set([INNER]);
  });

  /** What an item looks like, without its links. */
  const lookOf = async (id: ElementId) => {
    const props = await h.host.document.elementProperties(id);
    const of = (path: string) =>
      props?.entries.find((e) => e.path === path)?.value ?? null;
    return {
      layers: await readNativeAppearance(h.host, id),
      fill: of("frameFillColor"),
      stroke: of("frameStrokeColor"),
      weight: of("frameStrokeWeight"),
      opacity: of("frameOpacity"),
    };
  };

  it("grid and mirrored repeats", async () => {
    const want = await lookOf(INNER);
    expect((want.layers ?? []).length).toBeGreaterThanOrEqual(3);
    for (const kind of ["grid", "mirror"] as const) {
      await h.host.selection.set([INNER]);
      const made = await applyMakeRepeat(h.host, kind, {
        columns: 2,
        rows: 1,
        fitToArtboard: false,
      });
      expect(made.length).toBeGreaterThan(0);
      for (const id of made) expect(await lookOf(id)).toEqual(want);
      await h.host.document.undo();
      expect(await lookOf(INNER)).toEqual(want);
    }
  });

  it("a pattern's tiles, dimmed from the source's own opacity", async () => {
    const want = await lookOf(INNER);
    const made = await applyMakePattern(h.host, {
      columns: 2,
      rows: 1,
      dim: 50,
      fitToArtboard: false,
    });
    expect(made).toHaveLength(1);
    expect(await lookOf(made[0]!)).toEqual({
      ...want,
      opacity: { type: "length", value: 35 },
    });
    await h.host.document.undo();
  });

  it("the Knife's pieces", async () => {
    const want = await lookOf(INNER);
    const [box] = await h.host.document.elementGeometry([INNER]);
    const [top, left, bottom, right] = box!.bounds;
    const y = (top + bottom) / 2;
    const cut = await applyKnife(h.host, F6_RING_PAIR.pageId, [
      [left - 10, y],
      [right + 10, y],
    ]);
    expect(cut.pieces).toHaveLength(2);
    for (const id of cut.pieces) expect(await lookOf(id)).toEqual(want);
    await h.host.document.undo();
  });

  it("names what cannot be copied and writes nothing", async () => {
    const said: string[] = [];
    const host: BundleHost = oneDocument(
      new Proxy(h.host, {
        get(target, prop, receiver) {
          if (prop === "supports")
            return (f: string) => f === "notify@1" || target.supports(f);
          if (prop === "notify")
            return (n: { reason?: string }) => void said.push(n.reason ?? "");
          return Reflect.get(target, prop, receiver) as unknown;
        },
      }),
    );
    const before = JSON.stringify(await h.host.document.tree());
    const text = { kind: "textFrame", id: "utext" } as ElementId;
    const selection = { ...h.host.selection, get: () => [INNER, text] };
    const mixed = oneDocument(
      new Proxy(host, {
        get: (target, prop, receiver) =>
          prop === "selection"
            ? selection
            : (Reflect.get(target, prop, receiver) as unknown),
      }),
    );
    expect(await applyMakeRepeat(mixed, "grid", {})).toEqual([]);
    expect(await applyMakePattern(mixed, {})).toEqual([]);
    expect(said).toHaveLength(2);
    for (const s of said) expect(s).toContain("utext (text;");
    // Several fills are no tile of a pattern swatch.
    await applyMakePattern(host, { columns: 2, rows: 1 });
    said.length = 0;
    await applySavePatternSwatch(host, {});
    expect(said.join()).toContain("several fills or strokes");
    await h.host.document.undo();
    expect(JSON.stringify(await h.host.document.tree())).toBe(before);
  });
});
