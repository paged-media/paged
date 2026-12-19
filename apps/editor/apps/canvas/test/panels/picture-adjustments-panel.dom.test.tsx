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

// Picture adjustments (paged.picture-adjustments), engine ADR 1037: the
// image frame's filter stack. Every control writes the WHOLE stack once
// (one undo step); the model reads it back.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import {
  OPEN_IN_IMAGE_EDITOR_COMMAND_ID,
  PictureAdjustmentsPanel,
  parsePoints,
} from "../../src/panels/appearance/picture-adjustments-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, batch, set } from "./support/frames";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const PATH = "frameImageAdjustments";
const stack = (value: unknown[]) => ({ type: "imageAdjustments", value });

const mount = () =>
  mountPanel(PictureAdjustmentsPanel, {
    id: "paged.picture-adjustments",
    scene: richScene,
  });

const q = <T extends Element = HTMLElement>(h: H, sel: string) =>
  h.root.querySelector<T>(sel)!;
const rows = (h: H) =>
  [...h.root.querySelectorAll("[data-adjust-row]")].map((r) =>
    r.getAttribute("data-adjust-row"),
  );

describe("Picture adjustments [images-graphics.image-filter-stack]", () => {
  test("nothing selected: every control disabled", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    expect(q<HTMLSelectElement>(h, "[data-adjust-add]").disabled).toBe(true);
    expect(q<HTMLSelectElement>(h, "[data-adjust-preset]").disabled).toBe(true);
    expect(q<HTMLButtonElement>(h, "[data-adjust-reset]").disabled).toBe(true);
    expect(q(h, "[data-adjust-empty]").textContent).toBe(
      "Select an image frame to adjust its picture.",
    );
  });

  test("Add writes the stack, it reads back, one undo removes it", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(q(h, "[data-adjust-empty]").textContent).toBe(
      "No adjustments. The picture is drawn as placed.",
    );
    const from = h.mark();
    await h.choose(q(h, "[data-adjust-add]"), "invert");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), PATH, stack([{ op: "invert" }])),
    ] as never);
    expect(await h.get(addr(h.scene.rect), PATH)).toEqual(
      stack([{ op: "invert" }]),
    );
    expect(rows(h)).toEqual(["invert"]);
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await h.get(addr(h.scene.rect), PATH)).toEqual(stack([]));
    expect(rows(h)).toEqual([]);
  });

  test("a field commits on Enter; reorder, remove and reset rewrite the list", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.choose(q(h, "[data-adjust-add]"), "exposure");
    await h.choose(q(h, "[data-adjust-add]"), "threshold");
    expect(rows(h)).toEqual(["exposure", "threshold"]);

    const from = h.mark();
    await h.typeInto(
      q<HTMLInputElement>(
        h,
        '[data-adjust-row="exposure"] [data-adjust-field="ev"]',
      ),
      "1.5",
    );
    expect(h.mutations(from)).toEqual([
      set(
        addr(h.scene.rect),
        PATH,
        stack([
          { op: "exposure", ev: 1.5 },
          { op: "threshold", level: 0.5 },
        ]),
      ),
    ] as never);

    await h.click(q(h, '[data-adjust-row="threshold"] [data-adjust-up]'));
    expect(rows(h)).toEqual(["threshold", "exposure"]);
    await h.click(q(h, '[data-adjust-row="threshold"] [data-adjust-remove]'));
    expect(await h.get(addr(h.scene.rect), PATH)).toEqual(
      stack([{ op: "exposure", ev: 1.5 }]),
    );
    await h.click(q(h, "[data-adjust-reset]"));
    expect(await h.get(addr(h.scene.rect), PATH)).toEqual(stack([]));
  });

  test("adjustments added one right after the other all count", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    await h.select([h.scene.rect]);
    const add = () => q<HTMLSelectElement>(h, "[data-adjust-add]");
    fireEvent.change(add(), { target: { value: "exposure" } });
    fireEvent.change(add(), { target: { value: "threshold" } });
    await h.settle();
    expect(rows(h)).toEqual(["exposure", "threshold"]);
    expect(await h.get(addr(h.scene.rect), PATH)).toMatchObject({
      value: [{ op: "exposure" }, { op: "threshold" }],
    });
  });

  test("a preset appends its ops; an out-of-range value is refused in words", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.choose(q(h, "[data-adjust-preset]"), "noir");
    expect(rows(h)).toEqual(["blackWhite", "curves"]);
    await h.choose(q(h, "[data-adjust-add]"), "blur");
    const radius = () =>
      q<HTMLInputElement>(
        h,
        '[data-adjust-row="blur"] [data-adjust-field="radius"]',
      );
    const before = (await h.get(addr(h.scene.rect), PATH)) as {
      value: Array<Record<string, unknown>>;
    };
    // The one numeric field (UXI-PNL-009): out of range is said, not
    // silently clamped, and nothing is written.
    await h.typeInto(radius(), "500");
    expect(radius().getAttribute("aria-invalid")).toBe("true");
    expect(await h.get(addr(h.scene.rect), PATH)).toEqual(before);
    await h.typeInto(radius(), "64");
    const v = (await h.get(addr(h.scene.rect), PATH)) as {
      value: Array<Record<string, unknown>>;
    };
    expect(v.value[2]).toEqual({ op: "blur", radius: 64 });
  });

  test("two frames: one batch writes both stacks", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    await h.select([h.scene.rect, h.scene.groupA]);
    const from = h.mark();
    await h.choose(q(h, "[data-adjust-add]"), "invert");
    expect(h.mutations(from)).toEqual([
      batch(
        set(addr(h.scene.rect), PATH, stack([{ op: "invert" }])),
        set(addr(h.scene.groupA), PATH, stack([{ op: "invert" }])),
      ),
    ] as never);
  });

  test("Open in Image editor runs the image module's command, disabled without it", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(q<HTMLButtonElement>(h, "[data-adjust-open-image]").disabled).toBe(
      true,
    );
    const calls = h.spyCommand(OPEN_IN_IMAGE_EDITOR_COMMAND_ID);
    await h.settle();
    expect(q<HTMLButtonElement>(h, "[data-adjust-open-image]").disabled).toBe(
      false,
    );
    await h.click(q(h, "[data-adjust-open-image]"));
    expect(calls.length).toBe(1);
  });
});

