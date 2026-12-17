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

// X / Y / W / H in a narrowing dock (Direct Layout 11.01; the panel
// kit's FieldGrid in the Properties panel's geometry row): with a negative
// X in millimetres the pair stacks once a cell is narrower than its
// value, the fields keep the whole value (minus sign, decimals, unit),
// and Tab still goes X, Y, width, height.
//
// happy-dom lays nothing out: a stand-in ResizeObserver reports the
// grid's width for a 328 px and a 240 px dock (the dock less the panel's
// padding, the reference-point grid and its gap). A value stays visible
// when its cell is at least as wide as the grid's own measure of it
// (`cellWidthFor`: the characters at the field's monospace size, and the
// cell's chrome), which is what the test asserts; the pixels themselves
// are the browser's.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { cellWidthFor } from "@paged-media/panel-kit";
import { documentUnitStore } from "@paged-media/shell";

import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

type Callback = (entries: Array<{ contentRect: { width: number } }>) => void;
const observed = new Map<Element, Callback>();
const Real = globalThis.ResizeObserver;
class StandIn {
  constructor(private readonly callback: Callback) {}
  observe(el: Element) {
    observed.set(el, this.callback);
  }
  unobserve(el: Element) {
    observed.delete(el);
  }
  disconnect() {
    for (const [el, cb] of observed)
      if (cb === this.callback) observed.delete(el);
  }
}

beforeEach(() => {
  globalThis.ResizeObserver = StandIn as unknown as typeof ResizeObserver;
});
afterEach(async () => {
  await unmountAll();
  observed.clear();
  globalThis.ResizeObserver = Real;
});

/** The geometry grid's width in a dock `dock` px wide: less the panel's
 *  padding (2 × 12) and the reference-point grid with its gap (48). */
const gridIn = (dock: number) => dock - 24 - 48;
/** A cell's width in a grid `width` wide with `columns` columns. */
const cellIn = (width: number, columns: number) =>
  (width - 8 * (columns - 1)) / columns;

describe("Inspector layout", () => {
  test("DL-11.01 — Narrow the dock from 328 to 240 px with a negative X coordinate. The minus sign, decimal places and unit stay visible. Tab still moves from X to Y to width to height", async () => {
    covers("panel:paged.properties");
    const h = await mountPanel(PropertiesPanel, {
      id: "paged.properties",
      scene: richScene,
    });
    await h.act(() => documentUnitStore(h.scope).set("mm"));
    await h.select([h.scene.rect]);
    const field = (name: string) =>
      h.root.querySelector<HTMLInputElement>(
        `[data-page-bounds] input[aria-label="${name}"]`,
      )!;
    // A negative X: 35 pt left of the page.
    await h.typeInto(field("x"), "-12.35");
    expect(field("x").value).toBe("\u221212.35 mm");
    const grid = field("x").closest<HTMLElement>("[data-field-grid]")!;
    const resize = (width: number) =>
      h.act(() => observed.get(grid)?.([{ contentRect: { width } }]));

    const names = ["x", "y", "width", "height"];
    /** Every value fits its cell whole (the grid's own measure). */
    const fits = (cell: number) =>
      names.every((n) => cell >= cellWidthFor(field(n).value.length));

    // 328 px: side by side, every value whole.
    await resize(gridIn(328));
    expect(grid.hasAttribute("data-stacked")).toBe(false);
    expect(grid.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    expect(fits(cellIn(gridIn(328), 2))).toBe(true);

    // 240 px: a cell would be narrower than "X −12.35 mm"; stacked.
    await resize(gridIn(240));
    expect(grid.hasAttribute("data-stacked")).toBe(true);
    expect(grid.style.gridTemplateColumns).toBe("repeat(1, minmax(0, 1fr))");
    // Side by side, X would clip; stacked, every value has room.
    expect(fits(cellIn(gridIn(240), 2))).toBe(false);
    expect(fits(cellIn(gridIn(240), 1))).toBe(true);
    // The values are whole: the minus sign, the decimals, the unit.
    expect(field("x").value).toBe("\u221212.35 mm");
    expect(field("y").value).toBe("141.11 mm");
    expect(field("width").value).toBe("45.16 mm");
    expect(field("height").value).toBe("35.28 mm");

    // Tab goes X, Y, width, height.
    await h.act(() => field("x").focus());
    const order = ["x"];
    for (let i = 0; i < 3; i++) {
      await h.act(() => h.user.tab());
      order.push(
        (document.activeElement as HTMLElement).getAttribute("aria-label")!,
      );
    }
    expect(order).toEqual(["x", "y", "width", "height"]);
  });
});
