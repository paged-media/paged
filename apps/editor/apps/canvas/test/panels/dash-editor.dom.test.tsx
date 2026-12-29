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

// The Stroke panel's dash editor: the four presets, the "Dashed line"
// switch that keeps the typed pairs, the three dash/gap pairs, and the read
// back that follows the selection. Each write is read back from the model.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import { StrokePanel } from "../../src/panels/appearance/stroke-panel";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

/** The rich scene, and a swatch called Paper. */
const scene: SceneBuilder<RichScene> = async (ctx) => {
  const s = await richScene(ctx);
  await apply(ctx.client, {
    op: "createSwatch",
    args: {
      spec: {
        name: "Paper",
        space: "CMYK",
        value: [0, 0, 0, 0],
        model: "Process",
      },
    },
  } as unknown as Mutation);
  return s;
};

const mount = () => mountPanel(StrokePanel, { id: "paged.stroke", scene });

const addr = (id: { kind: string; id: unknown }) => `${id.kind}:${id.id}`;

const editor = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-dash-editor]")!;

const preset = (h: H, key: string) =>
  editor(h).querySelector<HTMLButtonElement>(`[data-dash-preset="${key}"]`)!;

const dashOf = async (h: H) =>
  h.get(addr(h.scene.rect), "frameStrokeDashArray");

describe("Stroke panel: the dash editor", () => {
  test("a rectangle: the presets write their runs and the editor reads them back", async () => {
    covers("panel:paged.stroke");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(editor(h).getAttribute("data-dash-editor")).toBe("solid");
    for (const [key, lengths] of [
      ["dashed", [6, 3]],
      ["dotted", [1, 3]],
      ["dashDot", [6, 3, 1, 3]],
    ] as const) {
      await h.click(preset(h, key));
      expect(await dashOf(h), key).toEqual({
        type: "lengths",
        value: [...lengths],
      });
      expect(editor(h).getAttribute("data-dash-editor")).toBe("dashed");
    }
    await h.click(preset(h, "solid"));
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [] });
    expect(editor(h).getAttribute("data-dash-editor")).toBe("solid");
  });

  test("the switch turns the line off and on again with the typed pairs kept", async () => {
    covers("panel:paged.stroke");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(preset(h, "dotted"));
    const toggle = editor(h).querySelector<HTMLButtonElement>(
      '[data-toggle-switch="dash-dashed"]',
    )!;
    await h.click(toggle);
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [] });
    await h.click(
      editor(h).querySelector<HTMLButtonElement>(
        '[data-toggle-switch="dash-dashed"]',
      )!,
    );
    // Off then on restores the pairs the line had (6 / 3 for a fresh editor).
    const back = (await dashOf(h)) as { value: number[] };
    expect(back.value.length).toBeGreaterThanOrEqual(2);
  });

  test("fields typed one right after the other all count, and switching off keeps the last of them", async () => {
    covers("panel:paged.stroke");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(preset(h, "dashed"));
    // No awaiting in between: each field is typed before the edit of the
    // last one is read back.
    const type = (label: string, value: string) => {
      const input = editor(h).querySelector<HTMLInputElement>(
        `[aria-label="${label}"]`,
      )!;
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key: "Enter" });
    };
    type("Dash 1 (pt)", "8");
    type("Gap 1 (pt)", "4");
    type("Dash 2 (pt)", "2");
    type("Gap 2 (pt)", "4");
    await h.settle();
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [8, 4, 2, 4] });

    const toggle = () =>
      editor(h).querySelector<HTMLButtonElement>(
        '[data-toggle-switch="dash-dashed"]',
      )!;
    type("Gap 2 (pt)", "5");
    fireEvent.click(toggle());
    await h.settle();
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [] });
    await h.click(toggle());
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [8, 4, 2, 5] });
  });

  test("nothing selected: the presets are disabled", async () => {
    covers("panel:paged.stroke");
    const h = await mount();
    expect(preset(h, "dashed").disabled).toBe(true);
  });
});

