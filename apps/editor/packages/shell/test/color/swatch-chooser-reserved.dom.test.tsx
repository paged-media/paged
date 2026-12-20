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

// The swatch chooser's swatches that are no ink of their own (Direct Layout
// 11.26): None, Paper and Registration differ by name, by the words that
// say what each is, and by the symbol on its chip, so a white or black
// square never stands for two of them; the destination's swatch is marked
// by a check, not by the focus colour. A part of DL-11.26, whose claim is
// the Swatches panel's test over the real engine (apps/canvas,
// dl-swatch-reference.dom.test.tsx): a new document carries Black only.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { CanvasClient, SwatchSummary } from "@paged-media/client";

import { SwatchChooser } from "../../src/color/swatch-chooser";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";

afterEach(cleanup);

const swatch = (selfId: string, name: string, kind: string) =>
  ({ selfId, name, kind, space: "CMYK" }) as unknown as SwatchSummary;

const client = {
  colorPreview: async (id: string) => ({
    selfId: id,
    name: id,
    model: "process",
    cmyk: null,
    rgbHex: id === "Color/Paper" ? "#ffffff" : "#000000",
    outOfGamut: false,
  }),
  gradientDetail: async () => null,
  subscribe: () => () => {},
} as unknown as CanvasClient;

describe("Chips by keyboard", () => {
  test("the arrow keys go to the chip beside, below and above; past the last line to the next one; a double press opens", async () => {
    const opened: string[] = [];
    const ids = ["a", "b", "c", "d", "e"];
    const view = render(
      <CanvasClientProvider client={client}>
        <SwatchChooser
          view="grid"
          swatches={ids.map((id) => swatch(id, id.toUpperCase(), "process"))}
          onOpen={(id) => opened.push(id)}
        />
      </CanvasClientProvider>,
    );
    await act(async () => {});
    const chip = (id: string) =>
      view.container.querySelector<HTMLElement>(`[data-swatch-id="${id}"]`)!;
    // Three a line: a b c over d e.
    ids.forEach((id, i) => {
      chip(id).getBoundingClientRect = () =>
        new DOMRect((i % 3) * 23, Math.floor(i / 3) * 23, 19, 18);
    });
    const key = (k: string) => {
      fireEvent.keyDown(document.activeElement!, { key: k });
      return document.activeElement!.getAttribute("data-swatch-id");
    };
    act(() => chip("b").focus());
    expect(key("ArrowDown")).toBe("e");
    expect(key("ArrowUp")).toBe("b");
    expect(key("ArrowRight")).toBe("c");
    expect(key("ArrowDown")).toBe("e");
    expect(key("ArrowLeft")).toBe("d");
    expect(key("ArrowDown")).toBe("e");
    expect(key("ArrowDown")).toBe("e");
    fireEvent.doubleClick(chip("c"));
    expect(opened).toEqual(["c"]);
  });
});

describe("Swatch reference: the reserved swatches", () => {
  test("None, Paper, Registration and Black each have their own name, words and chip; the current one has a check", async () => {
    const view = render(
      <CanvasClientProvider client={client}>
        <SwatchChooser
          view="list"
          none
          current="Color/Registration"
          swatches={[
            swatch("Color/Black", "Black", "black"),
            swatch("Color/Paper", "Paper", "paper"),
            swatch("Color/Registration", "Registration", "registration"),
          ]}
        />
      </CanvasClientProvider>,
    );
    // The chips' paint arrives from the engine.
    await act(async () => {});
    const q = (sel: string) => view.container.querySelector<HTMLElement>(sel)!;
    const none = q("[data-swatch-none]");
    const paper = q('[data-swatch-kind="paper"]');
    const registration = q('[data-swatch-kind="registration"]');
    const black = q('[data-swatch-kind="black"]');
    expect(none.getAttribute("aria-label")).toBe("None · No fill");
    expect(paper.getAttribute("aria-label")).toBe("Paper · Paper");
    expect(registration.getAttribute("aria-label")).toBe(
      "Registration · Registration · All plates",
    );
    expect(black.getAttribute("aria-label")).not.toBe(
      registration.getAttribute("aria-label"),
    );
    // A symbol each, none of them alike; Black, an ink, has none.
    const symbol = (row: HTMLElement) =>
      row.querySelector("[data-swatch-symbol] svg")?.innerHTML ?? null;
    const symbols = [none, paper, registration].map(symbol);
    expect(symbols.every((s) => s !== null)).toBe(true);
    expect(new Set(symbols).size).toBe(3);
    expect(symbol(black)).toBeNull();
    // The destination's swatch: a check, not the focus colour.
    expect(registration.getAttribute("aria-current")).toBe("true");
    expect(
      registration.querySelector("[data-swatch-current-check]"),
    ).not.toBeNull();
    expect(paper.querySelector("[data-swatch-current-check]")).toBeNull();
    expect(none.querySelector("[data-swatch-current-check]")).toBeNull();
    const chip = registration.querySelector<HTMLElement>("[data-swatch-chip]")!;
    expect(chip.style.outline).toBe("");
  });
});
