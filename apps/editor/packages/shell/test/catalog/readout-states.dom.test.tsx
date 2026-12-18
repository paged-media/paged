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

// A readout's three ways of not being one plain value (Direct Layout
// 11.22): Mixed, Unavailable and Locked each look and read as themselves,
// so a greyed value never stands for all three. The catalog's readout row
// draws through the same component.

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { ReadoutValue, type ReadoutState } from "../../src/catalog/readout";
import { ReadoutLeaf } from "../../src/catalog/leaves";

afterEach(cleanup);

function shown(readout: ReadoutState) {
  const { container } = render(<ReadoutValue readout={readout} />);
  const el = container.querySelector<HTMLElement>("[data-readout-state]")!;
  return {
    state: el.getAttribute("data-readout-state"),
    text: el.textContent,
    italic: el.style.fontStyle === "italic",
    mark: el.querySelector("svg") !== null,
    selectable: el.style.userSelect === "text",
  };
}

describe("Readout states (Direct Layout 11.22)", () => {
  test("a value, Mixed, Unavailable and Locked differ in words and in look, and each stays selectable text", () => {
    const value = shown({ state: "value", text: "300 ppi" });
    const mixed = shown({ state: "mixed", count: 3 });
    const unavailable = shown({
      state: "unavailable",
      reason: "the link is missing",
    });
    const locked = shown({
      state: "locked",
      text: "300 ppi",
      owner: "the master A-Master",
    });
    expect(value).toEqual({
      state: "value",
      text: "300 ppi",
      italic: false,
      mark: false,
      selectable: true,
    });
    expect(mixed).toEqual({
      state: "mixed",
      text: "Mixed: 3 different values",
      italic: false,
      mark: true,
      selectable: true,
    });
    expect(unavailable).toEqual({
      state: "unavailable",
      text: "Unavailable: the link is missing",
      italic: true,
      mark: false,
      selectable: true,
    });
    // Locked keeps its value readable and says whose lock it is.
    expect(locked).toEqual({
      state: "locked",
      text: "300 ppiLocked: the master A-Master",
      italic: false,
      mark: true,
      selectable: true,
    });
    cleanup();
    // The two marks are not the same glyph.
    const { container } = render(
      <>
        <ReadoutValue readout={{ state: "mixed" }} />
        <ReadoutValue readout={{ state: "locked", text: "1", owner: "x" }} />
      </>,
    );
    const [a, b] = [...container.querySelectorAll("svg")];
    expect(a!.innerHTML).not.toBe(b!.innerHTML);
  });

  test("the catalog's readout row says Mixed for disagreeing targets and Unavailable for none, never one dash for both", () => {
    const row = (value: unknown, props: Record<string, unknown>) => {
      const { container } = render(
        <ReadoutLeaf value={value as never} props={props} />,
      );
      const el = container.querySelector("[data-readout-state]");
      const out = [el?.getAttribute("data-readout-state"), el?.textContent];
      cleanup();
      return out;
    };
    expect(row({ type: "text", value: "RGB" }, {})).toEqual(["value", "RGB"]);
    expect(row(null, { mixed: true })).toEqual(["mixed", "Mixed"]);
    expect(row(null, {})).toEqual(["unavailable", "Unavailable"]);
    expect(row(null, { text: "Fixed" })).toEqual(["value", "Fixed"]);
  });
});
