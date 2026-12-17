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

// Four-sided values (Direct Layout 11.19) in a real panel: the crop of a
// placed image in Frame Fitting. Each cell is named by its physical edge;
// a narrow dock folds the four-across row into two rows and a
// right-to-left interface keeps the cells in their physical places,
// without reordering the wire value.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { within } from "@testing-library/react";
import { documentUnitStore } from "@paged-media/shell";

import { FrameFittingPanel } from "../../src/panels/geometry/frame-fitting-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, imageScene, type ImageScene } from "./support/frames";

type H = PanelHarness<ImageScene>;

const MM = 72 / 25.4;

// The cells' container is measured: a ResizeObserver the test drives.
type Observed = { cb: ResizeObserverCallback; el: Element; ro: unknown };
let observed: Observed[] = [];
const RealResizeObserver = globalThis.ResizeObserver;
beforeEach(() => {
  observed = [];
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe(el: Element) {
      observed.push({ cb: this.cb, el, ro: this });
    }
    unobserve() {}
    disconnect() {
      observed = observed.filter((o) => o.ro !== this);
    }
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  globalThis.ResizeObserver = RealResizeObserver;
  unmountAll();
});

/** The dock is `width` px wide where the crop cells sit. */
async function narrowTo(h: H, grid: Element, width: number) {
  await h.act(() => {
    for (const o of observed)
      if (o.el === grid)
        o.cb(
          [{ contentRect: { width } } as ResizeObserverEntry],
          o.ro as ResizeObserver,
        );
  });
}

const crop = (h: H) => h.field("frameFittingCrops");
const grid = (h: H) => crop(h).querySelector("[data-bounds-input]")!;
const cell = (h: H, edge: string) =>
  within(crop(h)).getByRole("spinbutton", { name: edge }) as HTMLInputElement;
const model = async (h: H) =>
  (
    (await h.get(addr(h.scene.imageFrame), "frameFittingCrops")) as {
      value: number[];
    }
  ).value;

describe("four-sided values keep their physical edges", () => {
  test("DL-11.19 — 2, 3, 4 and 5 mm stay top, left, bottom and right in a narrow, right-to-left dock", async () => {
    const h: H = await mountPanel(FrameFittingPanel, {
      id: "paged.frame-fitting",
      scene: imageScene,
    });
    // The cells show points: the document unit is a stored preference
    // another test may have changed.
    await h.act(() => documentUnitStore(h.scope).set("pt"));
    await h.select([h.scene.imageFrame]);
    const edges = ["top", "left", "bottom", "right"];
    for (const [i, edge] of edges.entries())
      await h.typeInto(cell(h, edge), `${i + 2} mm`);
    const want = [2, 3, 4, 5].map((mm) => mm * MM);
    const typed = await model(h);
    typed.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 1));

    // Narrow the dock: the row folds into two rows, in wire order.
    expect(grid(h).getAttribute("data-bounds-arrangement")).toBe("row");
    const from = h.mark();
    await narrowTo(h, grid(h), 150);
    expect(grid(h).getAttribute("data-bounds-arrangement")).toBe("rows");
    // Switch the writing direction.
    await h.act(() => h.root.setAttribute("dir", "rtl"));
    expect(grid(h).getAttribute("dir")).toBe("ltr");
    expect(
      [...grid(h).querySelectorAll("input")].map((i) =>
        i.getAttribute("data-bounds-edge"),
      ),
    ).toEqual(edges);
    // Each value still belongs to its edge, on screen and in the model.
    for (const [i, edge] of edges.entries())
      expect(Number(cell(h, edge).value.replace(",", "."))).toBeCloseTo(
        typed[i]!,
        1,
      );
    expect(h.mutations(from)).toEqual([]);
    expect(await model(h)).toEqual(typed);

    // An edit in the folded, right-to-left arrangement lands on its edge.
    await h.typeInto(cell(h, "left"), "6 mm");
    const after = await model(h);
    expect(after[0]).toBe(typed[0]!);
    expect(after[1]).toBeCloseTo(6 * MM, 1);
    expect(after[2]).toBe(typed[2]!);
    expect(after[3]).toBe(typed[3]!);
  });
});