describe("DL-18.22 — Stroke: the pattern and its gap colour survive solid and back", () => {
  test("DL-18.22 — Set a 6 pt dash and 3 pt paper gap. Switch to solid and back: the pattern and gap color return, and the closed badge never offers arrowheads", async () => {
    covers("panel:paged.stroke");
    const h = await mount();
    await h.select([h.scene.rect]);
    const badge = () => h.root.querySelector<HTMLElement>("[data-stroke-path]");
    const arrows = () =>
      h.hasField("frameStrokeStartArrowhead") ||
      h.hasField("frameStrokeEndArrowhead");
    expect(badge()?.getAttribute("data-stroke-path")).toBe("closed");
    expect(badge()?.textContent).toBe("Closed path");
    expect(arrows()).toBe(false);
    // Solid: no gap to colour.
    expect(h.hasField("frameStrokeGapColor")).toBe(false);

    // A 6 pt dash with a 3 pt gap, typed.
    await h.click(
      h.root.querySelector<HTMLElement>('[data-toggle-switch="dash-dashed"]')!,
    );
    const pair = (label: string) =>
      editor(h).querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    await h.typeInto(pair("Dash 1 (pt)"), "6");
    await h.typeInto(pair("Gap 1 (pt)"), "3");
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [6, 3] });
    // The gap is there to colour now: Paper.
    expect(h.hasField("frameStrokeGapColor")).toBe(true);
    // The document's Paper, chosen by its name.
    const swatches = () =>
      h.field("frameStrokeGapColor").querySelectorAll("[data-swatch-id]");
    await h.click(
      h
        .field("frameStrokeGapColor")
        .querySelector<HTMLElement>("[data-swatch-field-face]")!,
    );
    const paper = [...swatches()].find(
      (o) => o.querySelector("[data-swatch-name]")?.textContent === "Paper",
    )!;
    await h.click(paper);
    const paperId = paper.getAttribute("data-swatch-id")!;
    const gap = await h.get(addr(h.scene.rect), "frameStrokeGapColor");
    expect(gap).toEqual({ type: "colorRef", value: paperId } as never);
    expect(arrows()).toBe(false);

    // Solid, then dashed again.
    await h.click(preset(h, "solid"));
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [] });
    expect(h.hasField("frameStrokeGapColor")).toBe(false);
    expect(arrows()).toBe(false);
    await h.click(
      h.root.querySelector<HTMLElement>('[data-toggle-switch="dash-dashed"]')!,
    );
    expect(await dashOf(h)).toEqual({ type: "lengths", value: [6, 3] });
    expect(pair("Dash 1 (pt)").value).toBe("6 pt");
    expect(pair("Gap 1 (pt)").value).toBe("3 pt");
    expect(
      JSON.stringify(await h.get(addr(h.scene.rect), "frameStrokeGapColor")),
    ).toBe(JSON.stringify(gap));
    expect(
      h
        .field("frameStrokeGapColor")
        .querySelector("[data-swatch-field]")
        ?.getAttribute("data-value"),
    ).toBe(paperId);
    expect(badge()?.getAttribute("data-stroke-path")).toBe("closed");
    expect(arrows()).toBe(false);
  });

  test("a line is an open path: its arrowheads are offered", async () => {
    covers("panel:paged.stroke");
    const h = await mount();
    const made = await h.mutate({
      op: "insertLine",
      args: { pageId: h.handle!.pageIds[0], start: [72, 72], end: [200, 72] },
    } as never);
    const line = (made as unknown as { payload: { createdId: never } }).payload
      .createdId;
    await h.select([line]);
    expect(
      h.root
        .querySelector("[data-stroke-path]")
        ?.getAttribute("data-stroke-path"),
    ).toBe("open");
    expect(h.hasField("frameStrokeStartArrowhead")).toBe(true);
    expect(h.hasField("frameStrokeEndArrowhead")).toBe(true);
  });
});
