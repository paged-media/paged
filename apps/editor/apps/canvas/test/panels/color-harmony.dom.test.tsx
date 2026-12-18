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

// Color ▸ Harmony (paged.color, Direct Layout 19.05; was the Color wheel
// panel, paged.color-wheel): the destination's colour as the base, the
// harmony points as one radio group the arrow keys move in, a preview of
// the one selected colour, and Copy hex, Apply and Save harmony as separate
// actions. Saving a name twice offers the swatches already in the document
// instead of duplicating them. Hover previews are browser work.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { harmonyOf, hexToRgb, rgbToHex } from "@paged-media/helpers";

import { ColorPanel } from "../../src/panels/color/color-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { foldScene, type FoldScene } from "./support/fold-shadow";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

type H = PanelHarness<FoldScene>;

const q = <T extends HTMLElement = HTMLElement>(h: H, sel: string) =>
  h.root.querySelector<T>(sel);

const mount = () =>
  mountPanel(ColorPanel, { id: "paged.color", scene: foldScene });

const points = (h: H) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-harmony-point]")].map((p) =>
    p.getAttribute("data-harmony-hex"),
  );
const checked = (h: H) =>
  q(h, '[data-harmony-point][aria-checked="true"]')?.getAttribute(
    "data-harmony-point",
  );
const active = () => document.activeElement as HTMLElement | null;

/** The triad of #E43420, as the helpers' rule makes it. */
const TRIAD = harmonyOf(hexToRgb("#E43420")!, "triadic").map((c) =>
  rgbToHex(c).toUpperCase(),
);

async function selectHeadline(h: H) {
  await h.selectText(h.scene.headlineStory, 0, h.scene.headlineEnd);
  await settleTimers(h);
}

/** Open the Harmony tab from the keyboard: the tab row's arrow keys. */
async function openHarmonyByKeyboard(h: H) {
  q(h, '[data-color-picker-tab-button="color"]')!.focus();
  await h.user.keyboard("{ArrowRight}");
  await settleTimers(h);
  await settleTimers(h);
  expect(q(h, '[data-harmony-tab="ready"]')).not.toBeNull();
}

const groups = async (h: H) =>
  (await h.client.collection("colorGroups")) as Array<{
    selfId: string;
    name: string;
    members: string[];
  }>;
const swatchCount = async (h: H) =>
  ((await h.client.collection("swatches")) as unknown[]).length;

