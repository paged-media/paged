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

// The smart dial's micro row (packages/ui inputs/SmartDialMicro.tsx): the
// wheel and the arrow keys act on a focused dial only, a burst of steps
// commits once, and the typed value is the keyboard alternative (Direct
// Layout 11.18).

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, mock, test } from "bun:test";

import { SmartDialMicro } from "@paged-media/ui";

afterEach(cleanup);

const SETTLE = 450;
const wait = (ms: number) =>
  act(() => new Promise<void>((r) => setTimeout(r, ms)));

function wheel(el: Element, deltaY: number): WheelEvent {
  const e = new WheelEvent("wheel", {
    deltaY,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    el.dispatchEvent(e);
  });
  return e;
}

function mount(value: number, precision = 2) {
  const onChange = mock((_: number) => {});
  const onCommit = mock((_: number) => {});
  const view = render(
    <SmartDialMicro
      label="Angle"
      value={value}
      min={-180}
      max={180}
      unit="°"
      precision={precision}
      signed
      onChange={onChange}
      onCommit={onCommit}
    />,
  );
  const dial = view.getByRole("slider", { name: "Angle" });
  return { view, dial, onChange, onCommit };
}

describe("the rotation dial acts on a focused dial only", () => {
  test("scrolling past an unfocused dial leaves its value and scrolls the panel", async () => {
    const { dial, onChange, onCommit } = mount(-7.25);
    expect(document.activeElement).not.toBe(dial);
    const e = wheel(dial, -100);
    expect(e.defaultPrevented).toBe(false);
    await wait(SETTLE);
    expect(onChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(dial.getAttribute("aria-valuenow")).toBe("-7.25");
  });

  test("a wheel burst on the focused dial previews each tick and commits once", async () => {
    const { dial, onChange, onCommit } = mount(10);
    act(() => dial.focus());
    for (let i = 0; i < 3; i++)
      expect(wheel(dial, -100).defaultPrevented).toBe(true);
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([11, 12, 13]);
    expect(onCommit).not.toHaveBeenCalled();
    expect(dial.getAttribute("aria-valuetext")).toBe("+13.00°");
    await wait(SETTLE);
    expect(onCommit.mock.calls).toEqual([[13]]);
  });

  test("leaving the dial commits the burst at once", () => {
    const { dial, onCommit } = mount(10);
    act(() => dial.focus());
    wheel(dial, 100);
    wheel(dial, 100);
    act(() => dial.blur());
    expect(onCommit.mock.calls).toEqual([[8]]);
  });

  test("arrow keys step the focused dial; Shift is fine; one commit per burst", async () => {
    const { dial, onCommit } = mount(0);
    act(() => dial.focus());
    fireEvent.keyDown(dial, { key: "ArrowUp" });
    fireEvent.keyDown(dial, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(dial, { key: "ArrowRight" });
    expect(onCommit).not.toHaveBeenCalled();
    await wait(SETTLE);
    expect(onCommit.mock.calls.length).toBe(1);
    expect(onCommit.mock.calls[0]![0]).toBeCloseTo(2.1, 9);
    fireEvent.keyDown(dial, { key: "End" });
    await wait(SETTLE);
    expect(onCommit.mock.calls[1]).toEqual([180]);
  });
});

describe("the typed value is the keyboard alternative", () => {
  test("typing −7.25° commits −7.25, and a later scroll past keeps it", async () => {
    const { view, dial, onCommit } = mount(0);
    const value = view.getByRole("button");
    act(() => value.click());
    const input = view.getByRole("spinbutton", { name: "Angle" });
    fireEvent.change(input, { target: { value: "−7.25°" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit.mock.calls).toEqual([[-7.25]]);
    view.rerender(
      <SmartDialMicro
        label="Angle"
        value={-7.25}
        min={-180}
        max={180}
        unit="°"
        precision={2}
        signed
        onChange={() => {}}
        onCommit={onCommit}
      />,
    );
    expect(wheel(dial, -100).defaultPrevented).toBe(false);
    await wait(SETTLE);
    expect(onCommit.mock.calls.length).toBe(1);
    expect(dial.getAttribute("aria-valuetext")).toBe("-7.25°");
  });
});
