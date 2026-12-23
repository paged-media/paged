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

// The Live paint panel's edges, gap size and questions (draw ADR 378),
// rendered against the engine.

import { act } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type { ElementId, Mutation } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  applyFillLivePaintFace,
  applyMakeLivePaintGroup,
  applyPaintLivePaintEdge,
  applySetLivePaintGapSize,
  drawBundle,
  livePaintArrangement,
  livePaintLinks,
  makeLivePaintPanel,
  readLivePaintLibrary,
} from "../../src";
import { setRecipeAutoUpdate } from "../../src/commands/recipe-auto-update";
import { getLivePaintStroke } from "../../src/handlers/live-paint";
import { openHost } from "../headless/host";
import {
  mountPanel,
  panelDocument,
  poly,
  seedRow,
  teardownPanels,
} from "./harness";

const BAND = poly("band0");
const BAR = poly("bar0");

type P = [number, number];
const table = (points: P[], open = false) => ({
  anchors: points.map((p) => ({ anchor: p, left: p, right: p })),
  subpathStarts: [0],
  subpathOpen: [open],
});
const redrawn = (elementId: ElementId, value: ReturnType<typeof table>) =>
  ({
    op: "setElementProperty",
    args: {
      elementId,
      path: "framePath",
      value: { type: "framePath", value },
    },
  }) as Mutation;
const box = (x: number, y: number, w: number, h: number): P[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

describe("Live paint panel — edges, gaps and questions", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));
  beforeEach(async () => {
    await h.load(
      panelDocument(
        seedRow("band", 1, { size: 40 }) +
          seedRow("bar", 1, { x: 60, y: 60, size: 40 }),
      ),
    );
    await setRecipeAutoUpdate(h.host, false);
    // A band, and a bar well below it.
    await h.host.document.mutate(redrawn(BAND, table(box(40, 40, 200, 40))));
    await h.host.document.mutate(redrawn(BAR, table(box(130, 100, 20, 120))));
    await h.host.selection.set([BAND, BAR]);
    await applyMakeLivePaintGroup(h.host);
  });

  const group = async () => (await readLivePaintLibrary(h.host)).groups[0]!;
  const look = async () =>
    (await livePaintArrangement(h.host, await group(), "spec"))!;
  const bandFace = async () =>
    `${(await group()).inputs.findIndex((i) => i.id === "band0")}#0`;

  it("lists a painted edge, selects its stroke and takes it off", async () => {
    const edge = (await look()).edges[0]!.id;
    await applyPaintLivePaintEdge(h.host, {
      edge,
      stroke: "Color/Black",
      weight: 2,
    });
    const panel = await mountPanel(h, makeLivePaintPanel);
    expect(panel.get("[data-draw-live-paint-edge]").textContent).toContain(
      "Edge 1",
    );
    expect(panel.get("[data-draw-live-paint-edge]").textContent).toContain(
      "2 pt",
    );
    await panel.click("[data-draw-live-paint-edge-select]");
    expect(h.host.selection.get()).toEqual([
      (await livePaintLinks(h.host)).edges[0]!.id,
    ]);
    await panel.click("[data-draw-live-paint-edge-delete]");
    expect((await livePaintLinks(h.host)).edges).toEqual([]);
    expect(panel.count("[data-draw-live-paint-edge]")).toBe(0);
  });

  it("the edge stroke it sets is what Shift paints with", async () => {
    const panel = await mountPanel(h, makeLivePaintPanel);
    panel.change("[data-draw-live-paint-stroke]", "");
    expect(getLivePaintStroke().stroke).toBeNull();
    panel.change("[data-draw-live-paint-stroke]", "Color/Black");
    expect(getLivePaintStroke().stroke).toBe("Color/Black");
  });

  it("says how many gaps the size bridges, and closes them in the path", async () => {
    const points: P[] = [...box(40, 40, 200, 40), [40, 42]];
    await h.host.document.mutate(redrawn(BAND, table(points, true)));
    await applySetLivePaintGapSize(h.host, { size: 3 });
    const panel = await mountPanel(h, makeLivePaintPanel);
    expect(
      panel.attr(
        "[data-draw-live-paint-bridged]",
        "data-draw-live-paint-bridged",
      ),
    ).toBe("1");
    await panel.click("[data-draw-live-paint-close-gaps]");
    expect((await h.host.document.pathAnchors(BAND))!.subpathOpen).toEqual([
      false,
    ]);
    expect(panel.count("[data-draw-live-paint-bridged]")).toBe(0);
  });

  it("asks about a divided region before the update, and does what is answered", async () => {
    await applyFillLivePaintFace(h.host, { face: await bandFace() });
    await h.host.document.mutate(redrawn(BAR, table(box(130, 20, 20, 120))));
    const panel = await mountPanel(h, makeLivePaintPanel);
    await panel.click("[data-draw-live-paint-regenerate]");
    expect(panel.count("[data-draw-live-paint-question]")).toBe(1);
    expect((await livePaintLinks(h.host)).fills).toHaveLength(1);
    await act(async () =>
      panel.change("[data-draw-live-paint-question]", "all"),
    );
    await panel.click("[data-draw-live-paint-questions-update]");
    expect((await livePaintLinks(h.host)).fills).toHaveLength(2);
    expect(panel.count("[data-draw-live-paint-questions]")).toBe(0);
  });
});
