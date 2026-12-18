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

// Direct Layout 11.28, "Harmony wheel": each handle of the harmony is a
// named field with its hex and RGB values, a hex typed in the base moves
// the harmony as it is typed, the count of new swatches shows before
// anything is added, and Add colors is one undo step that adds only the
// colours not yet swatches.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { ColorPanel } from "../../src/panels/color/color-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { foldScene, type FoldScene } from "./support/fold-shadow";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

type H = PanelHarness<FoldScene>;

const q = <T extends HTMLElement = HTMLElement>(h: H, sel: string) =>
  h.root.querySelector<T>(sel);

const rows = (h: H) =>
  [...h.root.querySelectorAll<HTMLElement>("[data-harmony-point]")].map(
    (p) => ({
      name: p.querySelector("[data-harmony-point-name]")?.textContent,
      hex: p.getAttribute("data-harmony-hex"),
      rgb: p.querySelector("[data-harmony-rgb]")?.textContent,
    }),
  );

const swatches = async (h: H) =>
  (
    (await h.client.collection("swatches")) as Array<{
      selfId: string;
      name: string;
    }>
  ).map((s) => `${s.selfId} ${s.name}`);

describe("Harmony wheel (Direct Layout 11.28)", () => {
  test("DL-11.28 — base #D9441A, complementary: the opposite is #1AAFD9 with both RGB values named, the two new swatches are counted before adding, and one Undo removes only those two", async () => {
    covers("panel:paged.color");
    const h = (await mountPanel(ColorPanel, {
      id: "paged.color",
      scene: foldScene,
    })) as H;
    await h.selectText(h.scene.headlineStory, 0, h.scene.headlineEnd);
    await settleTimers(h);
    q(h, '[data-color-picker-tab-button="color"]')!.focus();
    await h.user.keyboard("{ArrowRight}");
    await settleTimers(h);
    await settleTimers(h);
    expect(q(h, '[data-harmony-tab="ready"]')).not.toBeNull();
    const fill = async () =>
      h.get(
        `storyRange:${h.scene.headlineStory}@0..${h.scene.headlineEnd}`,
        "characterFillColor",
      );
    const fillBefore = await fill();
    const before = await swatches(h);
    const from = h.mark();

    // The base, typed: the harmony follows before Enter.
    await h.choose(q(h, "[data-harmony-rule]")!, "complementary");
    const base = q<HTMLInputElement>(h, "[data-harmony-base]")!;
    await h.user.clear(base);
    await h.user.type(base, "#D9441A");
    await settleTimers(h);
    expect(rows(h)).toEqual([
      { name: "Base color", hex: "#D9441A", rgb: "R 217 G 68 B 26" },
      { name: "Opposite", hex: "#1AAFD9", rgb: "R 26 G 175 B 217" },
    ]);
    // Each handle is reachable by its name: the arrow keys reach the
    // opposite, which says its name, hex and RGB values.
    q(h, '[data-harmony-point="0"]')!.focus();
    await h.user.keyboard("{ArrowDown}");
    await settleTimers(h);
    const opposite = q(h, '[data-harmony-point="1"]')!;
    expect(opposite.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(opposite);
    expect(opposite.getAttribute("aria-label")).toBe(
      "Opposite: #1AAFD9, R 26 G 175 B 217, color 2 of 2",
    );

    // The count, before anything is added.
    expect(
      q(h, "[data-harmony-new-count]")?.getAttribute("data-harmony-new-count"),
    ).toBe("2");
    expect(q(h, "[data-harmony-new]")?.textContent).toBe("2 RGB colors");
    const add = q<HTMLButtonElement>(h, '[data-action="harmony-add"]')!;
    expect(add.textContent).toBe("Add 2 colors");
    expect(h.mutations(from)).toEqual([]);
    expect(await swatches(h)).toEqual(before);

    // Add the pair: two swatches, one undo step.
    const undoBefore = (await h.client.undoLog()).undoLen;
    await h.click(add);
    await settleTimers(h);
    const after = await swatches(h);
    expect(after.length).toBe(before.length + 2);
    expect(
      after
        .filter((s) => !before.includes(s))
        .map((s) => s.split(" ")[1])
        .sort(),
    ).toEqual(["#1AAFD9", "#D9441A"]);
    expect((await h.client.undoLog()).undoLen).toBe(undoBefore + 1);
    expect(q(h, "[data-harmony-new]")?.textContent).toBe(
      "None: all are swatches",
    );
    expect(
      q<HTMLButtonElement>(h, '[data-action="harmony-add"]')!.disabled,
    ).toBe(true);
    expect(await fill()).toEqual(fillBefore);

    // One Undo: exactly the swatches there were, the text's fill as it was.
    await h.act(() => h.client.undo());
    await settleTimers(h);
    expect(await swatches(h)).toEqual(before);
    expect(await fill()).toEqual(fillBefore);
    expect(q(h, "[data-harmony-new]")?.textContent).toBe("2 RGB colors");
  });
});
