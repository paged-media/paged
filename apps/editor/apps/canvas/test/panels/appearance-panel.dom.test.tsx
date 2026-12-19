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

// Editor ADR 309 — Appearance (paged.appearance): the selection's stroke,
// fill, the object's effect stack and its opacity as one list; a paint row
// opens to its own target's stack. Editor ADR 312 — every fill and stroke
// of the item's native appearance (engine ADR 1043) is a row, front-most
// first, and each gesture is one `frameAppearance` write.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import {
  APPEARANCE_SECTIONS,
  AppearancePanel,
} from "../../src/panels/appearance/appearance-panel";
import { layersOf } from "../../src/panels/appearance/appearance-layers";
import { shapesScene, type ShapesScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, len } from "./support/frames";

afterEach(unmountAll);

type H = PanelHarness<ShapesScene>;

const mount = () =>
  mountPanel(AppearancePanel, { id: "paged.appearance", scene: shapesScene });

const sections = (h: H) =>
  [...h.root.querySelectorAll("[data-appearance-section]")].map((s) =>
    s.getAttribute("data-appearance-section"),
  );

const layerKinds = (v: unknown) => (layersOf(v) ?? []).map((l) => l.kind);

const action = (h: H, hook: string, scope = "") =>
  h.root.querySelector<HTMLButtonElement>(
    `${scope} [data-appearance-action="${hook}"]`.trim(),
  )!;

const kinds = (v: unknown) =>
  (
    (v as { value?: { entries?: Array<{ kind: string }> } })?.value?.entries ??
    []
  ).map((e) => e.kind);

