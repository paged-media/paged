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

// The one numeric field against the real engine, as the Direct Layout
// brief's acceptance tests for its numeric studies describe them
// (editor ADR 1216, amended by ADR 1248): the same property in three
// views steps and reads alike, a length typed with units keeps full
// precision, a relative entry over several objects is previewed and is
// one undo step, and a refused entry inside a popover keeps both the
// popover and the history as they were.

import { useState } from "react";
import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";

import {
  documentUnitStore,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PropertyField,
} from "@paged-media/shell";

import { apply, richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, len, set } from "./support/frames";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;

/** Every view's input of `path` (one per PropertyField). */
const inputs = (h: H, path: string) =>
  [
    ...h.root.querySelectorAll<HTMLElement>(
      `[data-property-field="${CSS.escape(path)}"]`,
    ),
  ].map((f) => f.querySelector<HTMLInputElement>("input")!);

/** What each view shows: the number, and its unit, which the bar and an
 *  inline editor keep outside the editable number. */
const shown = (h: H, path: string) =>
  [
    ...h.root.querySelectorAll<HTMLElement>(
      `[data-property-field="${CSS.escape(path)}"]`,
    ),
  ].map((f) => {
    const value = f.querySelector<HTMLInputElement>("input")!.value;
    const unit = f.querySelector("[data-numeric-unit]")?.textContent;
    return unit ? `${value} ${unit}` : value;
  });

describe("DL-11.13 — Precision numbers", () => {
  /** One property in the three places a user meets it: the control bar,
   *  the inspector and an inline editor. */
  function ThreeViews() {
    return (
      <div>
        <PropertyField
          path="characterFontSize"
          scope="content"
          label="Size"
          chrome={{ step: 0.5, variant: "bar" }}
        />
        <PropertyField
          path="characterFontSize"
          scope="content"
          label="Size"
          chrome={{ step: 0.5 }}
        />
        <PropertyField
          path="characterFontSize"
          scope="content"
          label="Size"
          chrome={{ step: 0.5, variant: "inline" }}
        />
      </div>
    );
  }

  test("DL-11.13 — Alt+Up from 112 pt by a 0.5 pt step: all three views show 112.05 pt, one undo restores 112 pt and the leading", async () => {
    const h = await mountPanel(ThreeViews, {
      id: "test.three-views",
      scene: richScene,
    });
    const range = `storyRange:${h.scene.storyId}@0..5`;
    await h.mutate(set(range, "characterFontSize", len(112)) as never);
    const leading = await h.get(range, "characterLeading");
    await h.selectText(h.scene.storyId, 0, 5);
    await h.settle();
    const views = inputs(h, "characterFontSize");
    expect(views).toHaveLength(3);
    expect(shown(h, "characterFontSize")).toEqual([
      "112 pt",
      "112 pt",
      "112 pt",
    ]);
    // The unit is outside the editable number in the bar and inline.
    expect(views[0]!.value).toBe("112");
    expect(views[2]!.value).toBe("112");
    const before = await undoLen(h);

    await h.act(() => views[0]!.focus());
    await h.user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await h.settle();
    expect(await h.get(range, "characterFontSize")).toEqual(len(112.05));
    await h.act(() => views[0]!.blur());
    expect(shown(h, "characterFontSize")).toEqual([
      "112.05 pt",
      "112.05 pt",
      "112.05 pt",
    ]);
    expect(await undoLen(h)).toBe(before + 1);

    await h.act(() => h.client.undo());
    await h.settle();
    expect(await h.get(range, "characterFontSize")).toEqual(len(112));
    expect(await h.get(range, "characterLeading")).toEqual(leading);
    expect(shown(h, "characterFontSize")).toEqual([
      "112 pt",
      "112 pt",
      "112 pt",
    ]);
  });

  test("a burst of arrow steps is one undo step", async () => {
    const h = await mountPanel(ThreeViews, {
      id: "test.three-views",
      scene: richScene,
    });
    const range = `storyRange:${h.scene.storyId}@0..5`;
    await h.mutate(set(range, "characterFontSize", len(12)) as never);
    await h.selectText(h.scene.storyId, 0, 5);
    await h.settle();
    const before = await undoLen(h);
    const field = inputs(h, "characterFontSize")[1]!;
    await h.act(() => field.focus());
    await h.user.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    await h.settle();
    expect(await h.get(range, "characterFontSize")).toEqual(len(13.5));
    await h.act(() => field.blur());
    expect(await undoLen(h)).toBe(before + 1);
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await h.get(range, "characterFontSize")).toEqual(len(12));
  });
});

