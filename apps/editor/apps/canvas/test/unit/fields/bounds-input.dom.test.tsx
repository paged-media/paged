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

// The four-sided value (packages/ui inputs/BoundsInput.tsx): its link is
// deliberate and reversible, and every cell is named by its physical edge.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, mock, test } from "bun:test";

import { BoundsInput } from "@paged-media/ui";

afterEach(cleanup);

type B = [number, number, number, number];

function mount(value: B = [1, 2, 3, 4]) {
  const onCommit = mock((_: B) => {});
  const view = render(
    <BoundsInput
      valuePt={value}
      layout="row4"
      defaultUnit="pt"
      onChangePt={() => {}}
      onCommitPt={onCommit}
    />,
  );
  return { view, onCommit };
}

function typeInto(input: HTMLElement, text: string) {
  act(() => input.focus());
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

describe("BoundsInput", () => {
  test("each cell is named by its physical edge, in wire order", () => {
    const { view } = mount();
    const names = view
      .getAllByRole("spinbutton")
      .map((i) => i.getAttribute("aria-label"));
    expect(names).toEqual(["top", "left", "bottom", "right"]);
  });

  test("the link is off by default; turning it on changes no value", () => {
    const { view, onCommit } = mount();
    const link = view.getByRole("button", { name: "Link all four sides" });
    expect(link.getAttribute("aria-pressed")).toBe("false");
    act(() => link.click());
    expect(link.getAttribute("aria-pressed")).toBe("true");
    expect(onCommit).not.toHaveBeenCalled();
  });

  test("linked, one typed side writes all four in one commit; unlinked again, one side", () => {
    const { view, onCommit } = mount();
    const link = view.getByRole("button", { name: "Link all four sides" });
    act(() => link.click());
    typeInto(view.getByRole("spinbutton", { name: "left" }), "9");
    expect(onCommit.mock.calls).toEqual([[[9, 9, 9, 9]]]);
    act(() => link.click());
    expect(link.getAttribute("aria-pressed")).toBe("false");
    typeInto(view.getByRole("spinbutton", { name: "bottom" }), "7");
    expect(onCommit.mock.calls[1]).toEqual([[1, 2, 7, 4]]);
  });

  test("the 2×2 arrangement offers no link and names its edges too", () => {
    const view = render(
      <BoundsInput
        valuePt={[1, 2, 3, 4]}
        defaultUnit="pt"
        onChangePt={() => {}}
      />,
    );
    expect(view.queryByRole("button", { name: "Link all four sides" })).toBe(
      null,
    );
    expect(
      view.getAllByRole("spinbutton").map((i) => i.getAttribute("aria-label")),
    ).toEqual(["top", "left", "bottom", "right"]);
  });
});