describe("Appearance panel", () => {
  test("nothing selected: it says so", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    expect(
      h.root.querySelector('[data-appearance-panel="empty"]'),
    ).not.toBeNull();
  });

  test("a rectangle: stroke, fill, effects and opacity, in that order", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(APPEARANCE_SECTIONS.map((s) => s.id)).toEqual([
      "paint",
      "effects",
      "opacity",
    ]);
    expect(sections(h)).toEqual(["stroke", "fill", "effects", "opacity"]);
  });

  test("the effects row is the object stack: an effect added there lands in the engine", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    const add = h.root.querySelector<HTMLSelectElement>(
      '[data-appearance-section="effects"] select[data-effect-stack-add]',
    )!;
    const groups = [...add.querySelectorAll("optgroup")].map((g) =>
      g.getAttribute("data-effect-category"),
    );
    expect(groups).toContain("stylize");
    expect(groups).toContain("blur");
    const from = h.mark();
    await h.choose(add, "gaussianBlur");
    expect(h.mutations(from)).toHaveLength(1);
    expect(kinds(await h.get(addr(h.scene.rect), "frameEffectStack"))).toEqual([
      "gaussianBlur",
    ]);
  });

  test("a paint row opens to its own target's stack (InDesign's effects only)", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(
      h.root.querySelector('[data-appearance-target-toggle="fill"]')!,
    );
    const add = h.root.querySelector<HTMLSelectElement>(
      '[data-appearance-target-stack="fill"] select[data-effect-stack-add]',
    )!;
    const offered = [...add.options].map((o) => o.value).filter(Boolean);
    expect(offered).toContain("innerGlow");
    expect(offered).not.toContain("gaussianBlur");
    await h.choose(add, "innerGlow");
    expect(
      kinds(await h.get(addr(h.scene.rect), "frameFillEffectStack")),
    ).toEqual(["innerGlow"]);
  });

  test("opacity and stroke weight write the selection", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.typeInto(
      h.root.querySelector<HTMLInputElement>(
        '[data-appearance-section="opacity"] input',
      )!,
      "70",
    );
    expect(await h.get(addr(h.scene.rect), "frameOpacity")).toEqual(len(70));
    await h.typeInto(
      h.root.querySelector<HTMLInputElement>('input[aria-label="Weight"]')!,
      "4",
    );
    expect(await h.get(addr(h.scene.rect), "frameStrokeWeight")).toEqual(
      len(4),
    );
  });

  test("Add new fill: one write puts a fill above the frame's own fill, and it is a row [frames-paths.native-appearance]", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.click(action(h, "add-fill", "[data-appearance-actions]"));
    expect(h.mutations(from)).toHaveLength(1);
    const v = await h.get(addr(h.scene.rect), "frameAppearance");
    expect(layerKinds(v)).toEqual(["frameFill", "fill", "frameStroke"]);
    const added = layersOf(v)![1]!;
    expect(added.enabled).not.toBe(false);
    expect(typeof added.color).toBe("string");
    await h.settle();
    // Front-most first: the frame's stroke, the new fill, the frame's fill.
    expect(sections(h)).toEqual([
      "stroke",
      "layer",
      "fill",
      "effects",
      "opacity",
    ]);
    const row = h.root.querySelector('[data-appearance-section="layer"]')!;
    expect(row.getAttribute("data-appearance-kind")).toBe("fill");
    expect(row.getAttribute("data-appearance-layer")).toBe("1");
  });

  test("Add new stroke goes above the frame's stroke, with a weight", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(action(h, "add-stroke", "[data-appearance-actions]"));
    const layers = layersOf(
      await h.get(addr(h.scene.rect), "frameAppearance"),
    )!;
    expect(layers.map((l) => l.kind)).toEqual([
      "frameFill",
      "frameStroke",
      "stroke",
    ]);
    expect(layers[2]!.weight).toBeGreaterThan(0);
    await h.settle();
    expect(sections(h).slice(0, 3)).toEqual(["layer", "stroke", "fill"]);
  });

  test("a layer's opacity, switch, move and delete are each one write; the own paint cannot be deleted", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(action(h, "add-fill", "[data-appearance-actions]"));
    await h.settle();
    const layer = '[data-appearance-section="layer"]';
    // The placeholders' delete is off.
    expect(
      action(h, "remove", '[data-appearance-section="fill"]').disabled,
    ).toBe(true);
    expect(
      action(h, "remove", '[data-appearance-section="stroke"]').disabled,
    ).toBe(true);

    let from = h.mark();
    await h.typeInto(
      h.root.querySelector<HTMLInputElement>(
        `${layer} input[aria-label="Opacity"]`,
      )!,
      "40",
    );
    expect(h.mutations(from)).toHaveLength(1);
    expect(
      layersOf(await h.get(addr(h.scene.rect), "frameAppearance"))![1]!
        .opacityPct,
    ).toBe(40);

    from = h.mark();
    await h.click(action(h, "toggle", layer));
    expect(h.mutations(from)).toHaveLength(1);
    expect(
      layersOf(await h.get(addr(h.scene.rect), "frameAppearance"))![1]!.enabled,
    ).toBe(false);
    await h.settle();

    // Up: towards the front, above the frame's stroke.
    await h.click(action(h, "up", layer));
    expect(
      layerKinds(await h.get(addr(h.scene.rect), "frameAppearance")),
    ).toEqual(["frameFill", "frameStroke", "fill"]);
    await h.settle();
    expect(sections(h).slice(0, 3)).toEqual(["layer", "stroke", "fill"]);

    from = h.mark();
    await h.click(action(h, "remove", layer));
    expect(h.mutations(from)).toHaveLength(1);
    // Placeholders alone in the implied order are stored as empty.
    expect(
      layerKinds(await h.get(addr(h.scene.rect), "frameAppearance")),
    ).toEqual([]);
  });

  test("a typed opacity and a click on the same layer's switch both count, read back in between or not", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(action(h, "add-fill", "[data-appearance-actions]"));
    const layer = '[data-appearance-section="layer"]';
    const own = async () =>
      layersOf(await h.get(addr(h.scene.rect), "frameAppearance"))!;

    // No awaiting in between: leaving the field writes the opacity, and the
    // click lands before that write is read back.
    const opacity = h.root.querySelector<HTMLInputElement>(
      `${layer} input[aria-label="Opacity"]`,
    )!;
    fireEvent.focus(opacity);
    fireEvent.change(opacity, { target: { value: "40" } });
    fireEvent.keyDown(opacity, { key: "Enter" });
    fireEvent.click(action(h, "toggle", layer));
    await h.settle();
    expect((await own())[1]).toMatchObject({
      kind: "fill",
      opacityPct: 40,
      enabled: false,
    });

    // Two moves one right after the other: the second one moves the layer
    // where the first has put it. Each is one undo step.
    fireEvent.click(action(h, "down", layer));
    expect(sections(h).slice(0, 3)).toEqual(["stroke", "fill", "layer"]);
    fireEvent.click(action(h, "up", layer));
    fireEvent.click(action(h, "up", layer));
    await h.settle();
    expect((await own()).map((l) => l.kind)).toEqual([
      "frameFill",
      "frameStroke",
      "fill",
    ]);
    await h.act(() => h.client.undo());
    expect((await own()).map((l) => l.kind)).toEqual([
      "frameFill",
      "fill",
      "frameStroke",
    ]);
    expect(sections(h).slice(0, 3)).toEqual(["stroke", "layer", "fill"]);
  });

  test("the frame's own fill moves above its stroke; Clear appearance restores the item", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(action(h, "up", '[data-appearance-section="fill"]'));
    expect(
      layerKinds(await h.get(addr(h.scene.rect), "frameAppearance")),
    ).toEqual(["frameStroke", "frameFill"]);
    await h.settle();
    expect(sections(h).slice(0, 2)).toEqual(["fill", "stroke"]);
    await h.click(action(h, "clear", "[data-appearance-actions]"));
    expect(
      layerKinds(await h.get(addr(h.scene.rect), "frameAppearance")),
    ).toEqual([]);
    await h.settle();
    expect(sections(h).slice(0, 2)).toEqual(["stroke", "fill"]);
  });
});