describe("DL-11.14 — Length and unit entry", () => {
  function Width() {
    return <PropertyField path="textFrameColumnGutter" label="Gutter" />;
  }

  test("DL-11.14 — 1 in + 12 mm in a millimetre field reads 37.4 mm after the unit goes to points and back; 6p3 in a point field is 75 pt", async () => {
    const h = await mountPanel(Width, { id: "test.width", scene: richScene });
    const units = documentUnitStore(h.scope);
    await h.act(() => units.set("mm"));
    await h.select([h.scene.textFrame]);
    await h.settle();
    const field = () =>
      h.field("textFrameColumnGutter").querySelector("input")!;
    await h.typeInto(field(), "1 in + 12 mm");
    const stored = (await h.get(
      addr(h.scene.textFrame),
      "textFrameColumnGutter",
    )) as { value: number };
    // Full precision: 37.4 mm in points, to the engine's single-precision
    // storage (never the 106.02 pt a two-place point display would round
    // it to).
    expect(stored.value).toBeCloseTo((37.4 * 72) / 25.4, 5);
    expect(field().value).toBe("37.4 mm");

    await h.act(() => units.set("pt"));
    await h.settle();
    expect(field().value).toBe("106.02 pt");
    await h.act(() => units.set("mm"));
    await h.settle();
    expect(field().value).toBe("37.4 mm");
    expect(
      (
        (await h.get(addr(h.scene.textFrame), "textFrameColumnGutter")) as {
          value: number;
        }
      ).value,
    ).toBe(stored.value);

    await h.act(() => units.set("pt"));
    await h.settle();
    await h.typeInto(field(), "6p3");
    expect(
      await h.get(addr(h.scene.textFrame), "textFrameColumnGutter"),
    ).toEqual(len(75));
    expect(field().value).toBe("75 pt");
  });
});

