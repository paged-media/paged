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

// The ui package's kit controls in the variants their call sites need: a
// checkbox whose row keeps its own layout and hooks (`labelProps`), reads
// its words before the box (`boxAfter`), or has a larger box (`size`); the
// slider alone, for a value whose number is shown elsewhere.

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useState } from "react";
import { KitCheckbox, Slider } from "@paged-media/ui";

afterEach(cleanup);

describe("KitCheckbox", () => {
  test("the label carries the row's style and hooks; its words name the box, a click on them ticks it", () => {
    function Row() {
      const [on, setOn] = useState(false);
      return (
        <KitCheckbox
          data-row-box=""
          checked={on}
          onChange={(e) => setOn(e.target.checked)}
          labelProps={{
            "data-testid": "row",
            title: "Why",
            style: { display: "flex", gap: 8, alignItems: "flex-start" },
          }}
        >
          Keep visible
        </KitCheckbox>
      );
    }
    const { getByRole, getByTestId } = render(<Row />);
    const label = getByTestId("row");
    expect(label.tagName).toBe("LABEL");
    expect(label.title).toBe("Why");
    expect(label.style.display).toBe("flex");
    expect(label.style.alignItems).toBe("flex-start");
    // The kit's own label style stays where the row says nothing.
    expect(label.style.cursor).toBe("pointer");
    const box = getByRole("checkbox", { name: "Keep visible" });
    expect(box.hasAttribute("data-row-box")).toBe(true);
    expect(box.hasAttribute("data-kit-checkbox")).toBe(true);
    fireEvent.click(label);
    expect((box as HTMLInputElement).checked).toBe(true);
  });

  test("the row's classes win where they say what the kit's do", () => {
    const { getByRole } = render(
      <KitCheckbox className="flex gap-2 text-xs" checked readOnly>
        Relink
      </KitCheckbox>,
    );
    const label = getByRole("checkbox", { name: "Relink" }).closest("label")!;
    const classes = label.className.split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining(["flex", "gap-2", "text-xs", "items-center"]),
    );
    expect(classes).not.toContain("inline-flex");
    expect(classes).not.toContain("gap-1.5");
    expect(classes).not.toContain("text-[12.5px]");
  });

  test("boxAfter puts the words first; a switch keeps its role", () => {
    const { getByRole } = render(
      <KitCheckbox boxAfter role="switch" checked readOnly>
        Rulers
      </KitCheckbox>,
    );
    const toggle = getByRole("switch", { name: "Rulers" });
    const label = toggle.closest("label")!;
    expect(label.firstChild?.textContent).toBe("Rulers");
    expect(label.lastElementChild?.contains(toggle)).toBe(true);
  });

  test("size sets the box's side, and the check glyph fits it", () => {
    const { getByRole } = render(
      <KitCheckbox size={24} checked readOnly aria-label="Visible" />,
    );
    const box = getByRole("checkbox", { name: "Visible" });
    expect(box.style.width).toBe("24px");
    expect(box.style.height).toBe("24px");
    expect(box.parentElement!.style.width).toBe("24px");
    expect(box.parentElement!.querySelector("svg")?.getAttribute("width")).toBe(
      "22",
    );
  });
});

describe("Slider", () => {
  test("a position is a number; the value in words is the slider's value text", () => {
    const seen: number[] = [];
    const { getByRole } = render(
      <Slider
        aria-label="Zoom"
        min={0}
        max={100}
        value={40}
        valueText="125 %"
        data-zoom=""
        onChange={(v) => seen.push(v)}
      />,
    );
    const slider = getByRole("slider", { name: "Zoom" });
    expect(slider.getAttribute("aria-valuetext")).toBe("125 %");
    expect(slider.hasAttribute("data-zoom")).toBe(true);
    fireEvent.change(slider, { target: { value: "55" } });
    expect(seen).toEqual([55]);
  });
});
