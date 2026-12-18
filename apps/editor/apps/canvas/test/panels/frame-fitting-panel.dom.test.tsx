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

// Frame Fitting (paged.frame-fitting): how a placed image sits in its
// frame (the Fitting method select, the 9-point Align content grid, Crop, Auto-fit,
// and the Fill frame proportionally action). The scene places an image
// in the rectangle (a link to a file that is not there; nothing renders).

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { FrameFittingPanel } from "../../src/panels/geometry/frame-fitting-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import {
  addr,
  allDisabled,
  batch,
  bool,
  bounds,
  boundsCell,
  imageScene,
  len,
  set,
  shown,
  state,
  text,
  type ImageScene,
} from "./support/frames";

afterEach(unmountAll);

type H = PanelHarness<ImageScene>;

const mount = () =>
  mountPanel(FrameFittingPanel, {
    id: "paged.frame-fitting",
    scene: imageScene,
  });

const FIELDS = [
  "frameFittingType",
  "frameFittingReferencePoint",
  "frameFittingCrops",
  "frameAutoFit",
];

const cells = (h: H) => [
  ...h
    .field("frameFittingReferencePoint")
    .querySelectorAll<HTMLButtonElement>('[role="radio"]'),
];
const fillButton = (h: H) =>
  h.root.querySelector<HTMLButtonElement>("[data-fill-proportionally]")!;

// IDML's AnchorPoint names, which FittingAlignment takes (engine ADR 196).
const ANCHORS = [
  "TopLeftAnchor",
  "TopCenterAnchor",
  "TopRightAnchor",
  "LeftCenterAnchor",
  "CenterAnchor",
  "RightCenterAnchor",
  "BottomLeftAnchor",
  "BottomCenterAnchor",
  "BottomRightAnchor",
];

describe("Frame Fitting panel: states", () => {
  test("nothing selected: every control disabled", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    for (const path of FIELDS) {
      expect(state(h, path)).toBe("none");
      expect(allDisabled(h.field(path))).toBe(true);
    }
    expect(fillButton(h).disabled).toBe(true);
  });

  test("an image frame: fitting read from the model", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    for (const path of FIELDS) expect(state(h, path)).toBe("value");
    expect(boundsCell(h, "frameFittingCrops", "T").value).toBe("0");
    expect(shown(h, "frameAutoFit")).toBe("false");
    expect(cells(h)).toHaveLength(9);
    expect(fillButton(h).getAttribute("aria-pressed")).toBe("false");
  });

  test("two frames that disagree: the fit reads mixed", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.mutate(
      set(
        addr(h.scene.groupA),
        "frameFittingType",
        text("Proportionally"),
      ) as never,
    );
    await h.select([h.scene.imageFrame, h.scene.groupA]);
    expect(state(h, "frameFittingType")).toBe("mixed");
  });
});

