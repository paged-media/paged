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

// Color (paged.color), the Fill and stroke picker's Color tab: the Fill
// and Tint fields on the selection, the mixer (channels per space, hex,
// tint; Apply and Add to Swatches) and the applied colour's readout. Apply
// writes to the colour destination: with nothing selected that is the
// document's default fill once New object default is pressed (W2.5,
// amended by Direct Layout 19.01). The Harmony and Gradients tabs have
// their own tests (color-harmony, color-gradients,
// color-gradient-definition). The mixer's sliders are browser work; the
// typed fields are asserted here.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { PAINT_TARGET } from "@paged-media/shell";

import { ColorPanel, mixerToPaint } from "../../src/panels/color/color-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const mount = () =>
  mountPanel(ColorPanel, { id: "paged.color", scene: richScene });

const panel = (h: H) => h.root.querySelector("[data-color-panel]")!;
const channelInputs = (h: H) => [
  ...h.root.querySelectorAll<HTMLInputElement>("[data-mixer-channel] input"),
];
const rectAddress = (h: H) => `rectangle:${String(h.scene.rect.id)}`;

/** The swatches the engine holds, newest last. */
const swatchIds = async (h: H) =>
  ((await h.client.collection("swatches")) as Array<{ selfId: string }>).map(
    (s) => s.selfId,
  );

describe("Color panel: states", () => {
  test("nothing selected: the picker writes nowhere and says why; New object default makes the document default fill its target", async () => {
    covers("panel:paged.color");
    const h = await mount();
    expect(panel(h).getAttribute("data-target")).toBe("none");
    expect(
      h.root.querySelector("[data-color-destination-blocked]"),
    ).not.toBeNull();
    expect(
      h.root.querySelector<HTMLButtonElement>("[data-mixer-apply]")?.disabled ??
        true,
    ).toBe(true);
    await h.click(h.root.querySelector('[data-color-destination="default"]')!);
    expect(panel(h).getAttribute("data-target")).toBe("document-default");
    expect(h.root.querySelector("[data-color-destination-blocked]")).toBeNull();
    expect(
      (h.field("frameFillColor").querySelector("select") as HTMLSelectElement)
        .disabled,
    ).toBe(true);
  });

  test("a frame selected: the panel targets the selection", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(panel(h).getAttribute("data-target")).toBe("selection");
    expect(h.root.querySelector("[data-color-destination-blocked]")).toBeNull();
  });

  test("the mixer starts on CMYK process black, four channels, the preview resolved by the engine", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await settleTimers(h);
    expect(
      h.root
        .querySelector('[data-mixer-space="CMYK"]')
        ?.getAttribute("data-active"),
    ).toBe("true");
    expect(channelInputs(h).map((i) => i.value)).toEqual([
      "0",
      "0",
      "0",
      "100",
    ]);
    expect(h.sent("requestColorCompute").length).toBeGreaterThan(0);
    expect(
      h.root.querySelector<HTMLInputElement>("[data-mixer-hex]")!.value,
    ).not.toBe("808080");
  });
});

