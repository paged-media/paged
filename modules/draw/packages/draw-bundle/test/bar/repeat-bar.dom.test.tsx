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

// DIRECT LAYOUT 09.44 — the Repeat tool's bar edits the selected repeat:
// its Mode and numbers show only for an existing repeat; a change is one
// undo step; an undo brings the old parameters back with the artwork
// (the source's link carries them) and neither expands nor duplicates
// the instances.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  applyMakeRepeat,
  drawBundle,
  recipeFor,
  recipesOfKind,
  applyReleaseRepeat,
} from "../../src";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { openHost } from "../headless/host";
import { settle, teardownPanels } from "../panels/harness";
import { mountBar } from "./bar-harness";

const CTX = "paged.layout.tool:media.paged.draw.tool.repeat";
const INNER = { kind: "polygon", id: "uinner" } as ElementId;
const MM24 = (24 * 72) / 25.4;
const ADDRESS = "plugin:media.paged.draw/repeat/rep-1";

describe("DL-09.44 — Repeat editing on the bar", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    await h.load(F6_RING_PAIR.bytes());
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  beforeEach(async () => {
    await h.host.selection.set([]);
    for (const { id } of await recipesOfKind(h.host, "repeat")) {
      await applyReleaseRepeat(h.host, { repeatId: id });
    }
  });
  afterEach(() => teardownPanels(h));

  const leaves = async () => {
    const out: string[] = [];
    const walk = (nodes: { id?: { id?: unknown }; children?: unknown[] }[]) => {
      for (const n of nodes) {
        const kids = (n.children ?? []) as never[];
        if (kids.length > 0) walk(kids);
        else if (n.id && typeof n.id.id === "string") out.push(n.id.id);
      }
    };
    walk((await h.host.document.tree()) as never);
    return out;
  };

  it("DL-09.44 — the controls are an existing repeat's: nothing selected, nothing to edit", async () => {
    const bar = await mountBar(h, CTX);
    await settle();
    expect(bar.text()).toContain("Select a repeat");
    expect(
      (
        bar.get(
          '[data-draw-bar-field="repeat.radiusPt"] input',
        ) as HTMLInputElement
      ).disabled,
    ).toBe(true);
    expect(
      bar
        .get('[data-bar-action="repeat.source"]')
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("DL-09.44 — change the radius to 24 mm and undo: the original radius returns, the eight stay eight", async () => {
    const before = (await leaves()).length;
    await h.host.selection.set([INNER]);
    const made = await applyMakeRepeat(h.host, "radial", {
      count: 8,
      radiusPt: 90,
      startDeg: -90,
      fitToArtboard: false,
    });
    expect(made).toHaveLength(7);
    const bar = await mountBar(h, CTX);
    await settle();
    expect(
      bar.get('[data-bar-segment="radial"]').getAttribute("aria-pressed"),
    ).toBe("true");
    expect(bar.value('[data-draw-bar-field="repeat.count"]')).toBe("8");
    expect(bar.value('[data-draw-bar-field="repeat.radiusPt"]')).toBe("90");

    const radius = async () =>
      (
        (await h.objects.get(ADDRESS, "radiusPt")) as {
          value: number;
        }
      ).value;
    const ring = async () =>
      JSON.stringify(
        await h.host.document.elementGeometry(
          (await recipeFor(h.host, "repeat", "rep-1"))!.made,
        ),
      );
    const ringBefore = await ring();

    bar.change('[data-draw-bar-field="repeat.radiusPt"]', String(MM24));
    await settle();
    expect(await radius()).toBeCloseTo(MM24, 6);
    let links = (await recipeFor(h.host, "repeat", "rep-1"))!;
    expect(links.made).toHaveLength(7);
    expect(await ring()).not.toBe(ringBefore);
    expect(await leaves()).toHaveLength(before + 7);
    // The bar follows the rebuilt repeat.
    expect(bar.value('[data-draw-bar-field="repeat.radiusPt"]')).toBe(
      String(MM24),
    );

    // One undo: the old radius, the old ring, the same eight.
    await h.host.document.undo();
    await settle();
    expect(await radius()).toBe(90);
    links = (await recipeFor(h.host, "repeat", "rep-1"))!;
    expect(links.made.map((i) => i.id).sort()).toEqual(
      made.map((i) => i.id).sort(),
    );
    expect(await ring()).toBe(ringBefore);
    expect(await leaves()).toHaveLength(before + 7);
    await h.host.selection.set([INNER]);
    await settle();
    expect(bar.value('[data-draw-bar-field="repeat.radiusPt"]')).toBe("90");
    expect(bar.value('[data-draw-bar-field="repeat.count"]')).toBe("8");
    await h.host.document.undo();
  });

  it("DL-09.44 — Source selects the one definition, not its copies", async () => {
    await h.host.selection.set([INNER]);
    await applyMakeRepeat(h.host, "radial", {
      count: 4,
      radiusPt: 90,
      fitToArtboard: false,
    });
    const bar = await mountBar(h, CTX);
    await settle();
    await bar.click('[data-bar-action="repeat.source"]');
    expect(h.host.selection.get().map((i) => i.id)).toEqual(["uinner"]);
    await h.host.document.undo();
  });
});
