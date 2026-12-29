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

// Text frame columns and insets as one measure (Direct Layout 17.16): a
// value that leaves the columns no usable width is refused before it is
// written, the frame keeps its last valid layout, and the field that
// needs correcting keeps the focus. Over the real engine.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { TextFrameOptionsPanel } from "../../src/panels/type/text-frame-options-panel";
import {
  columnWidth,
  measureLimits,
} from "../../src/panels/type/text-frame-measure";
import { textScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";
import { addr, bounds, len, set } from "./support/frames";

afterEach(unmountAll);

const mount = () =>
  mountPanel(TextFrameOptionsPanel, {
    id: "paged.text-frame-options",
    scene: textScene,
  });

type H = Awaited<ReturnType<typeof mount>>;

const insetInput = (h: H, edge: "top" | "left" | "bottom" | "right") =>
  h.root.querySelector<HTMLInputElement>(
    `[data-property-field="frameInsetSpacing"] input[data-bounds-edge="${edge}"]`,
  )!;
const insetLabel = (h: H, edge: string) =>
  h.root.querySelector(
    `[data-property-field="frameInsetSpacing.${edge}"] .pg-field-name`,
  )?.textContent;

describe("the measure, pure", () => {
  test("each limit leaves the narrowest column usable", () => {
    const f = {
      width: 228,
      height: 128,
      columns: 3,
      gutter: 12,
      insets: [0, 0, 0, 0] as [number, number, number, number],
    };
    const lim = measureLimits(f);
    expect(columnWidth({ ...f, insets: [0, lim.insets[1], 0, 0] })).toBeCloseTo(
      1,
    );
    expect(columnWidth({ ...f, gutter: lim.gutter })).toBeCloseTo(1);
    expect(lim.columns).toBe(Math.floor((228 + 12) / 13));
  });
});

describe("Text frame: columns and insets are checked against the frame", () => {
  test("DL-17.16 — three columns, the inside inset raised until no width is left: the invalid entry is blocked, the last valid layout kept, the field focused", async () => {
    covers("panel:paged.text-frame-options");
    const h = await mount();
    // A facing document: the frame's page is a recto, so its inside is
    // the left edge.
    await h.mutate({ op: "setFacingPages", args: { facing: true } } as never);
    await h.select([h.scene.textFrame]);
    const frame = addr(h.scene.textFrame);
    expect(insetLabel(h, "left")).toBe("Inside");
    expect(insetLabel(h, "right")).toBe("Outside");

    // Three columns.
    let from = h.mark();
    await h.typeInto("textFrameColumnCount", "3");
    expect(h.mutations(from)).toEqual([
      set(frame, "textFrameColumnCount", len(3)),
    ] as never);
    // An unset gutter is the schema's default, 12 pt, as the field shows.
    const gutter =
      (
        (await h.get(frame, "textFrameColumnGutter")) as {
          value: number | null;
        }
      ).value ?? 12;
    // textScene's frame: [72, 72, 200, 300], 228 pt wide.
    const width = 228;
    // The inside inset that leaves each column exactly 1 pt.
    const most = width - 2 * gutter - 3;

    // Raise the inside inset: a value that still leaves room is written.
    const valid = Math.floor(most) - 1;
    from = h.mark();
    await h.typeInto(insetInput(h, "left"), String(valid));
    expect(h.mutations(from)).toEqual([
      set(frame, "frameInsetSpacing", bounds([0, valid, 0, 0])),
    ] as never);

    // One that exhausts the width is refused: nothing written, the frame
    // keeps three columns and its last inset, and the field keeps the
    // focus with the entry and why.
    from = h.mark();
    const field = insetInput(h, "left");
    await h.user.clear(field);
    await h.user.type(field, `${Math.ceil(most) + 4}{Enter}`);
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field);
    expect(await h.get(frame, "frameInsetSpacing")).toEqual(
      bounds([0, valid, 0, 0]),
    );
    expect(await h.get(frame, "textFrameColumnCount")).toEqual(len(3));
  });

  test("one column: the gutter is shown and inactive, with its reason", async () => {
    covers("panel:paged.text-frame-options");
    const h = await mount();
    await h.select([h.scene.textFrame]);
    const gutter = h.field("textFrameColumnGutter");
    expect(gutter.hasAttribute("data-gutter-inactive")).toBe(true);
    expect(gutter.querySelector("input")?.disabled).toBe(true);
    expect(h.root.querySelector("[data-gutter-reason]")).not.toBeNull();
  });

  test("Link all sides writes one inset on every side, in one write", async () => {
    covers("panel:paged.text-frame-options");
    const h = await mount();
    await h.select([h.scene.textFrame]);
    const frame = addr(h.scene.textFrame);
    await h.click(
      h.root.querySelector<HTMLElement>('[data-inset-link] [role="switch"]')!,
    );
    const from = h.mark();
    await h.typeInto(insetInput(h, "top"), "6");
    expect(h.mutations(from)).toEqual([
      set(frame, "frameInsetSpacing", bounds([6, 6, 6, 6])),
    ] as never);
  });
});
