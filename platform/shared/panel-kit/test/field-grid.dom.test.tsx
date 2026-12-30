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

// Fields side by side, stacked when a value would clip
// (src/field-grid.tsx). happy-dom lays nothing out: a stand-in
// ResizeObserver reports the widths a dock would give.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  cellWidthFor,
  Disclosure,
  FieldGrid,
  fieldColumns,
  FieldInput,
  NamedAs,
  SectionValue,
} from "../src";

type Callback = (entries: Array<{ contentRect: { width: number } }>) => void;
const observed = new Map<Element, Callback>();
const Real = globalThis.ResizeObserver;

class StandIn {
  constructor(private readonly callback: Callback) {}
  observe(el: Element) {
    observed.set(el, this.callback);
  }
  disconnect() {
    for (const [el, cb] of observed)
      if (cb === this.callback) observed.delete(el);
  }
}

/** The dock gives `el` `width` pixels. */
function resize(el: Element, width: number) {
  act(() => observed.get(el)?.([{ contentRect: { width } }]));
}

beforeEach(() => {
  globalThis.ResizeObserver = StandIn as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  observed.clear();
  globalThis.ResizeObserver = Real;
});

const columnsOf = (el: HTMLElement) => el.style.gridTemplateColumns;

describe("FieldGrid", () => {
  it("fieldColumns: the columns asked while each cell fits its value, else one", () => {
    expect(fieldColumns(2, null, 120, 8)).toBe(2);
    expect(fieldColumns(2, 248, 120, 8)).toBe(2);
    expect(fieldColumns(2, 247, 120, 8)).toBe(1);
    expect(fieldColumns(1, 10, 120, 8)).toBe(1);
    expect(cellWidthFor(10, 24)).toBe(104);
  });

  it("a pair stacks when the dock narrows past its longest value, in the same order", () => {
    const texts = ["X -12.35 mm", "Y 141.11 mm"];
    const view = render(
      <FieldGrid columns={2} texts={texts} chrome={24}>
        <FieldInput aria-label="x" />
        <FieldInput aria-label="y" />
      </FieldGrid>,
    );
    const grid =
      view.container.querySelector<HTMLElement>("[data-field-grid]")!;
    // Not measured yet: the columns asked.
    expect(columnsOf(grid)).toBe("repeat(2, minmax(0, 1fr))");
    const need = cellWidthFor(11, 24);
    resize(grid, need * 2 + 8);
    expect(grid.hasAttribute("data-stacked")).toBe(false);
    resize(grid, need * 2 + 7);
    expect(grid.hasAttribute("data-stacked")).toBe(true);
    expect(columnsOf(grid)).toBe("repeat(1, minmax(0, 1fr))");
    // The DOM order, and so Tab's, is the same.
    expect(
      [...grid.querySelectorAll("input")].map((i) =>
        i.getAttribute("aria-label"),
      ),
    ).toEqual(["x", "y"]);
    // A hidden grid (0 wide) keeps its last layout.
    resize(grid, 0);
    expect(grid.hasAttribute("data-stacked")).toBe(true);
  });

  it("sizes by the values its fields report, and passes them on to the section", () => {
    function Spacing(props: { after: string }) {
      return (
        <Disclosure summary="Spacing">
          <FieldGrid columns={2}>
            <NamedAs name="Before">
              <SectionValue text="0 pt" />
            </NamedAs>
            <NamedAs name="After">
              <SectionValue text={props.after} />
            </NamedAs>
          </FieldGrid>
        </Disclosure>
      );
    }
    const view = render(<Spacing after="12 pt" />);
    const grid =
      view.container.querySelector<HTMLElement>("[data-field-grid]")!;
    resize(grid, 2 * cellWidthFor(5) + 8);
    expect(grid.hasAttribute("data-stacked")).toBe(false);
    view.rerender(<Spacing after="1234.5 pt" />);
    expect(grid.hasAttribute("data-stacked")).toBe(true);
    expect(
      view.container.querySelector("[data-disclosure-values]")!.textContent,
    ).toBe("Before 0 pt · After 1234.5 pt");
  });
});
