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

// The ui primitives' pointer drags (the colour wheel's disc and value
// track, the smart dial) and the colour mixer's live compute: a drag
// previews each move and commits once on release, a move without a press
// does nothing, and the compute is pending from the value it is asked for
// until the engine answers that value (packages/ui; zero debt, CL-2).

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
} from "@testing-library/react";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";

import type { CanvasClient } from "@paged-media/client";
import {
  CanvasClientProvider,
  ColorWheel,
  SmartDialMicro,
  useColorCompute,
  type MixerValue,
} from "@paged-media/ui";

afterEach(cleanup);

const wait = (ms: number) =>
  act(() => new Promise<void>((r) => setTimeout(r, ms)));

/** A box the pointer maths reads (happy-dom lays nothing out). */
function boxed(el: HTMLElement, width: number, height: number): HTMLElement {
  el.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  el.setPointerCapture = () => {};
  return el;
}

describe("the smart dial's drag", () => {
  function dial() {
    const onChange = mock((_: number) => {});
    const onCommit = mock((_: number) => {});
    const view = render(
      <SmartDialMicro
        label="Angle"
        value={0}
        min={-180}
        max={180}
        unit="°"
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    const el = boxed(view.getByRole("slider", { name: "Angle" }), 26, 26);
    return { el, onChange, onCommit };
  }

  test("previews each move and commits the last value once on release", () => {
    const { el, onChange, onCommit } = dial();
    fireEvent.pointerDown(el, { clientY: 100, pointerId: 1 });
    // 12 px up is a tenth of the 120 px throw over the 360° range.
    fireEvent.pointerMove(el, { clientY: 88, pointerId: 1 });
    expect(onChange.mock.calls.at(-1)?.[0]).toBeCloseTo(36);
    expect(el.getAttribute("aria-valuenow")).toBe("36");
    // Shift is the fine drag: a quarter of the throw.
    fireEvent.pointerMove(el, { clientY: 88, shiftKey: true, pointerId: 1 });
    expect(onChange.mock.calls.at(-1)?.[0]).toBeCloseTo(9);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(el, { clientY: 88, pointerId: 1 });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]?.[0]).toBeCloseTo(9);
    // The drag is over: the dial shows its value again, a move is ignored.
    expect(el.getAttribute("aria-valuenow")).toBe("0");
    const changes = onChange.mock.calls.length;
    fireEvent.pointerMove(el, { clientY: 40, pointerId: 1 });
    expect(onChange.mock.calls.length).toBe(changes);
  });

  test("a move without a press, or a press released in place, sends nothing", () => {
    const { el, onChange, onCommit } = dial();
    fireEvent.pointerMove(el, { clientY: 10, pointerId: 1 });
    fireEvent.pointerDown(el, { clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(el, { clientY: 100, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe("the colour wheel's drags", () => {
  function wheel() {
    const onChange = mock((_: MixerValue) => {});
    const onCommit = mock((_: MixerValue) => {});
    const view = render(
      <ColorWheel
        value={{ space: "RGB", value: [255, 0, 0], tint: 100 }}
        size={220}
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    const disc = boxed(
      view.container.querySelector<HTMLElement>("[data-wheel-disc]")!,
      220,
      220,
    );
    const track = boxed(
      view.container.querySelector<HTMLElement>("[data-wheel-value-track]")!,
      14,
      200,
    );
    return { disc, track, onChange, onCommit };
  }
  const rgbOf = (m: ReturnType<typeof mock>, at = -1) =>
    (m.mock.calls.at(at)?.[0] as MixerValue).value.map(Math.round);

  test("the disc picks hue and saturation, previewing each move and committing on release", () => {
    const { disc, onChange, onCommit } = wheel();
    // The top of the disc is hue 0 at full saturation: red.
    fireEvent.pointerDown(disc, { clientX: 110, clientY: 0, pointerId: 1 });
    expect(rgbOf(onChange)).toEqual([255, 0, 0]);
    // The centre is no saturation: white at full value.
    fireEvent.pointerMove(disc, { clientX: 110, clientY: 110, pointerId: 1 });
    expect(rgbOf(onChange)).toEqual([255, 255, 255]);
    expect(onCommit).not.toHaveBeenCalled();
    // Half way down the left radius: hue 270, half saturation.
    fireEvent.pointerUp(disc, { clientX: 55, clientY: 110, pointerId: 1 });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(rgbOf(onCommit)).toEqual(rgbOf(onChange));
    expect(onChange).toHaveBeenCalledTimes(3);
    // Released: a move over the disc changes nothing.
    fireEvent.pointerMove(disc, { clientX: 0, clientY: 0, pointerId: 1 });
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  test("the value track sets the brightness; a disc drag does not move it", () => {
    const { disc, track, onChange, onCommit } = wheel();
    fireEvent.pointerDown(track, { clientY: 50, pointerId: 1 });
    expect(rgbOf(onChange)).toEqual([191, 0, 0]);
    // The disc's handlers answer only a drag that began on the disc.
    fireEvent.pointerMove(disc, { clientX: 110, clientY: 110, pointerId: 1 });
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(track, { clientY: 200, pointerId: 1 });
    expect(rgbOf(onCommit)).toEqual([0, 0, 0]);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("the mixer's live colour compute", () => {
  type Reply = { rgbHex: string; cmyk: null; outOfGamut: boolean };
  function engine() {
    const asks: Array<{
      args: { space: string; value: number[]; tint: number | null };
      answer: (r: Reply) => void;
      refuse: () => void;
    }> = [];
    const client = {
      colorCompute: (args: {
        space: string;
        value: number[];
        tint: number | null;
      }) =>
        new Promise<Reply>((answer, reject) =>
          asks.push({ args, answer, refuse: () => reject(new Error("no")) }),
        ),
    } as unknown as CanvasClient;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <CanvasClientProvider client={client}>{children}</CanvasClientProvider>
    );
    return { asks, wrapper };
  }
  const rgb = (r: number, g: number, b: number): MixerValue => ({
    space: "RGB",
    value: [r, g, b],
    tint: 100,
  });
  const reply = (rgbHex: string): Reply => ({
    rgbHex,
    cmyk: null,
    outOfGamut: false,
  });

  test("pending from the value asked for until the engine answers it", async () => {
    const { asks, wrapper } = engine();
    const { result, rerender } = renderHook(
      ({ value }: { value: MixerValue | null }) => useColorCompute(value),
      { wrapper, initialProps: { value: null as MixerValue | null } },
    );
    expect(result.current.pending).toBe(false);
    expect(result.current.rgbHex).toBe("#808080");

    rerender({ value: rgb(255, 0, 0) });
    expect(result.current.pending).toBe(true);
    await wait(80);
    expect(asks).toHaveLength(1);
    expect(asks[0]!.args).toEqual({
      space: "RGB",
      value: [255, 0, 0],
      tint: null,
    });
    await act(async () => asks[0]!.answer(reply("#FF0000")));
    expect(result.current).toEqual({
      ...reply("#FF0000"),
      pending: false,
    });

    // The same colour in a new object asks nothing.
    rerender({ value: rgb(255, 0, 0) });
    await wait(80);
    expect(asks).toHaveLength(1);
    expect(result.current.pending).toBe(false);

    // A refusal ends the wait and keeps the last colour.
    rerender({ value: rgb(0, 0, 255) });
    expect(result.current.pending).toBe(true);
    await wait(80);
    await act(async () => asks[1]!.refuse());
    expect(result.current.pending).toBe(false);
    expect(result.current.rgbHex).toBe("#FF0000");
  });

  test("a scrub asks once it settles, and a stale answer is dropped", async () => {
    const { asks, wrapper } = engine();
    const { result, rerender } = renderHook(
      ({ value }: { value: MixerValue | null }) => useColorCompute(value),
      {
        wrapper,
        initialProps: { value: rgb(10, 10, 10) as MixerValue | null },
      },
    );
    expect(result.current.pending).toBe(true);
    await wait(80);
    expect(asks).toHaveLength(1);
    // Two values inside the debounce: one ask, for the second.
    rerender({ value: rgb(20, 20, 20) });
    rerender({ value: rgb(30, 30, 30) });
    await wait(80);
    expect(asks).toHaveLength(2);
    expect(asks[1]!.args.value).toEqual([30, 30, 30]);
    // The first ask answers late: dropped, still pending.
    await act(async () => asks[0]!.answer(reply("#0A0A0A")));
    expect(result.current.pending).toBe(true);
    expect(result.current.rgbHex).toBe("#808080");
    await act(async () => asks[1]!.answer(reply("#1E1E1E")));
    expect(result.current.pending).toBe(false);
    expect(result.current.rgbHex).toBe("#1E1E1E");
    // No value asks nothing and leaves the last answer.
    rerender({ value: null });
    await wait(80);
    expect(asks).toHaveLength(2);
    expect(result.current).toEqual({ ...reply("#1E1E1E"), pending: false });
  });
});
