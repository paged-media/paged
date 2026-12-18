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

// Shared controls against the engine: a checkbox over several objects that
// disagree shows Mixed and one press sets all of them, in one undo step
// (Direct Layout 11.07); a slider and its number are one draft, a drag one
// undo step (11.20).

import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { Mutation } from "@paged-media/client";
import { PropertyField } from "@paged-media/shell";

import {
  apply,
  richScene,
  type RichScene,
  type SceneContext,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, bool, len, set } from "./support/frames";

afterEach(unmountAll);

/** Three text frames, each with its own story; their story ranges. */
async function threeStories(
  { client, handle }: SceneContext,
  hyphenate: readonly boolean[],
): Promise<{ ranges: string[] }> {
  const ranges: string[] = [];
  for (const [i, text] of ["Alpha", "Beta", "Gamma"].entries()) {
    const top = 300 + i * 80;
    await apply(client, {
      op: "insertTextFrame",
      args: { pageId: handle.pageIds[0], bounds: [top, 72, top + 60, 300] },
    } as Mutation);
    const stories = (await client.collection("stories")) as Array<{
      selfId: string;
    }>;
    const storyId = stories[stories.length - 1]!.selfId;
    await apply(client, {
      op: "insertText",
      args: { storyId, offset: 0, text },
    } as Mutation);
    const range = `storyRange:${storyId}@0..${text.length}`;
    await apply(client, {
      op: "set",
      args: {
        address: range,
        path: "paragraphHyphenation",
        value: bool(hyphenate[i]!),
      },
    } as unknown as Mutation);
    ranges.push(range);
  }
  return { ranges };
}

type H = PanelHarness<{ ranges: string[] }>;

const undoLen = async (h: PanelHarness<unknown>) =>
  (await h.client.undoLog(0)).undoLen;

describe("DL-11.07 — Checkbox states", () => {
  /** The targets the panel shows: set by the scene, before the mount. */
  let targets: readonly string[] = [];
  function Hyphenate() {
    return (
      <PropertyField
        path="paragraphHyphenation"
        label="Hyphenate"
        style="checkbox"
        targets={targets}
      />
    );
  }
  const mount = () =>
    mountPanel(Hyphenate, {
      id: "test.hyphenate",
      scene: async (ctx) => {
        const scene = await threeStories(ctx, [true, true, false]);
        targets = scene.ranges;
        return scene;
      },
    });
  const values = (h: H) =>
    Promise.all(
      h.scene.ranges.map(async (r) => {
        const v = (await h.get(r, "paragraphHyphenation")) as {
          value: boolean;
        };
        return v.value;
      }),
    );

  test("DL-11.07 — two of three frames hyphenate: the box reads Mixed; Space turns all three on in one undo step, and undo restores two on and one off", async () => {
    const h = await mount();
    await h.settle();
    const box = h.root.querySelector<HTMLInputElement>(
      '[data-property-field="paragraphHyphenation"] input[type=checkbox]',
    )!;
    expect(box.indeterminate).toBe(true);
    expect(box.getAttribute("aria-checked")).toBe("mixed");
    expect(
      document.getElementById(box.getAttribute("aria-describedby")!)!
        .textContent,
    ).toBe("Mixed: 2 of 3 on");
    // The whole label is the hit target: it holds the box.
    expect(box.closest("label")!.textContent).toBe("Hyphenate");

    // Which is which, on request.
    await h.click(h.root.querySelector("[data-kit-checkbox-differences]")!);
    expect(
      [
        ...h.root.querySelectorAll("[data-kit-checkbox-difference-list] li"),
      ].map((li) => li.textContent),
    ).toEqual(["Object 1: On", "Object 2: On", "Object 3: Off"]);

    const before = await undoLen(h);
    const from = h.mark();
    box.focus();
    await h.user.keyboard(" ");
    await h.settle();
    expect(await values(h)).toEqual([true, true, true]);
    expect(h.mutations(from)).toHaveLength(1);
    expect(await undoLen(h)).toBe(before + 1);
    expect(box.indeterminate).toBe(false);
    expect(box.checked).toBe(true);

    await h.act(() => h.client.undo());
    await h.settle();
    expect(await values(h)).toEqual([true, true, false]);
    expect(box.getAttribute("aria-checked")).toBe("mixed");
  });
});