describe("Picture adjustments: curve points", () => {
  test("parsePoints reads pairs and refuses anything else", () => {
    expect(parsePoints("0 0, 0.5 0.6, 1 1")).toEqual([
      [0, 0],
      [0.5, 0.6],
      [1, 1],
    ]);
    expect(parsePoints("0 0, 2 1")).toBeNull();
    expect(parsePoints("0")).toBeNull();
  });
});

describe("DL-18.20 — over pictures whose stacks differ, Add appends to each", () => {
  const named = (h: H, id: { kind: string; id: unknown }, name: string) =>
    h.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "itemName",
        value: { type: "text", value: name },
      },
    } as never);
  const stackOf = async (h: H, id: { kind: string; id: unknown }) =>
    (
      (await h.get(addr(id as never), PATH)) as {
        value: Array<{ op: string; ev?: number }>;
      }
    ).value;

  test("DL-18.20 — Append +0.25 EV to both pictures: Paper fold keeps its two adjustments, Detail its one, and one undo removes only the two new exposures", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    const fold = h.scene.rect;
    const detail = h.scene.oval;
    await named(h, fold, "Paper fold");
    await named(h, detail, "Detail");
    // Two placed pictures.
    for (const [id, file] of [
      [fold, "fold.png"],
      [detail, "detail.png"],
    ] as const)
      await h.mutate({
        op: "placeImage",
        args: { elementId: String(id.id), uri: `file:///fixtures/${file}` },
      } as never);
    await h.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "setElementProperty",
            args: {
              elementId: fold,
              path: PATH,
              value: stack([
                { op: "invert" },
                { op: "sharpen", amount: 0.5, radius: 1 },
              ]),
            },
          },
          {
            op: "setElementProperty",
            args: {
              elementId: detail,
              path: PATH,
              value: stack([{ op: "invert" }]),
            },
          },
        ],
      },
    } as never);
    await h.select([fold, detail]);
    // Each picture's corrections, in view before the batch edit.
    const each = () =>
      Object.fromEntries(
        [...h.root.querySelectorAll("[data-adjust-each-row]")].map((r) => [
          r.getAttribute("data-adjust-each-row"),
          r.getAttribute("data-adjust-each-count"),
        ]),
      );
    for (let i = 0; i < 20 && Object.keys(each()).length < 2; i++)
      await h.settle();
    expect(each()).toEqual({ "Paper fold": "2", Detail: "1" });
    // Exposure, set up on its own: nothing written yet.
    const from = h.mark();
    await h.choose(q<HTMLSelectElement>(h, "[data-adjust-add]"), "exposure");
    expect(
      q(h, "[data-adjust-pending]").getAttribute("data-adjust-pending"),
    ).toBe("exposure");
    await h.typeInto(
      q<HTMLInputElement>(h, '[data-adjust-pending] [data-adjust-field="ev"]'),
      "0.25",
    );
    expect(h.mutations(from)).toHaveLength(0);
    // Append to each: one write.
    await h.click(q(h, "[data-adjust-append]"));
    expect(h.mutations(from)).toHaveLength(1);
    const foldStack = await stackOf(h, fold);
    const detailStack = await stackOf(h, detail);
    expect(foldStack.map((o) => o.op)).toEqual([
      "invert",
      "sharpen",
      "exposure",
    ]);
    expect(detailStack.map((o) => o.op)).toEqual(["invert", "exposure"]);
    expect(foldStack[2]!.ev).toBe(0.25);
    expect(detailStack[1]!.ev).toBe(0.25);
    // One undo: both exposures go, the corrections before them stay.
    await h.act(() => h.client.undo());
    expect((await stackOf(h, fold)).map((o) => o.op)).toEqual([
      "invert",
      "sharpen",
    ]);
    expect((await stackOf(h, detail)).map((o) => o.op)).toEqual(["invert"]);
  });

  test("Replace all stacks first lists what it discards", async () => {
    covers("panel:paged.picture-adjustments");
    const h = await mount();
    const fold = h.scene.rect;
    const detail = h.scene.oval;
    await named(h, fold, "Paper fold");
    await named(h, detail, "Detail");
    await h.mutate({
      op: "setElementProperty",
      args: { elementId: fold, path: PATH, value: stack([{ op: "invert" }]) },
    } as never);
    await h.select([fold, detail]);
    for (
      let i = 0;
      i < 20 && !h.root.querySelector('[data-adjust-each-count="1"]');
      i++
    )
      await h.settle();
    const from = h.mark();
    await h.click(q(h, "[data-adjust-replace]"));
    const listed = [...h.root.querySelectorAll("[data-adjust-discard]")].map(
      (r) => r.textContent,
    );
    expect(listed).toEqual(["Paper fold: Invert"]);
    expect(h.mutations(from)).toHaveLength(0);
    await h.click(q(h, "[data-adjust-replace-confirm]"));
    expect(h.mutations(from)).toHaveLength(1);
    expect(await stackOf(h, fold)).toEqual([]);
  });
});
