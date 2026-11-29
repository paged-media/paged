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

// Simplify's preview IS what Apply writes. The Path Options preview
// (`src/commands/simplify-preview.ts`) is the engine's dry run of the very
// mutation Apply sends (`simplifyMutationFor`, `src/commands/path-ops.ts`),
// so for every path and every setting — a tolerance and a corner angle,
// 0 included — the anchors previewed are the anchors Apply leaves, and
// the preview writes nothing. Against the real engine (headless).

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { contourRanges } from "@paged-media/vector-geometry";

import { drawBundle } from "../../src";
import {
  applySimplifyPath,
  simplifyMutationFor,
} from "../../src/commands/path-ops";
import { anchorsToPage, tableOfRead } from "../../src/commands/path-rewrite";
import { simplifyPayloadOf } from "../../src/commands/path-options";
import { simplifyPreviewOf } from "../../src/commands/simplify-preview";
import { F1_MULTI_SHAPE } from "../fixtures/corpus";
import { openHost } from "./host";

type Pt = [number, number];
const corner = (p: Pt) => ({ anchor: p, left: p, right: p });

/** The paths: an open zig-zag of 8 pt wobble, a dense open polyline, a
 *  closed square, and a closed circle of sixteen smooth anchors. */
function paths(): {
  anchors: { anchor: Pt; left: Pt; right: Pt }[];
  open: boolean;
}[] {
  const zig = Array.from({ length: 7 }, (_, i) =>
    corner([100 + 20 * i, i % 2 === 0 ? 100 : 108]),
  );
  const dense = Array.from({ length: 12 }, (_, i) =>
    corner([100 + 15 * i, 200 + (i % 3) * 1.5]),
  );
  const square = (
    [
      [300, 300],
      [400, 300],
      [400, 400],
      [300, 400],
    ] as Pt[]
  ).map(corner);
  const r = 50;
  const k = (4 / 3) * Math.tan(Math.PI / 32) * r;
  const circle = Array.from({ length: 16 }, (_, i) => {
    const t = (i * Math.PI) / 8;
    const [s, c] = [Math.sin(t), Math.cos(t)];
    const p: Pt = [500 + r * c, 500 + r * s];
    return {
      anchor: p,
      left: [p[0] + k * s, p[1] - k * c] as Pt,
      right: [p[0] - k * s, p[1] + k * c] as Pt,
    };
  });
  return [
    { anchors: zig, open: true },
    { anchors: dense, open: true },
    { anchors: square, open: false },
    { anchors: circle, open: false },
  ];
}

const SETTINGS = [
  { tolerance: 0.5, cornerAngle: 0 },
  { tolerance: 2, cornerAngle: 0 },
  { tolerance: 20, cornerAngle: 0 },
  { tolerance: 2, cornerAngle: 30 },
  { tolerance: 20, cornerAngle: 120 },
  { tolerance: 20, cornerAngle: 180 },
];

describe("Simplify — the preview is what Apply writes [plugin-draw.tool-wave-3]", () => {
  let h: HeadlessHost;
  const ids: ElementId[] = [];

  beforeAll(async () => {
    h = await openHost();
    await h.load(F1_MULTI_SHAPE.bytes());
    h.loadBundle(drawBundle);
    for (const p of paths()) {
      const out = await h.host.document.mutate({
        op: "insertPath",
        args: {
          pageId: F1_MULTI_SHAPE.pageId,
          anchors: p.anchors,
          open: p.open,
        },
      });
      if (!out.applied || !out.createdId) throw new Error("insert failed");
      ids.push(out.createdId);
    }
  });
  afterAll(() => h?.dispose());

  /** `id`'s contours as the document holds them, in page space. */
  async function written(id: ElementId) {
    const read = await h.host.document.pathAnchors(id);
    if (!read) throw new Error("no anchors");
    const { table, matrix } = tableOfRead(read);
    return contourRanges(table.anchors.length, table.subpathStarts).map(
      ([from, to], i) => ({
        anchors: anchorsToPage(table.anchors.slice(from, to), matrix),
        close: !(table.subpathOpen?.[i] ?? false),
      }),
    );
  }

  for (const setting of SETTINGS)
    it(`tolerance ${setting.tolerance}, corner angle ${setting.cornerAngle}: each path alone, then all at once`, async () => {
      for (const selection of [...ids.map((id) => [id]), ids]) {
        const before = await Promise.all(selection.map(written));
        const preview = await simplifyPreviewOf(h.host, selection, setting);
        // A read: nothing changed.
        expect(await Promise.all(selection.map(written))).toEqual(before);
        expect(preview.shapes.length).toBeGreaterThan(0);

        await h.host.selection.set(selection);
        await applySimplifyPath(h.host, simplifyPayloadOf(setting));
        const after = (await Promise.all(selection.map(written))).flat();
        expect(
          preview.shapes.map((s) => {
            // The preview draws paths only (the shape union's path arm).
            const path = s as { anchors: unknown; close?: boolean };
            return { anchors: path.anchors, close: path.close };
          }),
        ).toEqual(after);
        expect(preview.after).toBe(
          after.reduce((n, c) => n + c.anchors.length, 0),
        );
        expect(preview.before).toBe(
          before.flat().reduce((n, c) => n + c.anchors.length, 0),
        );
        await h.host.document.undo();
        expect(await Promise.all(selection.map(written))).toEqual(before);
      }
    });

  it("previews and applies ONE mutation: the engine's simplifyPath, its corner angle sent only when set", () => {
    const [a, b] = ids as [ElementId, ElementId];
    expect(simplifyMutationFor([a], 2, 0)).toEqual({
      op: "simplifyPath",
      args: { elementId: a, tolerance: 2 },
    });
    expect(simplifyMutationFor([a, b], 2, 120)).toEqual({
      op: "batch",
      args: {
        ops: [
          {
            op: "simplifyPath",
            args: { elementId: a, tolerance: 2, cornerAngle: 120 },
          },
          {
            op: "simplifyPath",
            args: { elementId: b, tolerance: 2, cornerAngle: 120 },
          },
        ],
      },
    });
    // Clamped to 0–180; no path-bearing target, no mutation.
    expect(simplifyMutationFor([a], 2, 500)).toMatchObject({
      args: { cornerAngle: 180 },
    });
    expect(simplifyMutationFor([], 2, 0)).toBeNull();
  });

  it("where Apply would be refused, nothing is previewed", async () => {
    // A tolerance of 0 is refused by the engine: Apply writes nothing.
    const [a] = ids as [ElementId];
    const preview = await simplifyPreviewOf(h.host, [a], {
      tolerance: 0,
      cornerAngle: 0,
    });
    expect(preview).toEqual({ shapes: [], before: 0, after: 0 });
  });

  it("a host with no dry run previews nothing rather than something else", async () => {
    const bare = { ...h.host, editor: {} } as unknown as typeof h.host;
    const preview = await simplifyPreviewOf(bare, ids, {
      tolerance: 20,
      cornerAngle: 0,
    });
    expect(preview).toEqual({ shapes: [], before: 0, after: 0 });
  });
});
