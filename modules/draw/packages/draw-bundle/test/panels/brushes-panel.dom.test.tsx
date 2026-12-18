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

// The BRUSHES panel (WP6.4, draw ADR 366), RENDERED (happy-dom) against
// the real engine: the libraries and their brushes, a click that brushes
// the selection's stroke (one undo step), Brush Options for the brush
// the selection carries, Remove, New brush from the selection, and the
// width profile library.

import { t } from "@paged-media/strings";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type { ElementId, MutationInput } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import {
  BRUSHES_PANEL_ID,
  BRUSHES_PANEL_NOTE,
  drawBundle,
  makeBrushesPanel,
} from "../../src";
import { DRAW_MENU_ENTRIES } from "../../src/menu";
import { readStroke } from "../../src/commands/brushes";
import { packageWithSpread } from "../fixtures/build-idml";
import { openHost } from "../headless/host";
import { act, fireEvent } from "@testing-library/react";
import {
  lineItem,
  mountContributed,
  mountPanel,
  settle,
  squareItem,
  teardownPanels,
} from "./harness";

const P = (id: string) => ({ kind: "polygon", id }) as ElementId;
const LINE = P("pl");
const SQUARE = P("ps");

const strokeOps = (id: ElementId): MutationInput[] => [
  {
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameStrokeColor",
      value: { type: "colorRef", value: "Color/Black" },
    },
  },
  {
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameStrokeWeight",
      value: { type: "length", value: 4 },
    },
  },
];

describe("the Brushes panel", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  beforeEach(async () => {
    await h.load(
      packageWithSpread(
        lineItem("pl", 40, 200, 340, 240) + squareItem("ps", 60, 40, 60),
      ),
    );
    await h.host.document.mutate({
      op: "batch",
      args: { ops: [...strokeOps(LINE), ...strokeOps(SQUARE)] as never },
    });
  });
  afterEach(() => teardownPanels(h));

  const stack = async (id: ElementId) => (await readStroke(h.host, id)).stack;

  it("lists a library's brushes; a click brushes the stroke in one undo step [plugin-draw.brushes-width]", async () => {
    covers("panel:media.paged.draw.panel.brushes");
    const panel = await mountContributed(h, BRUSHES_PANEL_ID);
    expect(panel.count("[data-draw-brush]")).toBe(4);
    expect(panel.count("[data-draw-brush-options-none]")).toBe(1);
    panel.change("[data-draw-brushes-library]", "artistic");
    expect(panel.count('[data-draw-brush-type="bristle"]')).toBe(2);
    panel.change("[data-draw-brushes-library]", "basic");
    await h.host.selection.set([LINE]);
    await settle();
    await panel.click('[data-draw-brush="tapered"]');
    expect((await stack(LINE)).map((e) => e.kind)).toEqual(["brush"]);
    await h.host.document.undo();
    await settle();
    expect(await stack(LINE)).toEqual([]);
    expect(panel.get("[data-draw-brushes-note]").textContent).toBe(
      t(BRUSHES_PANEL_NOTE),
    );
  });

  it("Brush options edit the selection's brush; Remove takes it off", async () => {
    await h.host.selection.set([LINE]);
    const panel = await mountContributed(h, BRUSHES_PANEL_ID);
    await panel.click('[data-draw-brush="dots"]');
    await settle();
    expect(
      panel.attr("[data-draw-brush-options]", "data-draw-brush-options"),
    ).toBe("scatter");
    panel.change('[data-draw-brush-option="spacingPct"]', "250");
    expect(panel.count("[data-draw-brush-options-dirty]")).toBe(1);
    await panel.click("[data-draw-brush-apply]");
    expect((await stack(LINE))[0]!.spacingPct).toBe(250);
    await panel.click("[data-draw-brush-remove]");
    expect(await stack(LINE)).toEqual([]);
  });

  it("a width profile from the library; New brush from the selection lands in the document library", async () => {
    await h.host.selection.set([LINE]);
    const panel = await mountContributed(h, BRUSHES_PANEL_ID);
    expect(panel.count("[data-draw-width-profile]")).toBe(7);
    await panel.click('[data-draw-width-profile="lens"]');
    const wp = (await stack(LINE)).find((e) => e.kind === "widthProfile")!;
    expect(wp.widthPoints).toEqual([
      [0, 0],
      [0.5, 1],
      [1, 0],
    ]);
    await h.host.selection.set([SQUARE]);
    await settle();
    panel.change("[data-draw-brush-new-type]", "scatter");
    await panel.click("[data-draw-brush-new]");
    await settle();
    expect(
      panel.get("[data-draw-brushes-library]") as HTMLSelectElement,
    ).toHaveProperty("value", "document");
    expect(panel.count('[data-draw-brush-type="scatter"]')).toBe(1);
  });
});

