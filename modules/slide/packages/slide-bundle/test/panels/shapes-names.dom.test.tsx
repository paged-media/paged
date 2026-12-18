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

// Direct Layout 28.07 — the Shapes panel by plain-language name, RENDERED
// (happy-dom) against the real engine with a PowerPoint deck open: search
// finds Flowchart: Decision by "Decision", the shape is announced by that
// name, Enter twice inserts two diamonds, and the second steps away from the
// first so each is hit and selected on its own without moving the other.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import slideBundle from "../../src/index";

import {
  CASCADE_STEP,
  PLACEMENT_LAYER_ID,
} from "../../src/panels/shapes-panel";
import { shapeMatches, shapeName } from "../../src/shape-names";
import { SHAPES_PANEL_ID } from "../../src/shapes";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck("connectors");
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

const key = (id: ElementId) => `${id.kind}:${String(id.id)}`;

describe("the Shapes panel by name (Direct Layout 28.07)", () => {
  it("DL-28.07 — finds Decision by name, announces it, and Enter twice inserts two diamonds each selectable on its own", async () => {
    covers("panel:media.paged.slide.panel.shapes");
    const view = mount(d.panel(SHAPES_PANEL_ID));
    await waitFor(() =>
      expect(view.container.querySelectorAll("[data-shape]").length).toBe(187),
    );
    await settle();
    const search = view.container.querySelector<HTMLInputElement>(
      "[data-shapes-search]",
    )!;
    expect(search.getAttribute("aria-label")).toBe("Find a shape by name");
    await drive(() =>
      fireEvent.change(search, { target: { value: "Decision" } }),
    );
    const found = [
      ...view.container.querySelectorAll<HTMLButtonElement>("[data-shape]"),
    ];
    expect(found.map((b) => b.dataset.shape)).toEqual(["flowChartDecision"]);
    const decision = found[0]!;
    // One name for search, tooltip and screen reader.
    expect(decision.getAttribute("aria-label")).toBe("Flowchart: Decision");
    expect(decision.title).toBe("Flowchart: Decision");
    await drive(() => {
      decision.focus();
      fireEvent.focus(decision);
    });
    expect(
      view.container.querySelector("[data-shapes-focused]")!.textContent,
    ).toBe("Decision · Flowchart · diamond");
    // The placement preview: an outline where the next one lands.
    const previewed = () =>
      d.h
        .overlayLayers()
        .find((l) => l.key.endsWith(PLACEMENT_LAYER_ID))
        ?.shapes.map((x) => ("rect" in x ? x.rect : null));
    const first = previewed();
    expect(first?.length).toBe(1);

    // Enter twice: two diamonds, the last one selected each time.
    const inserted: ElementId[] = [];
    for (let i = 0; i < 2; i++) {
      await drive(() => fireEvent.keyDown(decision, { key: "Enter" }));
      await waitFor(() => {
        const sel = d.host.selection.get();
        expect(sel.length).toBe(1);
        expect(inserted.map(key)).not.toContain(key(sel[0]!));
      });
      inserted.push(d.host.selection.get()[0]!);
    }
    expect(
      view.container.querySelector("[data-shapes-status]")!.textContent,
    ).toBe("Inserted Flowchart: Decision.");
    const [a, b] = inserted as [ElementId, ElementId];
    const geometry = async () => {
      const g = await d.host.document.elementGeometry([a, b]);
      const box = (id: ElementId) => {
        const item = g.find((x) => key(x.id) === key(id))!;
        // The item's box on its page: its bounds through its transform.
        const [t, l, b, r] = item.bounds;
        const [m0, m1, m2, m3, tx, ty] = item.itemTransform ?? [
          1, 0, 0, 1, 0, 0,
        ];
        const xs: number[] = [];
        const ys: number[] = [];
        for (const [x, y] of [
          [l, t],
          [r, t],
          [l, b],
          [r, b],
        ] as const) {
          xs.push(m0 * x + m2 * y + tx);
          ys.push(m1 * x + m3 * y + ty);
        }
        return {
          pageId: item.pageId!,
          bounds: [
            Math.min(...ys),
            Math.min(...xs),
            Math.max(...ys),
            Math.max(...xs),
          ] as [number, number, number, number],
        };
      };
      return [box(a), box(b)] as const;
    };
    const [ga, gb] = await geometry();
    // The preview stood where the first landed, and has stepped on.
    expect(first![0]![0]).toBeCloseTo(ga.bounds[0], 0);
    expect(first![0]![1]).toBeCloseTo(ga.bounds[1], 0);
    expect(previewed()![0]![1]).toBeCloseTo(gb.bounds[1] + CASCADE_STEP, 0);
    // The second steps down and right of the first.
    const [at, al] = [ga.bounds[0], ga.bounds[1]];
    const [bt, bl] = [gb.bounds[0], gb.bounds[1]];
    expect(bl - al).toBeCloseTo(CASCADE_STEP, 1);
    expect(bt - at).toBeCloseTo(CASCADE_STEP, 1);

    // Each is hit on its own, as the editor's click finds it (a driver
    // that may hit-test stands in for the canvas): a point of the first
    // outside the second, and of the second outside the first.
    let click!: BundleHost;
    d.h.loadBundle({
      manifest: {
        id: "test.click",
        name: "click",
        version: "0.0.0",
        apiVersion: slideBundle.manifest.apiVersion,
        capabilities: {
          document: { read: "broad" },
          rendering: ["hitTest"],
        },
      },
      activate(x) {
        click = x;
        return { dispose() {} };
      },
    });
    const midY = (g: typeof ga) => (g.bounds[0] + g.bounds[2]) / 2;
    const hitA = await click.document.hitTest(ga.pageId, [al + 4, midY(ga)]);
    const hitB = await click.document.hitTest(gb.pageId, [
      gb.bounds[3] - 4,
      midY(gb),
    ]);
    expect(hitA?.element && key(hitA.element)).toBe(key(a));
    expect(hitB?.element && key(hitB.element)).toBe(key(b));
    await d.host.selection.set([a]);
    expect(d.host.selection.get().map(key)).toEqual([key(a)]);
    await d.host.selection.set([b]);
    expect(d.host.selection.get().map(key)).toEqual([key(b)]);
    // Selecting moved neither.
    expect(await geometry()).toEqual([ga, gb]);
  });

  it("names every preset in plain words and finds shapes by how they look", () => {
    covers("panel:media.paged.slide.panel.shapes");
    expect(shapeName("ellipse")).toBe("Oval");
    expect(shapeMatches("flowChartDecision", "diamond")).toBe(true);
    expect(shapeMatches("ellipse", "circle")).toBe(true);
    expect(shapeMatches("flowChartDecision", "flowChartDecision")).toBe(true);
    expect(shapeMatches("heart", "decision")).toBe(false);
  });
});