describe("Frame Fitting panel: every control writes the frame", () => {
  // Each differs from the frame's own (None): picking the value the
  // frame already has writes nothing (Direct Layout 11.05).
  for (const value of [
    "FillProportionally",
    "Proportionally",
    "ContentToFrame",
    "CenterContent",
  ]) {
    test(`Fitting method: choosing ${value} writes it`, async () => {
      covers("panel:paged.frame-fitting");
      const h = await mount();
      await h.select([h.scene.imageFrame]);
      const from = h.mark();
      await h.choose("frameFittingType", value);
      expect(h.mutations(from)).toEqual([
        set(addr(h.scene.imageFrame), "frameFittingType", text(value)),
      ] as never);
      expect(await h.get(addr(h.scene.imageFrame), "frameFittingType")).toEqual(
        text(value),
      );
      expect(shown(h, "frameFittingType")).toBe(value);
    });
  }

  for (const index of [4, 8]) {
    test(`Align content: cell ${index} writes ${ANCHORS[index]} and reads checked`, async () => {
      covers("panel:paged.frame-fitting");
      const h = await mount();
      await h.select([h.scene.imageFrame]);
      const from = h.mark();
      await h.click(cells(h)[index]);
      expect(h.mutations(from)).toEqual([
        set(
          addr(h.scene.imageFrame),
          "frameFittingReferencePoint",
          text(ANCHORS[index]),
        ),
      ] as never);
      expect(
        await h.get(addr(h.scene.imageFrame), "frameFittingReferencePoint"),
      ).toEqual(text(ANCHORS[index]));
      expect(cells(h)[index].getAttribute("aria-checked")).toBe("true");
    });
  }

  test("Crop: typing into the right side writes all four", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    const from = h.mark();
    await h.typeInto(boundsCell(h, "frameFittingCrops", "R"), "12");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.imageFrame), "frameFittingCrops", bounds([0, 0, 0, 12])),
    ] as never);
    expect(await h.get(addr(h.scene.imageFrame), "frameFittingCrops")).toEqual(
      bounds([0, 0, 0, 12]),
    );
  });

  test("Auto-fit: the switch flips it", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    const sw = h
      .field("frameAutoFit")
      .querySelector<HTMLElement>('[role="switch"]')!;
    const from = h.mark();
    await h.click(sw);
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.imageFrame), "frameAutoFit", bool(true)),
    ] as never);
    expect(await h.get(addr(h.scene.imageFrame), "frameAutoFit")).toEqual(
      bool(true),
    );
    expect(sw.getAttribute("aria-checked")).toBe("true");
  });

  test("Fill frame proportionally: writes the fitting type and reads pressed", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    const from = h.mark();
    await h.click(fillButton(h));
    expect(h.mutations(from)).toEqual([
      set(
        addr(h.scene.imageFrame),
        "frameFittingType",
        text("FillProportionally"),
      ),
    ] as never);
    expect(fillButton(h).getAttribute("aria-pressed")).toBe("true");
    expect(shown(h, "frameFittingType")).toBe("FillProportionally");
  });

  test("two frames: one batch, one undo restores both", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame, h.scene.groupA]);
    const before = await h.get(addr(h.scene.imageFrame), "frameFittingType");
    const from = h.mark();
    await h.choose("frameFittingType", "Proportionally");
    expect(h.mutations(from)).toEqual([
      batch(
        set(
          addr(h.scene.imageFrame),
          "frameFittingType",
          text("Proportionally"),
        ),
        set(addr(h.scene.groupA), "frameFittingType", text("Proportionally")),
      ),
    ] as never);
    await h.act(() => h.client.undo());
    expect(await h.get(addr(h.scene.imageFrame), "frameFittingType")).toEqual(
      before,
    );
    expect(await h.get(addr(h.scene.groupA), "frameFittingType")).toEqual(
      before,
    );
  });
});

const fittingSelect = (h: H) =>
  h.field("frameFittingType").querySelector<HTMLSelectElement>("select")!;

// Core's `frameFittingType` members (`paged-introspect` `FITTING`).
const FITTING = [
  "None",
  "Proportionally",
  "FillProportionally",
  "ContentToFrame",
  "CenterContent",
  "FrameToContent",
  "ContentAwareFit",
];

describe("Frame Fitting panel: the fitting method (Direct Layout 11.05)", () => {
  test("every method core knows is offered, each saying what it does", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    const options = [...fittingSelect(h).options];
    expect(options.map((o) => o.value)).toEqual(FITTING);
    for (const o of options) expect(o.title).not.toBe("");
    expect(
      options.find((o) => o.value === "FillProportionally")?.textContent,
    ).toBe("Fill proportionally");
    expect(options.find((o) => o.value === "FillProportionally")?.title).toBe(
      "Fill the frame and crop excess",
    );
    await h.choose("frameFittingType", "Proportionally");
    const hint = h
      .field("frameFittingType")
      .querySelector("[data-select-hint]");
    expect(hint?.textContent).toBe("Show the entire image");
    expect(fittingSelect(h).getAttribute("aria-describedby")).toBe(hint?.id);
  });

  test("frames that disagree read Mixed, and nothing is chosen for them", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.mutate(
      set(
        addr(h.scene.groupA),
        "frameFittingType",
        text("Proportionally"),
      ) as never,
    );
    await h.select([h.scene.imageFrame, h.scene.groupA]);
    const select = fittingSelect(h);
    expect(select.value).toBe("__mixed__");
    expect(select.selectedOptions[0]?.textContent).toBe("Mixed");
  });

  test("DL-11.05 — an unrecognised fitting value stays as it is, and no familiar option is chosen for it", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    // What an imported file the engine keeps verbatim reads as: the
    // engine's own write keeps the value as an import does (the object
    // model's `set` refuses a value the catalog does not list).
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: h.scene.imageFrame,
        path: "frameFittingType",
        value: text("SmartFitLegacy"),
      },
    } as never);
    await h.select([h.scene.imageFrame]);
    const select = fittingSelect(h);
    expect(select.value).toBe("SmartFitLegacy");
    expect(select.selectedOptions[0]?.textContent).toBe("SmartFitLegacy");
    expect(select.options[0]?.selected).toBe(false);
    // Inspect the menu and dismiss it: open, move nowhere, close.
    const from = h.mark();
    await h.act(() => {
      select.focus();
      select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await h.user.keyboard("{Escape}");
    await h.act(() => select.blur());
    expect(h.mutations(from)).toEqual([]);
    expect(await h.get(addr(h.scene.imageFrame), "frameFittingType")).toEqual(
      text("SmartFitLegacy"),
    );
    expect(select.value).toBe("SmartFitLegacy");
    expect(select.options[0]?.selected).toBe(false);
  });
});