// DIRECT LAYOUT 24.13 — the acceptance, against the engine: browse the
// Art, Scatter and Pattern brushes with the keyboard, then a width
// profile; nothing is written until Enter. Enter writes the pending
// brush, its options and the profile together; ONE undo restores the
// stroke and its width profile.
describe("DL-24.13 — Brushes: audition with the keyboard, Enter applies, one undo", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
    await h.load(packageWithSpread(lineItem("pl", 40, 200, 340, 240)));
    await h.host.document.mutate({
      op: "batch",
      args: { ops: strokeOps(LINE) as never },
    });
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  const stack = async (id: ElementId) => (await readStroke(h.host, id)).stack;
  const focused = () => document.activeElement as HTMLElement;

  it("DL-24.13 — browse Art, Scatter and Pattern with the keyboard: no change until Enter, one undo restores stroke and width profile", async () => {
    await h.host.selection.set([LINE]);
    const panel = await mountPanel(h, makeBrushesPanel);
    await settle(panel.work);
    const before = await stack(LINE);
    const props = JSON.stringify(await h.host.document.elementProperties(LINE));
    panel.reset();

    // The arrow keys move through the library: Art, Art, Scatter, Pattern.
    act(() => panel.get('[data-draw-brush="tapered"]').focus());
    const types = [focused().getAttribute("data-draw-brush-type")];
    for (let k = 0; k < 3; k++) {
      act(() => {
        fireEvent.keyDown(focused(), { key: "ArrowDown" });
      });
      types.push(focused().getAttribute("data-draw-brush-type"));
    }
    expect(types).toEqual(["art", "art", "scatter", "pattern"]);
    expect(focused().getAttribute("data-draw-brush")).toBe("diamonds");
    expect(panel.attr('[data-draw-brush="diamonds"]', "aria-checked")).toBe(
      "true",
    );
    // The pattern brush's options are the form; one is edited, and marked.
    expect(
      panel.attr("[data-draw-brush-options]", "data-draw-brush-options"),
    ).toBe("pattern");
    panel.change('[data-draw-brush-option="scalePct"]', "85");
    expect(panel.count("[data-draw-brush-options-dirty]")).toBe(1);

    // A width profile, auditioned the same way: drawn on the path.
    act(() => panel.get('[data-draw-width-profile="uniform"]').focus());
    act(() => {
      fireEvent.keyDown(focused(), { key: "ArrowDown" });
    });
    expect(focused().getAttribute("data-draw-width-profile")).toBe("lens");
    await settle(panel.work);
    expect(h.overlayLayers().some((l) => l.shapes.length > 0)).toBe(true);
    expect(panel.get("[data-draw-brush-previewing]").textContent).toBe(
      "Previewing a new width profile on the selected path.",
    );
    expect(panel.get("[data-draw-brush-pending]").textContent).toContain(
      "Diamonds (Pattern) and the width profile Lens",
    );

    // Nothing was written while browsing.
    expect(panel.work.mutations).toEqual([]);
    expect(await stack(LINE)).toEqual(before);

    // Enter writes the brush, its options and the profile: one step.
    act(() => {
      fireEvent.keyDown(focused(), { key: "Enter" });
    });
    await settle(panel.work);
    expect(panel.work.mutations.map((m) => m.op)).toEqual([
      "setElementProperty",
    ]);
    const written = await stack(LINE);
    expect(written.map((e) => e.kind)).toEqual(["widthProfile", "brush"]);
    expect(written[1]!.brushType).toBe("pattern");
    expect(written[1]!.scalePct).toBe(85);
    expect(written[0]!.widthPoints).toEqual([
      [0, 0],
      [0.5, 1],
      [1, 0],
    ]);
    expect(h.overlayLayers().every((l) => l.shapes.length === 0)).toBe(true);

    // One undo: the stroke and its width profile as they were.
    await h.host.document.undo();
    await settle(panel.work);
    expect(await stack(LINE)).toEqual(before);
    expect(JSON.stringify(await h.host.document.elementProperties(LINE))).toBe(
      props,
    );
  });

  it("the menu row finds the panel as Vector brushes too", () => {
    const row = DRAW_MENU_ENTRIES.find(
      ([path]) => path === "Draw/Stroke/Brushes…",
    );
    expect(row?.[4]).toEqual(["Vector brushes"]);
  });
});