describe("Color panel: controls", () => {
  test("Fill: picking a swatch sets the selection's fill and the readout follows", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.choose("frameFillColor", h.scene.red);
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: rectAddress(h),
          path: "frameFillColor",
          value: { type: "colorRef", value: h.scene.red },
        },
      },
    ] as never);
    expect(await h.get(rectAddress(h), "frameFillColor")).toEqual({
      type: "colorRef",
      value: h.scene.red,
    });
    const preview = h.root.querySelector("[data-color-preview]");
    expect(preview?.textContent).toContain("Red");
    expect(preview?.querySelector("[data-color-cmyk]")?.textContent).toBe(
      "0% / 100% / 100% / 0%",
    );
  });

  test("Tint: typing 40 writes frameFillTint 40", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.typeInto("frameFillTint", "40");
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { address: string; path: string; value: { value: number } };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0].args).toMatchObject({
      address: rectAddress(h),
      path: "frameFillTint",
    });
    expect(sent[0].args.value.value).toBe(40);
    expect(
      (await h.get(rectAddress(h), "frameFillTint")) as { value: number },
    ).toMatchObject({ value: 40 });
  });

  test("Apply with a frame selected: an unnamed swatch from the channels, applied as the fill", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.typeInto(channelInputs(h)[0], "60");
    const from = h.mark();
    await h.click(h.root.querySelector("[data-mixer-apply]")!);
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: Record<string, unknown>;
    }>;
    expect(sent[0]).toEqual({
      op: "createSwatch",
      args: {
        spec: {
          selfId: null,
          name: null,
          space: "CMYK",
          value: [60, 0, 0, 100],
          model: "Process",
          alternateSpace: null,
          alternateValue: [],
          tint: null,
          alpha: null,
        },
      },
    });
    const created = (await swatchIds(h)).at(-1)!;
    expect(sent[1]).toEqual({
      op: "set",
      args: {
        address: rectAddress(h),
        path: "frameFillColor",
        value: { type: "colorRef", value: created },
      },
    });
    expect(await h.get(rectAddress(h), "frameFillColor")).toEqual({
      type: "colorRef",
      value: created,
    });
  });

  test("Apply with nothing selected and New object default pressed: the new swatch becomes the document default fill", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.click(h.root.querySelector('[data-color-destination="default"]')!);
    await h.typeInto(channelInputs(h)[1], "30");
    const from = h.mark();
    await h.click(h.root.querySelector("[data-mixer-apply]")!);
    const created = (await swatchIds(h)).at(-1)!;
    expect(
      (h.mutations(from) as unknown as Array<{ op: string }>).map((m) => m.op),
    ).toContain("createSwatch");
    expect((await h.client.documentMeta()).defaultFillColor).toBe(created);
    expect(h.root.querySelector("[data-color-preview]")).not.toBeNull();
  });

  test("+ Add to Swatches names the mixed colour New swatch and adds it", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.typeInto(channelInputs(h)[2], "80");
    const before = (await swatchIds(h)).length;
    const from = h.mark();
    await h.click(h.root.querySelector("[data-mixer-add-swatch]")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "createSwatch",
        args: {
          spec: {
            selfId: null,
            name: "New swatch",
            space: "CMYK",
            value: [0, 0, 80, 100],
            model: "Process",
            alternateSpace: null,
            alternateValue: [],
            tint: null,
            alpha: null,
          },
        },
      },
    ] as never);
    expect((await swatchIds(h)).length).toBe(before + 1);
  });

  test("the space tabs show that space's channels: RGB has three", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.click(h.root.querySelector('[data-mixer-space="RGB"]')!);
    expect(channelInputs(h)).toHaveLength(3);
    await h.click(h.root.querySelector('[data-mixer-space="Gray"]')!);
    expect(channelInputs(h)).toHaveLength(1);
  });

  test("DL-19.01 — CMYK, then RGB, then CMYK again, then the headline deselected: all four percentages survive, and the next text frame's text is still Black", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await settleTimers(h);
    const defaultsBefore = await h.get("doc", "defaultFillColor");
    const headlineBefore = await h.get(
      `storyRange:${h.scene.storyId}@0..8`,
      "characterFillColor",
    );
    await h.selectText(h.scene.storyId, 0, 8);
    await settleTimers(h);
    const values = ["12", "34", "56", "7"];
    for (const [i, v] of values.entries()) {
      await h.typeInto(channelInputs(h)[i]!, v);
      await settleTimers(h);
    }
    expect(channelInputs(h).map((i) => i.value)).toEqual(values);
    await h.click(h.root.querySelector('[data-mixer-space="RGB"]')!);
    await settleTimers(h);
    expect(channelInputs(h)).toHaveLength(3);
    await h.click(h.root.querySelector('[data-mixer-space="CMYK"]')!);
    await settleTimers(h);
    expect(channelInputs(h).map((i) => i.value)).toEqual(values);
    await h.leaveText();
    await h.select([]);
    await settleTimers(h);
    expect(channelInputs(h).map((i) => i.value)).toEqual(values);
    expect(await h.get("doc", "defaultFillColor")).toEqual(defaultsBefore);
    // The next text frame: its text takes Black, not the mix.
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [300, 420, 420, 480] },
    } as never);
    const stories = (await h.client.collection("stories")) as Array<{
      selfId: string;
    }>;
    const story = stories[stories.length - 1]!.selfId;
    await h.mutate({
      op: "insertText",
      args: { storyId: story, offset: 0, text: "Next" },
    } as never);
    // Its text carries no colour of its own, as the untouched headline
    // carries none: both read the black they are set in (engine ADR 206,
    // amendment 2026-12-29); the mix was never written anywhere.
    const fill = await h.get(`storyRange:${story}@0..4`, "characterFillColor");
    expect(fill).toEqual({ type: "colorRef", value: "Color/Black" });
    expect(fill).toEqual(headlineBefore);
  });

  test("hex: typing ff0000 makes the mixed colour RGB red, and Add to Swatches carries it", async () => {
    covers("panel:paged.color");
    const h = await mount();
    // The hex field is keyed by the computed colour, so it is replaced
    // when the mixer's debounced preview answers: let that land first, or
    // the typing goes into a field that is no longer on screen.
    await settleTimers(h);
    const hex = h.root.querySelector<HTMLInputElement>("[data-mixer-hex]")!;
    await h.typeInto(hex, "ff0000");
    await settleTimers(h);
    const from = h.mark();
    await h.click(h.root.querySelector("[data-mixer-add-swatch]")!);
    const sent = h.mutations(from) as unknown as Array<{
      args: { spec: { space: string; value: number[] } };
    }>;
    expect(sent[0].args.spec.space).toBe("RGB");
    expect(sent[0].args.spec.value).toEqual([255, 0, 0]);
  });
});

