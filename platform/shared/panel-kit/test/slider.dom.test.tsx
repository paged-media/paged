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

// The slider alone (Direct Layout 11.20): a thumb whose every position is
// handed over as a number, its value in words where the position is not
// the value, and the rest of its props on the input.

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";

import { Slider } from "../src";

afterEach(cleanup);

describe("Slider", () => {
  it("hands every position over as a number", () => {
    const onChange = vi.fn();
    const view = render(
      <Slider
        aria-label="Record"
        min={1}
        max={10}
        step={1}
        value={3}
        onChange={onChange}
        data-record-scrubber=""
      />,
    );
    const thumb = view.getByRole("slider", { name: "Record" });
    expect(thumb.getAttribute("type")).toBe("range");
    expect(thumb.hasAttribute("data-record-scrubber")).toBe(true);
    expect((thumb as HTMLInputElement).value).toBe("3");
    fireEvent.change(thumb, { target: { value: "7" } });
    expect(onChange.mock.calls).toEqual([[7]]);
  });

  it("says its value in words where the position is not the value", () => {
    const view = render(
      <Slider
        aria-label="Zoom"
        min={0}
        max={1}
        step={0.01}
        value={0.5}
        valueText="125 %"
        onChange={() => {}}
      />,
    );
    expect(
      view.getByRole("slider", { name: "Zoom" }).getAttribute("aria-valuetext"),
    ).toBe("125 %");
  });
});