const dial = (h: H) =>
  h.root.querySelector<HTMLElement>('[data-content-rotation] [role="slider"]')!;
const transform = (value: number[] | null) => ({ type: "transform", value });

/** The picture placed at half size inside the frame: a transform of its
 *  own, which the dial turns. */
async function picture(h: H) {
  await h.mutate(
    set(
      addr(h.scene.imageFrame),
      "imageContentTransform",
      transform([0.5, 0, 0, 0.5, 10, 20]),
    ) as never,
  );
  await h.select([h.scene.imageFrame]);
}

describe("Frame Fitting panel: the picture's rotation (Direct Layout 11.18)", () => {
  test("DL-11.18 — a typed angle turns the picture; scrolling past the unfocused dial keeps it, and the frame's angle and size stay", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await picture(h);
    const frame = addr(h.scene.imageFrame);
    const frameAngle = await h.get(frame, "frameRotationAngle");
    const frameBounds = await h.get(frame, "frameBounds");
    expect(dial(h).getAttribute("aria-valuenow")).toBe("0");

    // Type −7.25° and confirm.
    const valueButton = h.root.querySelector<HTMLButtonElement>(
      "[data-content-rotation] [data-smart-dial] button",
    )!;
    const from = h.mark();
    await h.click(valueButton);
    const input = h.root.querySelector<HTMLInputElement>(
      "[data-content-rotation] input",
    )!;
    await h.typeInto(input, "-7.25");
    expect(h.mutations(from)).toEqual([
      set(frame, "imageContentRotationAngle", len(-7.25)),
    ] as never);
    const turned = (await h.get(frame, "imageContentRotationAngle")) as {
      value: number;
    };
    expect(turned.value).toBeCloseTo(-7.25, 4);

    // Scroll past the unfocused control.
    const after = h.mark();
    await h.act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await h.act(() => {
      dial(h).dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: 120,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await new Promise((r) => setTimeout(r, 450));
    expect(h.mutations(after)).toEqual([]);
    const kept = (await h.get(frame, "imageContentRotationAngle")) as {
      value: number;
    };
    expect(kept.value).toBeCloseTo(-7.25, 4);

    // The frame's own angle and dimensions are unchanged.
    expect(await h.get(frame, "frameRotationAngle")).toEqual(frameAngle);
    expect(await h.get(frame, "frameBounds")).toEqual(frameBounds);
  });

  test("Reset angle writes 0; a picture without its own transform has nothing to turn", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await picture(h);
    const frame = addr(h.scene.imageFrame);
    await h.mutate(set(frame, "imageContentRotationAngle", len(12)) as never);
    await h.select([h.scene.imageFrame]);
    const reset = h.root.querySelector<HTMLButtonElement>(
      "[data-reset-content-angle]",
    )!;
    expect(reset.disabled).toBe(false);
    const from = h.mark();
    await h.click(reset);
    expect(h.mutations(from)).toEqual([
      set(frame, "imageContentRotationAngle", len(0)),
    ] as never);
    expect(reset.disabled).toBe(true);

    await h.mutate(
      set(frame, "imageContentTransform", transform(null)) as never,
    );
    await h.select([h.scene.imageFrame]);
    expect(dial(h).getAttribute("aria-disabled")).toBe("true");
    expect(reset.disabled).toBe(true);
  });
});

describe("Frame Fitting panel: findings", () => {
  // A text frame holds no graphic: the engine answers noSuchPath for
  // every fitting path. The panel shows them as "mixed" for the one frame
  // and keeps them live, so Fill frame proportionally sends a write the
  // engine refuses.
  test("PN-257: on a text frame the fitting controls read as not applicable and send nothing", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.textFrame]);
    expect(state(h, "frameFittingType")).not.toBe("mixed");
    const from = h.mark();
    await h.click(fillButton(h));
    expect(h.mutations(from)).toEqual([]);
  });
});