describe("Color panel: the paint target (WP7.2)", () => {
  test("while a tool offers a paint target, Apply hands it the mixed colour and writes no fill", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.select([h.scene.rect]);
    const applied: unknown[] = [];
    await h.act(() =>
      h.scope.get(PAINT_TARGET).set({
        owner: "paged.tool.mesh",
        label: "2 mesh points",
        apply: async (color) => {
          applied.push(color);
          return true;
        },
      }),
    );
    expect(panel(h).getAttribute("data-target")).toBe("paint-target");
    expect(
      h.root.querySelector('[data-paint-target="paged.tool.mesh"]')
        ?.textContent,
    ).toBe("Apply colors the selection: 2 mesh points.");
    await h.typeInto(channelInputs(h)[0], "60");
    const from = h.mark();
    await h.click(h.root.querySelector("[data-mixer-apply]")!);
    expect(applied).toEqual([{ space: "CMYK", value: [60, 0, 0, 100] }]);
    expect(h.mutations(from)).toEqual([]);

    // The tool takes the target back: Apply writes the fill again.
    await h.act(() => h.scope.get(PAINT_TARGET).clear("paged.tool.mesh"));
    expect(panel(h).getAttribute("data-target")).toBe("selection");
    expect(h.root.querySelector("[data-paint-target]")).toBeNull();
  });

  test("a tint folds into the ink channels of the colour handed over", () => {
    expect(
      mixerToPaint({ space: "CMYK", value: [0, 100, 50, 0], tint: 50 }),
    ).toEqual({ space: "CMYK", value: [0, 50, 25, 0] });
    expect(
      mixerToPaint({ space: "RGB", value: [10, 20, 30], tint: 50 }),
    ).toEqual({ space: "RGB", value: [10, 20, 30] });
  });
});
