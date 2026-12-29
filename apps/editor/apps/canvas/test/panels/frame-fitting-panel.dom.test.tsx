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
// frame: fitted once at its focal point, the rule a resize follows
// (Auto-fit, Resize rule), the picture's turn and the crop. The scene
// places an image in the rectangle (a link to a file that is not there;
// nothing renders), or a small embedded picture for the fits.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { ElementId, Mutation } from "@paged-media/client";

import { FrameFittingPanel } from "../../src/panels/geometry/frame-fitting-panel";
import { nearestFocal, shownPart } from "../../src/panels/geometry/picture-fit";
import { apply, richScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import {
  addr,
  allDisabled,
  batch,
  named,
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
const fitNow = (h: H) =>
  h.root.querySelector<HTMLButtonElement>("[data-fit-now]")!;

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
    expect(fitNow(h).disabled).toBe(true);
  });

  test("an image frame: fitting read from the model", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    for (const path of FIELDS) expect(state(h, path)).toBe("value");
    expect(boundsCell(h, "frameFittingCrops", "T").value).toBe("0");
    expect(shown(h, "frameAutoFit")).toBe("false");
    expect(cells(h)).toHaveLength(9);
    expect(fitNow(h).disabled).toBe(false);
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
  // every fitting path. The panel showed them as "mixed" for the one frame
  // and kept them live, so its fit button sent a write the engine refuses.
  test("PN-257: on a text frame the fitting controls read as not applicable and send nothing", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.textFrame]);
    expect(state(h, "frameFittingType")).not.toBe("mixed");
    const from = h.mark();
    expect(fitNow(h).disabled).toBe(true);
    await h.click(fitNow(h));
    expect(h.mutations(from)).toEqual([]);
  });
});

// A 24 × 36 px picture, embedded in the document as a data URI.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAkCAIAAAAcrW15AAAAJklEQVR42mM4oaFBFcQwatCoQaMGjRo0atCoQaMGjRo0atBIMQgAxJ+xLn2WyvAAAAAASUVORK5CYII=";

type Box = [number, number, number, number];
const resize = (h: H, id: ElementId, box: Box) =>
  h.mutate({
    op: "resizeFrame",
    args: { frameId: String(id.id), bounds: box },
  } as never);

/** A picture in each of the two frames, the first 50 × 150 pt: narrower
 *  than the picture, so a fill trims its left and right. */
const pictureScene: typeof imageScene = async (ctx) => {
  const scene = await richScene(ctx);
  for (const id of [scene.rect, scene.groupA])
    await apply(ctx.client, {
      op: "placeImage",
      args: { elementId: String(id.id), uri: PNG },
    } as Mutation);
  await apply(ctx.client, {
    op: "resizeFrame",
    args: { frameId: String(scene.rect.id), bounds: [100, 100, 250, 150] },
  } as Mutation);
  return { ...scene, imageFrame: scene.rect };
};

const mountPicture = () =>
  mountPanel(FrameFittingPanel, {
    id: "paged.frame-fitting",
    scene: pictureScene,
  });

/** The picture's box in its frame's space, from its placement. */
async function pictureBox(h: H, id: ElementId) {
  const t = (await h.get(addr(id), "imageContentTransform")) as {
    value: number[] | null;
  };
  if (!t.value) return null;
  const [a, , , d, tx, ty] = t.value as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { left: tx, top: ty, right: tx + 24 * a, bottom: ty + 36 * d };
}
const frameBox = async (h: H, id: ElementId) => {
  const b = (await h.get(addr(id), "frameBounds")) as { value: Box };
  const [top, left, bottom, right] = b.value;
  return { top, left, bottom, right };
};
const choice = (h: H, fit: string) =>
  h.root.querySelector<HTMLElement>(`[data-fit-choice="${fit}"]`)!;
const preview = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-focal-preview]");
const note = (h: H) =>
  h.root.querySelector("[data-resize-note]")?.textContent ?? null;
const autoFitSwitch = (h: H) =>
  h.field("frameAutoFit").querySelector<HTMLElement>('[role="switch"]')!;

/** Drag the focal point on the picture, between two places on it. */
async function dragFocal(h: H, to: [number, number]) {
  const el = preview(h)!;
  el.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  const fire = (type: string, [x, y]: [number, number]) =>
    h.act(() => {
      el.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          button: 0,
          pointerId: 1,
          clientX: x * 100,
          clientY: y * 100,
        }),
      );
    });
  await fire("pointerdown", [0.5, 0.5]);
  await fire("pointermove", to);
  await fire("pointerup", to);
}