describe("DL-11.15 — Relative edits", () => {
  function Weight() {
    return <PropertyField path="frameStrokeWeight" label="Weight" />;
  }

  /** Three named rectangles stroked in Red at `weights`, and their ids. */
  async function strokes(h: H, weights: number[]): Promise<ElementId[]> {
    const ids: ElementId[] = [];
    for (const [i, w] of weights.entries()) {
      const top = 100 + i * 60;
      const reply = await apply(h.client, {
        op: "insertFrame",
        args: { pageId: h.scene.pageId, bounds: [top, 300, top + 40, 380] },
      } as Mutation);
      const id = reply.createdId!;
      ids.push(id);
      for (const [path, value] of [
        ["frameStrokeWeight", len(w)],
        ["frameStrokeColor", { type: "colorRef", value: h.scene.red }],
        ["itemName", { type: "text", value: `Rule ${i + 1}` }],
      ] as const)
        await h.mutate(set(addr(id), path, value) as never);
    }
    await h.settle();
    return ids;
  }

  test("DL-11.15 — +=0.25 pt over 0.5, 1 and 1.5 pt previews each and gives 0.75, 1.25 and 1.75 pt with the stroke colours intact; one undo restores all three", async () => {
    const h = await mountPanel(Weight, { id: "test.weight", scene: richScene });
    const ids = await strokes(h, [0.5, 1, 1.5]);
    await h.select(ids);
    await h.settle();
    const field = h.field("frameStrokeWeight");
    const input = field.querySelector("input")!;
    expect(input.value).toBe("Mixed");
    const before = await undoLen(h);

    await h.user.click(input);
    await h.user.type(input, "+=0.25");
    const preview = field.querySelector("[data-numeric-preview]")!;
    expect(
      preview.querySelector("[data-numeric-preview-count]")!.textContent,
    ).toBe("3 objects change");
    expect(
      [...preview.querySelectorAll("[data-numeric-preview-row]")].map(
        (r) => r.textContent,
      ),
    ).toEqual([
      "Rule 1 · 0.5 pt → 0.75 pt",
      "Rule 2 · 1 pt → 1.25 pt",
      "Rule 3 · 1.5 pt → 1.75 pt",
    ]);
    await h.user.keyboard("{Enter}");
    await h.settle();

    const weights = async () =>
      Promise.all(ids.map((id) => h.get(addr(id), "frameStrokeWeight")));
    expect(await weights()).toEqual([len(0.75), len(1.25), len(1.75)]);
    for (const id of ids)
      expect(await h.get(addr(id), "frameStrokeColor")).toEqual({
        type: "colorRef",
        value: h.scene.red,
      });
    expect(await undoLen(h)).toBe(before + 1);

    await h.act(() => h.client.undo());
    await h.settle();
    expect(await weights()).toEqual([len(0.5), len(1), len(1.5)]);
  });

  test("a locked object is named in the preview and left alone", async () => {
    const h = await mountPanel(Weight, { id: "test.weight", scene: richScene });
    const ids = await strokes(h, [0.5, 1, 1.5]);
    await h.mutate(
      set(addr(ids[2]!), "elementLocked", {
        type: "bool",
        value: true,
      }) as never,
    );
    await h.select(ids);
    await h.settle();
    const field = h.field("frameStrokeWeight");
    const input = field.querySelector("input")!;
    await h.user.click(input);
    await h.user.type(input, "+=1");
    expect(
      field.querySelector("[data-numeric-preview-skipped]")!.textContent,
    ).toBe("Skipped, locked: Rule 3");
    expect(
      field.querySelector("[data-numeric-preview-count]")!.textContent,
    ).toBe("2 objects change");
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(
      await Promise.all(ids.map((id) => h.get(addr(id), "frameStrokeWeight"))),
    ).toEqual([len(1.5), len(2), len(1.5)]);
  });
});

describe("DL-11.16 — Input errors", () => {
  /** The opacity field in a popover, the way a swatch or effect popover
   *  holds one. */
  function OpacityPopover() {
    const [open, setOpen] = useState(true);
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor>
          <span data-anchor>anchor</span>
        </PopoverAnchor>
        <PopoverContent data-test-popover="">
          <PropertyField path="frameOpacity" label="Opacity" />
        </PopoverContent>
      </Popover>
    );
  }

  test("DL-11.16 — 80 / 0 is announced once beside the field; Escape puts back 80 %, the popover stays open and undo is unchanged", async () => {
    const h = await mountPanel(OpacityPopover, {
      id: "test.opacity",
      scene: richScene,
    });
    await h.mutate(set(addr(h.scene.rect), "frameOpacity", len(80)) as never);
    await h.select([h.scene.rect]);
    await h.settle();
    const popover = () =>
      document.querySelector<HTMLElement>("[data-test-popover]");
    const field = () =>
      popover()!.querySelector<HTMLElement>(
        '[data-property-field="frameOpacity"]',
      )!;
    const input = () => field().querySelector("input")!;
    expect(input().value).toBe("80 %");
    const before = await undoLen(h);
    const from = h.mark();

    await h.user.click(input());
    await h.user.clear(input());
    await h.user.type(input(), "80 / 0{Enter}");
    await h.settle();
    const alerts = field().querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toStartWith("Cannot divide by zero.");
    expect(input().getAttribute("aria-describedby")).toContain(alerts[0]!.id);
    expect(input().getAttribute("aria-invalid")).toBe("true");
    // The draft stays for correction.
    expect(input().value).toBe("80 / 0");

    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(popover()).not.toBeNull();
    expect(input().value).toBe("80 %");
    expect(field().querySelector('[role="alert"]')).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect(await undoLen(h)).toBe(before);
    expect(await h.get(addr(h.scene.rect), "frameOpacity")).toEqual(len(80));

    // With no draft left, Escape is the popover's again.
    await h.user.click(input());
    await h.user.keyboard("{Escape}");
    await h.settle();
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(popover()).toBeNull();
  });
});