describe("Color ▸ Harmony", () => {
  test("the base is the destination's colour: the headline's text fill", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await selectHeadline(h);
    await openHarmonyByKeyboard(h);
    expect(
      q(h, "[data-color-destination-bar]")?.getAttribute(
        "data-color-destination-bar",
      ),
    ).toBe("textFill");
    expect(q<HTMLInputElement>(h, "[data-harmony-base]")!.value).toBe(
      "#E43420",
    );
    expect(q<HTMLSelectElement>(h, "[data-harmony-rule]")!.value).toBe(
      "triadic",
    );
    expect(points(h)).toEqual(TRIAD);
    expect(q(h, "[data-harmony-count]")?.textContent).toBe("3 colors");
  });

  test("a typed base and another rule make another harmony; selecting writes nothing", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openHarmonyByKeyboard(h);
    const from = h.mark();
    await h.typeInto(q<HTMLInputElement>(h, "[data-harmony-base]")!, "#00FF00");
    await h.choose(q(h, "[data-harmony-rule]")!, "complementary");
    expect(points(h)).toEqual(["#00FF00", "#FF00FF"]);
    await h.click(q(h, '[data-harmony-point="1"]')!);
    expect(
      q(h, "[data-harmony-preview]")?.getAttribute("data-harmony-preview"),
    ).toBe("#FF00FF");
    await h.click(q(h, '[data-harmony-variation="0"]')!);
    expect(
      q(h, "[data-harmony-preview]")?.getAttribute("data-harmony-preview"),
    ).not.toBe("#FF00FF");
    expect(h.mutations(from)).toEqual([]);
  });

  test("a base that is not a colour says so and keeps the harmony", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openHarmonyByKeyboard(h);
    const before = points(h);
    await h.typeInto(q<HTMLInputElement>(h, "[data-harmony-base]")!, "red-ish");
    expect(q(h, "[data-harmony-base-error]")).not.toBeNull();
    expect(points(h)).toEqual(before);
  });

  test("Apply paints the destination with the selected colour through a swatch named for its hex, found or created", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await h.select([h.scene.uses[0]!.frame]);
    await openHarmonyByKeyboard(h);
    await h.typeInto(q<HTMLInputElement>(h, "[data-harmony-base]")!, "#E43420");
    await h.click(q(h, '[data-harmony-point="1"]')!);
    const before = await swatchCount(h);
    await h.click(q(h, '[data-action="harmony-apply"]')!);
    await settleTimers(h);
    const fill = (await h.get(h.scene.uses[0]!.address, "frameFillColor")) as {
      value: string;
    };
    expect(fill.value).toBe(`Color/guide-${TRIAD[1]!.slice(1).toLowerCase()}`);
    expect(await swatchCount(h)).toBe(before + 1);
    // Again: the swatch is found, not made twice.
    await h.click(q(h, '[data-action="harmony-apply"]')!);
    await settleTimers(h);
    expect(await swatchCount(h)).toBe(before + 1);
  });

  test("nothing selected: Apply is off with the destination's reason; Copy and Save still work", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openHarmonyByKeyboard(h);
    const apply = q<HTMLButtonElement>(h, '[data-action="harmony-apply"]')!;
    expect(apply.disabled).toBe(true);
    expect(apply.title).toContain("New object default");
    expect(
      q<HTMLButtonElement>(h, '[data-action="harmony-save"]')!.disabled,
    ).toBe(false);
  });

  test("DL-19.05 — the triad made by keyboard and saved as Fold triad twice: the second save offers the existing swatches, the group holds three colors, and the focus returns to the headline's fill", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await selectHeadline(h);
    await openHarmonyByKeyboard(h);
    expect(points(h)).toEqual(TRIAD);

    // Move among the points with the arrow keys: selection previews one
    // colour and writes nothing.
    const from = h.mark();
    q(h, '[data-harmony-point="0"]')!.focus();
    await h.user.keyboard("{ArrowRight}");
    await h.settle();
    expect(checked(h)).toBe("1");
    expect(active()?.getAttribute("data-harmony-point")).toBe("1");
    expect(
      q(h, "[data-harmony-preview]")?.getAttribute("data-harmony-preview"),
    ).toBe(TRIAD[1]);
    await h.user.keyboard("{ArrowRight}{ArrowRight}");
    await h.settle();
    expect(checked(h)).toBe("0");
    await h.user.keyboard("{End}");
    await h.settle();
    expect(checked(h)).toBe("2");
    expect(h.mutations(from)).toEqual([]);

    // Save harmony… from the keyboard, named Fold triad.
    const swatchesBefore = await swatchCount(h);
    q(h, '[data-action="harmony-save"]')!.focus();
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(active()?.hasAttribute("data-harmony-save-name")).toBe(true);
    await h.user.keyboard("Fold triad{Enter}");
    await settleTimers(h);
    let named = (await groups(h)).filter((g) => g.name === "Fold triad");
    expect(named).toHaveLength(1);
    expect(named[0]!.members).toHaveLength(3);
    expect(await swatchCount(h)).toBe(swatchesBefore + 3);
    const members = named[0]!.members;
    expect(active()?.getAttribute("data-color-destination")).toBe("fill");
    expect(
      q(h, "[data-color-destination-bar]")?.getAttribute(
        "data-color-destination-bar",
      ),
    ).toBe("textFill");

    // Again, under the same name: the save offers the swatches and the
    // group the document has, and duplicates nothing.
    q(h, '[data-action="harmony-save"]')!.focus();
    await h.user.keyboard("{Enter}");
    await h.settle();
    await h.user.keyboard("Fold triad{Enter}");
    await settleTimers(h);
    const review = q(h, "[data-harmony-review]")!;
    expect(review.getAttribute("data-harmony-review")).toBe("group");
    expect(review.textContent).toContain("Reuse existing swatches");
    expect(active()?.getAttribute("data-action")).toBe("harmony-reuse");
    await h.user.keyboard("{Enter}");
    await settleTimers(h);
    named = (await groups(h)).filter((g) => g.name === "Fold triad");
    expect(named).toHaveLength(1);
    expect(named[0]!.members).toEqual(members);
    expect(named[0]!.members).toHaveLength(3);
    expect(await swatchCount(h)).toBe(swatchesBefore + 3);
    expect(active()?.getAttribute("data-color-destination")).toBe("fill");
    // The headline's fill is what it was: saving applies nothing.
    expect(
      await h.get(
        `storyRange:${h.scene.headlineStory}@0..${h.scene.headlineEnd}`,
        "characterFillColor",
      ),
    ).toEqual({ type: "colorRef", value: h.scene.signalRed });
  });
});