describe("DL-18.03 — Appearance: rows selected and moved by keyboard", () => {
  test("DL-18.03 — Change the second stroke to 80% opacity, move it up by keyboard and undo once: its original position and 80% opacity return while the paper stroke remains unchanged", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    const rect = h.scene.rect;
    // The frame's own stroke is paper, half a point.
    await h.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "setElementProperty",
            args: {
              elementId: rect,
              path: "frameStrokeColor",
              value: { type: "colorRef", value: "Color/Paper" },
            },
          },
          {
            op: "setElementProperty",
            args: {
              elementId: rect,
              path: "frameStrokeWeight",
              value: len(0.5),
            },
          },
        ],
      },
    } as never);
    await h.select([rect]);
    // A second stroke, under the paper one.
    await h.click(action(h, "add-stroke", "[data-appearance-actions]"));
    await h.settle();
    await h.click(action(h, "down", '[data-appearance-row="2"]'));
    await h.settle();
    const read = async () =>
      layersOf(await h.get(addr(rect), "frameAppearance"))!;
    expect((await read()).map((l) => l.kind)).toEqual([
      "frameFill",
      "stroke",
      "frameStroke",
    ]);
    const paper = {
      color: await h.get(addr(rect), "frameStrokeColor"),
      weight: await h.get(addr(rect), "frameStrokeWeight"),
    };
    // The second stroke (second from the front) to 80 %.
    let from = h.mark();
    await h.typeInto(
      h.root.querySelector<HTMLInputElement>(
        '[data-appearance-row="1"] input[aria-label="Opacity"]',
      )!,
      "80",
    );
    expect(h.mutations(from)).toHaveLength(1);
    expect(
      h.root
        .querySelector('[data-appearance-row="1"]')!
        .getAttribute("aria-selected"),
    ).toBe("true");
    // Up by keyboard: one write, and focus stays on the moved layer.
    from = h.mark();
    await h.act(() =>
      h.root.querySelector<HTMLElement>('[data-appearance-row="1"]')!.focus(),
    );
    await h.user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await h.settle();
    expect(h.mutations(from)).toHaveLength(1);
    let layers = await read();
    expect(layers.map((l) => l.kind)).toEqual([
      "frameFill",
      "frameStroke",
      "stroke",
    ]);
    expect(layers[2]!.opacityPct).toBe(80);
    expect(document.activeElement?.getAttribute("data-appearance-row")).toBe(
      "2",
    );
    // One undo: back to second place, still at 80 %.
    await h.act(() => h.client.undo());
    await h.settle();
    layers = await read();
    expect(layers.map((l) => l.kind)).toEqual([
      "frameFill",
      "stroke",
      "frameStroke",
    ]);
    expect(layers[1]!.opacityPct).toBe(80);
    // The paper stroke as it was.
    expect(await h.get(addr(rect), "frameStrokeColor")).toEqual(paper.color);
    expect(await h.get(addr(rect), "frameStrokeWeight")).toEqual(paper.weight);
  });

  test("Move up on a row keeps focus on the moved layer's Move up", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(action(h, "add-fill", "[data-appearance-actions]"));
    await h.settle();
    // [frameFill, fill, frameStroke]: the frame's fill one place up.
    await h.click(action(h, "up", '[data-appearance-row="0"]'));
    await h.settle();
    expect(
      layerKinds(await h.get(addr(h.scene.rect), "frameAppearance")),
    ).toEqual(["fill", "frameFill", "frameStroke"]);
    expect(document.activeElement?.getAttribute("data-appearance-action")).toBe(
      "up",
    );
    expect(
      document.activeElement
        ?.closest("[data-appearance-row]")
        ?.getAttribute("data-appearance-row"),
    ).toBe("1");
  });

  test("the panel leads with the target and its transparency", async () => {
    covers("panel:paged.appearance");
    const h = await mount();
    await h.select([h.scene.rect]);
    const head = h.root.querySelector("[data-appearance-target]")!;
    expect(
      head.querySelector<HTMLSelectElement>("[data-target-select]")!.value,
    ).toBe("object");
    expect(
      head.querySelector('[data-appearance-transparency="object"]')!
        .textContent,
    ).toBe("Normal 100%");
  });
});