describe("DL-11.20 — Linked slider and value", () => {
  function ShadowOpacity() {
    return (
      <PropertyField
        path="frameDropShadowOpacity"
        label="Shadow opacity"
        style="slider"
      />
    );
  }

  test("DL-11.20 — 42 % typed, then a drag to 68 %: one undo puts the thumb, the number and the shadow back at 42 %, and the frame's opacity never moves", async () => {
    const h = (await mountPanel(ShadowOpacity, {
      id: "test.shadow",
      scene: richScene,
    })) as unknown as PanelHarness<RichScene>;
    const frame = addr(h.scene.rect);
    await h.mutate(set(frame, "frameDropShadow", bool(true)) as never);
    await h.mutate(set(frame, "frameOpacity", len(90)) as never);
    await h.select([h.scene.rect]);
    await h.settle();
    const field = h.field("frameDropShadowOpacity");
    const thumb = field.querySelector<HTMLInputElement>("[data-slider-thumb]")!;
    const number = field.querySelector<HTMLInputElement>(
      'input[role="spinbutton"]',
    )!;
    // Both carry the property's name; the slider says its unit.
    expect(thumb.getAttribute("aria-label")).toBe("Shadow opacity");
    expect(number.getAttribute("aria-label")).toBe("Shadow opacity");
    const shadow = async () =>
      ((await h.get(frame, "frameDropShadowOpacity")) as { value: number })
        .value;

    await h.typeInto(number, "42");
    expect(await shadow()).toBe(42);
    expect(thumb.value).toBe("42");
    expect(thumb.getAttribute("aria-valuetext")).toBe("42 %");
    const before = await undoLen(h);

    // A drag: the thumb moves through 55 and 61 to 68 and is let go.
    const from = h.mark();
    await h.act(() => {
      for (const v of ["55", "61", "68"])
        fireEvent.change(thumb, { target: { value: v } });
    });
    expect(number.value).toBe("68 %");
    await h.act(() => {
      fireEvent.pointerUp(thumb);
    });
    await h.settle();
    expect(await shadow()).toBe(68);
    expect(number.value).toBe("68 %");
    expect(thumb.value).toBe("68");
    expect(await undoLen(h)).toBe(before + 1);
    // Every write of the drag carried its one coalesce key; none went out
    // on its own.
    expect(h.mutations(from)).toEqual([]);
    const keys = new Set(
      h
        .sent("mutateCoalesced", from)
        .map((m) => (m.payload as { coalesce: string }).coalesce),
    );
    expect(keys.size).toBe(1);

    await h.act(() => h.client.undo());
    await h.settle();
    expect(await shadow()).toBe(42);
    expect(thumb.value).toBe("42");
    expect(number.value).toBe("42 %");
    expect(await h.get(frame, "frameOpacity")).toEqual(len(90));
  });

  test("DL-11.20 — Escape during a drag puts the thumb and the number back and leaves no undo step", async () => {
    const h = (await mountPanel(ShadowOpacity, {
      id: "test.shadow",
      scene: richScene,
    })) as unknown as PanelHarness<RichScene>;
    const frame = addr(h.scene.rect);
    await h.mutate(set(frame, "frameDropShadow", bool(true)) as never);
    await h.mutate(set(frame, "frameDropShadowOpacity", len(42)) as never);
    await h.select([h.scene.rect]);
    await h.settle();
    const field = h.field("frameDropShadowOpacity");
    const thumb = field.querySelector<HTMLInputElement>("[data-slider-thumb]")!;
    const before = await undoLen(h);
    await h.act(() => {
      fireEvent.change(thumb, { target: { value: "75" } });
    });
    await h.act(() => {
      fireEvent.keyDown(thumb, { key: "Escape" });
    });
    await h.settle();
    expect(thumb.value).toBe("42");
    expect(
      ((await h.get(frame, "frameDropShadowOpacity")) as { value: number })
        .value,
    ).toBe(42);
    expect(await undoLen(h)).toBe(before);
  });
});