describe("Frame Fitting panel: fitting once and the resize rule (Direct Layout 18.07)", () => {
  test("DL-18.07 — a fit made once keeps its crop when the frame is resized; with Auto-fit on, each resize refits the picture around the right-hand fold", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mountPicture();
    const id = h.scene.imageFrame;
    const frame = addr(id);
    await h.select([id]);
    await h.settle();

    // Both fits are drawn on the picture itself, at the focal point.
    const img = (fit: string) =>
      choice(h, fit).querySelector<HTMLImageElement>("img")!;
    expect(img("FillProportionally").style.objectFit).toBe("cover");
    expect(img("Proportionally").style.objectFit).toBe("contain");
    expect(choice(h, "FillProportionally").textContent).toContain(
      "Cover the frame, trim left and right",
    );

    // The fold is on the right: drag the point there. The nine-point picker
    // says the same, and the picture has not moved yet.
    let from = h.mark();
    await dragFocal(h, [0.94, 0.55]);
    expect(h.mutations(from)).toEqual([
      set(frame, "frameFittingReferencePoint", text("RightCenterAnchor")),
    ] as never);
    expect(cells(h)[5].getAttribute("aria-checked")).toBe("true");
    expect(preview(h)!.getAttribute("data-focal-preview")).toBe("5");
    expect(img("FillProportionally").style.objectPosition).toBe("100% 50%");

    // Fit once, Auto-fit off: the picture fills the frame, its right edge on
    // the frame's. No rule is written.
    expect(autoFitSwitch(h).getAttribute("aria-checked")).toBe("false");
    from = h.mark();
    await h.click(fitNow(h));
    expect(h.mutations(from)).toEqual([
      {
        op: "fitFrame",
        args: { elementId: String(id.id), fit: "FillProportionally" },
      },
    ] as never);
    const once = (await pictureBox(h, id))!;
    expect(once.right).toBeCloseTo(150, 2);
    expect(once.left).toBeCloseTo(50, 2);
    expect(await h.get(frame, "frameAutoFit")).toEqual(bool(false));
    expect(note(h)).toBe("Resizing the frame leaves the picture where it is.");

    // The first resize keeps that crop.
    await resize(h, id, [100, 100, 250, 180]);
    await h.settle();
    expect(await pictureBox(h, id)).toEqual(once);

    // Turn the rule on: that alone moves nothing.
    await h.choose("frameFittingType", "FillProportionally");
    await h.click(autoFitSwitch(h));
    expect(await h.get(frame, "frameAutoFit")).toEqual(bool(true));
    expect(await pictureBox(h, id)).toEqual(once);
    expect(note(h)).toBe("Resizing the frame refits the picture around Right.");

    // The next two resizes refit: filled, the right edges together.
    for (const box of [
      [100, 100, 280, 160],
      [100, 100, 400, 200],
    ] as Box[]) {
      await resize(h, id, box);
      await h.settle();
      const picture = (await pictureBox(h, id))!;
      const around = await frameBox(h, id);
      expect(picture.right).toBeCloseTo(around.right, 2);
      expect(picture.top).toBeCloseTo(around.top, 2);
      expect(picture.bottom).toBeCloseTo(around.bottom, 2);
      expect(picture.left).toBeLessThan(around.left);
    }
    // The refit is part of its resize: one undo returns both.
    await h.act(() => h.client.undo());
    expect((await frameBox(h, id)).right).toBe(160);
    expect((await pictureBox(h, id))!.right).toBeCloseTo(160, 2);
  });

  test("Fit whole image keeps every edge; two frames are one undo step", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mountPicture();
    const ids = [h.scene.imageFrame, h.scene.groupA];
    await h.select(ids);
    await h.settle();
    const before = await Promise.all(ids.map((id) => pictureBox(h, id)));
    await h.click(
      choice(h, "Proportionally").querySelector<HTMLInputElement>("input")!,
    );
    const from = h.mark();
    await h.click(fitNow(h));
    const fit = (id: ElementId) => ({
      op: "fitFrame",
      args: { elementId: String(id.id), fit: "Proportionally" },
    });
    expect(h.mutations(from)).toEqual([
      named("Fit the picture", fit(ids[0]!), fit(ids[1]!)),
    ] as never);
    for (const id of ids) {
      const picture = (await pictureBox(h, id))!;
      const around = await frameBox(h, id);
      expect(picture.left).toBeGreaterThanOrEqual(around.left - 0.01);
      expect(picture.right).toBeLessThanOrEqual(around.right + 0.01);
      expect(picture.top).toBeGreaterThanOrEqual(around.top - 0.01);
      expect(picture.bottom).toBeLessThanOrEqual(around.bottom + 0.01);
    }
    await h.act(() => h.client.undo());
    expect(await Promise.all(ids.map((id) => pictureBox(h, id)))).toEqual(
      before,
    );
  });

  test("Auto-fit without a rule says the picture stays; a picture that cannot be read leaves the frames undrawn", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    await h.settle();
    expect(preview(h)).toBeNull();
    expect(h.root.querySelectorAll("[data-fit-preview] img")).toHaveLength(0);
    expect(choice(h, "FillProportionally").textContent).toContain(
      "Cover the frame, trim what hangs over",
    );
    await h.click(autoFitSwitch(h));
    expect(note(h)).toBe(
      "Choose a resize rule: without one the picture stays where it is.",
    );
  });

  test("Reset crop writes the four sides back to zero", async () => {
    covers("panel:paged.frame-fitting");
    const h = await mount();
    await h.select([h.scene.imageFrame]);
    const reset = () =>
      h.root.querySelector<HTMLButtonElement>("[data-reset-crop]")!;
    expect(reset().disabled).toBe(true);
    await h.typeInto(boundsCell(h, "frameFittingCrops", "R"), "12");
    expect(reset().disabled).toBe(false);
    const from = h.mark();
    await h.click(reset());
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.imageFrame), "frameFittingCrops", bounds([0, 0, 0, 0])),
    ] as never);
    expect(reset().disabled).toBe(true);
  });
});

describe("the part of a picture a frame shows", () => {
  test("is cut at the focal point, on one axis", () => {
    const wide = { width: 200, height: 100 };
    const square = { width: 50, height: 50 };
    expect(shownPart(wide, square, 5)).toEqual({
      left: 0.5,
      top: 0,
      width: 0.5,
      height: 1,
    });
    expect(shownPart(square, wide, 0)).toEqual({
      left: 0,
      top: 0,
      width: 1,
      height: 0.5,
    });
  });

  test("a place on the picture takes the nearest of the nine points", () => {
    expect(nearestFocal(0.1, 0.1)).toBe(0);
    expect(nearestFocal(0.5, 0.6)).toBe(4);
    expect(nearestFocal(1.4, 0.5)).toBe(5);
    expect(nearestFocal(0.9, -2)).toBe(2);
  });
});
