/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Gesture tier — the Width tool's variable-width drag (coverage
// campaign P3, frames-paths.stroke-variable-width):
//
//   WD-01  pencil-draw an open path, select it, then a Width-tool drag
//          starting ON an anchor (the tool arms within 8px of one) bakes
//          a per-anchor width profile through the engine's
//          outlineStrokeVariable — which REPLACES the centreline with
//          its swept outline, so the wire's anchor count jumps; ONE undo
//          restores the original path exactly.
//
// This replaces the DOM-event-field assertion that was the row's only
// prior "coverage" (pointer-pressure.spec.ts) with a real drive of the
// tool the claim names.

import { expect, test, type Page } from "@playwright/test";

import { apply, IDENTITY, type Affine } from "@paged-media/helpers";

import { rail } from "../drivers";
import { openCanvas } from "../fidelity/canvas-driver";
import {
  activateTool,
  awaitGeometryMirror,
  dragMouse,
  loadViaReactPath,
  screenPoint,
  treeIds,
} from "./harness/viewport";
import { undo } from "./harness/gesture";
import { selectElements } from "./harness/ui";

async function anchorCount(
  page: Page,
  ref: { kind: string; id: string },
): Promise<number> {
  return page.evaluate(async (id) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            pathAnchors: (
              id: unknown,
            ) => Promise<{ anchors: unknown[] } | null>;
          };
        };
      }
    ).__canvas;
    const res = await c.client.pathAnchors(id);
    return res?.anchors.length ?? -1;
  }, ref);
}

async function stackKinds(
  page: Page,
  ref: { kind: string; id: string },
): Promise<string[]> {
  return page.evaluate(async (id) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            elementProperties: (id: unknown) => Promise<{
              entries: {
                path: string;
                value?: {
                  type?: string;
                  value?: { entries?: { kind: string }[] };
                };
              }[];
            } | null>;
          };
        };
      }
    ).__canvas;
    const res = await c.client.elementProperties(id);
    const e = res?.entries.find((x) => x.path === "frameEffectStack");
    return (e?.value?.value?.entries ?? []).map((x) => x.kind);
  }, ref);
}

test("WD-01 — a Width-tool drag on the selected path's stroke gives it a live width point; ONE undo restores it @feat:frames-paths.stroke-variable-width @level:gesture", async ({
  page,
}) => {
  await openCanvas(page);
  await loadViaReactPath(page, "geometry");

  // 1. Draw an open three-point path with the pencil (freehand bake).
  // treeIds returns {kind, id} RECORDS — compare on the id STRING (an
  // object compare is by reference, and nesting the record into `id`
  // makes the selection wire reject it as a malformed ElementId).
  const kinds = ["polygon", "graphicLine"] as const;
  const before: Record<string, string[]> = {};
  for (const k of kinds) before[k] = (await treeIds(page, k)).map((r) => r.id);

  await activateTool(page, "pencil");
  const p0 = await screenPoint(page, 120, 260);
  const p2 = await screenPoint(page, 320, 300);
  await dragMouse(page, p0, p2, { steps: 14 });

  let drawn: { kind: string; id: string } | null = null;
  await expect
    .poll(async () => {
      for (const k of kinds) {
        const now = await treeIds(page, k);
        const fresh = now.find((r) => !before[k].includes(r.id));
        if (fresh) {
          drawn = { kind: k, id: fresh.id };
          return true;
        }
      }
      return false;
    })
    .toBe(true);

  // 2. Select it and bake a width profile with a drag near the path's
  //    midpoint anchor (outward = the profile magnitude).
  await selectElements(page, [drawn!]);
  await awaitGeometryMirror(page, 1);
  const anchorsBefore = await anchorCount(page, drawn!);

  // The width tool arms only within 8px of a REAL anchor, so read the
  // path's anchors off the wire and start the drag on a middle one
  // (page space = itemTransform applied to the local anchor).
  const drawnAnchor = await page.evaluate(async (ref) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            pathAnchors: (id: unknown) => Promise<{
              anchors: Array<{ anchor: [number, number] }>;
              itemTransform?:
                [number, number, number, number, number, number] | null;
            } | null>;
          };
        };
      }
    ).__canvas;
    const res = await c.client.pathAnchors(ref);
    if (!res || res.anchors.length === 0) return null;
    const a = res.anchors[Math.floor(res.anchors.length / 2)].anchor;
    return { anchor: a, transform: res.itemTransform ?? null };
  }, drawn!);
  expect(
    drawnAnchor,
    "the drawn path exposes anchors on the wire",
  ).not.toBeNull();
  const { anchor, transform } = drawnAnchor!;
  const [x, y] = apply((transform as Affine | null) ?? IDENTITY, ...anchor);

  // Width is one of the vector brushes (its slot's flyout), or in All
  // tools when a short rail leaves the slot out (editor ADR 1255).
  await rail.select(page, "Width");
  const at = await screenPoint(page, x, y);
  const out = await screenPoint(page, x, y - 40);
  await dragMouse(page, at, out);

  // WP6.4 — the Width tool's default result is LIVE width points (engine
  // ADR 1053): a polygon keeps its anchors and gains a `widthProfile`
  // entry on its stack. A graphic line carries no stack and takes the v0
  // lane, where outlineStrokeVariable replaces the centreline with its
  // swept outline and the anchor count jumps.
  const live = drawn!.kind === "polygon";
  if (live) {
    await expect
      .poll(async () => stackKinds(page, drawn!), { timeout: 5_000 })
      .toContain("widthProfile");
    expect(await anchorCount(page, drawn!)).toBe(anchorsBefore);
  } else {
    await expect
      .poll(async () => anchorCount(page, drawn!), { timeout: 5_000 })
      .toBeGreaterThan(anchorsBefore);
  }

  // 3. One undo restores the original path.
  await undo(page);
  await expect.poll(async () => anchorCount(page, drawn!)).toBe(anchorsBefore);
  if (live)
    await expect
      .poll(async () => stackKinds(page, drawn!))
      .not.toContain("widthProfile");
});
