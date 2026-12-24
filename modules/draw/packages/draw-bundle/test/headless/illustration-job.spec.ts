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

// One illustration job across the operations: an item with several paints is
// repeated, one copy is cut, the file is saved and reopened, and the repeat
// is updated with the settings it has. Nothing may drift, lose a paint or
// point at an item that is gone.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { ElementId, SceneTreeNode } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  appearanceMutation,
  applyKnife,
  applyMakeRepeat,
  applyUpdateRepeat,
  drawBundle,
  readNativeAppearance,
  readRepeatLibrary,
  type NativePaintLayer,
} from "../../src";
import { checkRecipes } from "../../src/recipe-health";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { openHost } from "./host";

const poly = (id: string): ElementId => ({ kind: "polygon", id }) as ElementId;
const INNER = poly(F6_RING_PAIR.innerId);
const LAYERS: NativePaintLayer[] = [
  { kind: "fill", color: "Color/Red", opacityPct: 90 },
  { kind: "stroke", color: "Color/Black", weight: 3 },
  { kind: "fill", color: "Color/Black", opacityPct: 40 },
];

describe("an illustration job", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    await h.load(F6_RING_PAIR.bytes());
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());

  /** Every path's box and paints, in stacking order, without its id. */
  const drawn = async () => {
    const out: unknown[] = [];
    const walk = async (nodes: readonly SceneTreeNode[]): Promise<void> => {
      for (const node of nodes) {
        if (node.id?.kind === "polygon") {
          const [box] = await h.host.document.elementGeometry([node.id]);
          const at = (n: number) => Math.round(n * 1000) / 1000;
          out.push({
            bounds: box!.bounds.map(at),
            transform: box!.itemTransform?.map(at) ?? null,
            layers: await readNativeAppearance(h.host, node.id),
          });
        }
        await walk(node.children ?? []);
      }
    };
    await walk(await h.host.document.tree());
    return out;
  };

  it("repeat, cut, save, reopen, update: nothing drifts", async () => {
    await h.host.document.mutate(appearanceMutation(INNER, LAYERS));
    await h.host.selection.set([INNER]);
    const made = await applyMakeRepeat(h.host, "grid", {
      columns: 2,
      rows: 1,
      fitToArtboard: false,
    });
    expect(made.length).toBeGreaterThan(0);
    const repeated = await drawn();

    // Cut across everything: the pieces keep the paints. Undo puts it back.
    await h.host.selection.set([made[0]!]);
    const [box] = await h.host.document.elementGeometry([made[0]!]);
    const [top, , bottom] = box!.bounds;
    const y = (top + bottom) / 2;
    const { pieces } = await applyKnife(h.host, F6_RING_PAIR.pageId, [
      [0, y],
      [900, y],
    ]);
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    for (const id of pieces)
      expect(await readNativeAppearance(h.host, id)).toHaveLength(3);
    await h.host.document.undo();
    expect(await drawn()).toEqual(repeated);

    const { bytes } = await h.exportDocument("paged");
    await h.load(bytes);
    expect(await drawn()).toEqual(repeated);

    // The settings it has already: the same picture.
    const repeatId = (await readRepeatLibrary(h.host)).repeats[0]!.id;
    const again = await applyUpdateRepeat(h.host, { repeatId });
    expect(again).toHaveLength(made.length);
    expect(await drawn()).toEqual(repeated);
    await checkRecipes(h.host);
    expect(h.host.diagnostics.get("recipes")).toEqual([]);
    await h.host.document.undo();
    expect(await drawn()).toEqual(repeated);
  });
});
