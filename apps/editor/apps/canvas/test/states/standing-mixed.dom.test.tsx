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

// The Mixed state (Direct Layout ch32): over several objects whose values
// differ, a field names Mixed and how many values there are; a boolean
// shows the indeterminate mark. An absolute entry unifies the property, a
// relative one keeps the differences, and one undo restores every original.
// Over the real engine, in the control bar's view of a property and the
// inspector's, and in a checkbox.

import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/client";
import { PropertyField } from "@paged-media/shell";

import { apply, richScene, type RichScene } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { addr, bool, len, set } from "../panels/support/frames";

afterEach(unmountAll);

const undoLen = async (h: PanelHarness<unknown>) =>
  (await h.client.undoLog(0)).undoLen;

/** The stroke weight as the control bar and the inspector show it. */
function WeightViews() {
  return (
    <div>
      <div data-test-view="bar">
        <PropertyField
          path="frameStrokeWeight"
          label="Weight"
          chrome={{ variant: "bar" }}
        />
      </div>
      <div data-test-view="inspector">
        <PropertyField path="frameStrokeWeight" label="Weight" />
      </div>
    </div>
  );
}

type H = PanelHarness<RichScene>;

const view = (h: H, which: "bar" | "inspector") =>
  h.root.querySelector<HTMLElement>(
    `[data-test-view="${which}"] [data-property-field="frameStrokeWeight"]`,
  )!;
const input = (h: H, which: "bar" | "inspector") =>
  view(h, which).querySelector<HTMLInputElement>("input")!;
/** What a view says about the value: its text, its value text and its
 *  description, and the visible count beside it. */
const standing = (h: H, which: "bar" | "inspector") => {
  const field = input(h, which);
  const described = (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" | ");
  return {
    text: field.value,
    valueText: field.getAttribute("aria-valuetext"),
    described,
    count:
      view(h, which).querySelector("[data-badge=mixed]")?.textContent ?? null,
  };
};

/** Three named rectangles stroked at `weights`. */
async function rules(h: H, weights: number[]): Promise<ElementId[]> {
  const ids: ElementId[] = [];
  for (const [i, w] of weights.entries()) {
    const top = 100 + i * 60;
    const reply = await apply(h.client, {
      op: "insertFrame",
      args: { pageId: h.scene.pageId, bounds: [top, 300, top + 40, 380] },
    } as Mutation);
    ids.push(reply.createdId!);
    await h.mutate(
      set(addr(reply.createdId!), "frameStrokeWeight", len(w)) as never,
    );
    await h.mutate(
      set(addr(reply.createdId!), "itemName", {
        type: "text",
        value: `Rule ${i + 1}`,
      }) as never,
    );
  }
  await h.settle();
  return ids;
}

describe("The Mixed state", () => {
  test("DL-S-mixed — three different weights read Mixed with their count in the bar and the inspector; a relative entry keeps the differences, an absolute one unifies them, and each undo restores every original", async () => {
    const h = await mountPanel(WeightViews, {
      id: "test.weight-views",
      scene: richScene,
    });
    const ids = await rules(h, [0.5, 1, 1.5]);
    const weights = () =>
      Promise.all(ids.map((id) => h.get(addr(id), "frameStrokeWeight")));
    await h.select(ids);
    await h.settle();

    // Enter: both views name the state and its count.
    for (const which of ["bar", "inspector"] as const) {
      const s = standing(h, which);
      expect(s.text).toBe("Mixed");
      expect(s.valueText).toBe("Mixed: 3 different values");
      expect(s.described).toContain("Mixed: 3 different values");
      expect(s.count).toBe("3");
    }
    const start = await undoLen(h);

    // A relative entry in the inspector keeps the differences, one step.
    const panel = input(h, "inspector");
    await h.user.click(panel);
    await h.user.type(panel, "+=0.25");
    expect(
      view(h, "inspector").querySelector("[data-numeric-preview-count]")!
        .textContent,
    ).toBe("3 objects change");
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(await weights()).toEqual([len(0.75), len(1.25), len(1.75)]);
    expect(await undoLen(h)).toBe(start + 1);
    expect(standing(h, "bar").count).toBe("3");
    expect(standing(h, "inspector").text).toBe("Mixed");

    // Undo restores every original.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await weights()).toEqual([len(0.5), len(1), len(1.5)]);
    expect(standing(h, "bar").valueText).toBe("Mixed: 3 different values");

    // An absolute entry in the bar unifies the property, one step.
    await h.typeInto(input(h, "bar"), "2");
    expect(await weights()).toEqual([len(2), len(2), len(2)]);
    expect(await undoLen(h)).toBe(start + 1);
    expect(input(h, "bar").value).toBe("2");
    expect(input(h, "inspector").value).toBe("2 pt");
    expect(standing(h, "inspector").count).toBeNull();

    // Return: undo restores every original, and the state is Mixed again.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await weights()).toEqual([len(0.5), len(1), len(1.5)]);
    for (const which of ["bar", "inspector"] as const)
      expect(standing(h, which)).toEqual({
        text: "Mixed",
        valueText: "Mixed: 3 different values",
        described: expect.stringContaining("Mixed: 3 different values"),
        count: "3",
      });
  });

  test("DL-S-mixed — a boolean over three stories that differ is indeterminate and says Mixed: 2 of 3 on; one press unifies all three in one undo step, and undo brings back each story's own value", async () => {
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
    const h = await mountPanel(Hyphenate, {
      id: "test.hyphenate",
      scene: async (ctx) => {
        const ranges: string[] = [];
        for (const [i, text] of ["Alpha", "Beta", "Gamma"].entries()) {
          const top = 300 + i * 80;
          await apply(ctx.client, {
            op: "insertTextFrame",
            args: {
              pageId: ctx.handle.pageIds[0],
              bounds: [top, 72, top + 60, 300],
            },
          } as Mutation);
          const stories = (await ctx.client.collection("stories")) as Array<{
            selfId: string;
          }>;
          const storyId = stories[stories.length - 1]!.selfId;
          await apply(ctx.client, {
            op: "insertText",
            args: { storyId, offset: 0, text },
          } as Mutation);
          const range = `storyRange:${storyId}@0..${text.length}`;
          await apply(
            ctx.client,
            set(range, "paragraphHyphenation", bool(i < 2)) as Mutation,
          );
          ranges.push(range);
        }
        targets = ranges;
        return { ranges };
      },
    });
    await h.settle();
    const values = () =>
      Promise.all(
        h.scene.ranges.map(
          async (r) =>
            ((await h.get(r, "paragraphHyphenation")) as { value: boolean })
              .value,
        ),
      );
    const box = h.root.querySelector<HTMLInputElement>(
      '[data-property-field="paragraphHyphenation"] input[type=checkbox]',
    )!;
    const said = () =>
      document.getElementById(box.getAttribute("aria-describedby")!)!
        .textContent;
    expect(box.indeterminate).toBe(true);
    expect(box.getAttribute("aria-checked")).toBe("mixed");
    expect(said()).toBe("Mixed: 2 of 3 on");

    const start = await undoLen(h);
    box.focus();
    await h.user.keyboard(" ");
    await h.settle();
    expect(await values()).toEqual([true, true, true]);
    expect(await undoLen(h)).toBe(start + 1);
    expect(box.indeterminate).toBe(false);
    expect(box.getAttribute("aria-checked")).toBe("true");

    await h.act(() => h.client.undo());
    await h.settle();
    expect(await values()).toEqual([true, true, false]);
    expect(box.indeterminate).toBe(true);
    expect(said()).toBe("Mixed: 2 of 3 on");
  });
});
