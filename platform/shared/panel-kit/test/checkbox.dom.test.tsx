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

// The kit checkbox (Direct Layout 11.07): on, off or Mixed, one press from
// Mixed sets on, the whole label is the hit target, and "Show differences"
// lists each target's own value.

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";

import { Checkbox } from "../src";

afterEach(cleanup);

describe("Checkbox", () => {
  it("Mixed is the indeterminate mark, said in words; a press sets on", () => {
    const onChange = vi.fn();
    const view = render(
      <Checkbox label="Hyphenate" checked="mixed" onChange={onChange} />,
    );
    const box = view.getByRole("checkbox", { name: "Hyphenate" });
    expect((box as HTMLInputElement).indeterminate).toBe(true);
    expect(box.getAttribute("aria-checked")).toBe("mixed");
    expect(view.getByText("Mixed")).not.toBeNull();
    fireEvent.click(view.getByText("Hyphenate"));
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  it("on and off toggle; no Mixed line", () => {
    const onChange = vi.fn();
    const view = render(
      <Checkbox label="Hyphenate" checked={true} onChange={onChange} />,
    );
    const box = view.getByRole("checkbox") as HTMLInputElement;
    expect(box.indeterminate).toBe(false);
    expect(view.queryByText("Mixed")).toBeNull();
    fireEvent.click(box);
    expect(onChange.mock.calls).toEqual([[false]]);
  });

  it("Show differences lists each target's value, only while mixed", () => {
    const differences = [
      { name: "Lead", checked: true },
      { name: "Caption", checked: false },
    ];
    const view = render(
      <Checkbox label="Hyphenate" checked="mixed" differences={differences} />,
    );
    const show = view.getByRole("button", { name: "Show differences" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(show);
    expect(
      [...view.container.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual(["Lead: On", "Caption: Off"]);
    view.rerender(
      <Checkbox label="Hyphenate" checked={true} differences={differences} />,
    );
    expect(view.queryByRole("button", { name: /differences/ })).toBeNull();
  });

  it("keeps its row's layout and hooks, and reads its words first", () => {
    const onChange = vi.fn();
    const view = render(
      <Checkbox
        label="Rulers"
        checked={false}
        onChange={onChange}
        boxAfter
        labelProps={{
          style: { display: "flex", fontSize: 12 },
          title: "Show the rulers",
          "data-row-hook": "rulers",
        }}
        inputProps={{ "data-box-hook": "rulers" }}
      />,
    );
    const label = view.container.querySelector("label")!;
    expect(label.getAttribute("data-row-hook")).toBe("rulers");
    expect(label.title).toBe("Show the rulers");
    expect(label.style.display).toBe("flex");
    expect(label.style.fontSize).toBe("12px");
    // The words come first, then the box; the words still name it.
    expect(label.firstElementChild?.textContent).toBe("Rulers");
    expect(label.lastElementChild?.tagName).toBe("INPUT");
    const box = view.getByRole("checkbox", { name: "Rulers" });
    expect(box.getAttribute("data-box-hook")).toBe("rulers");
    fireEvent.click(view.getByText("Rulers"));
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  it("a box alone has no words beside it and is named by its input", () => {
    const view = render(
      <Checkbox
        label={null}
        checked={true}
        inputProps={{ "aria-label": "Lock layer" }}
      />,
    );
    const label = view.container.querySelector("label")!;
    expect(label.children.length).toBe(1);
    expect(view.getByRole("checkbox", { name: "Lock layer" })).not.toBeNull();
  });
});
