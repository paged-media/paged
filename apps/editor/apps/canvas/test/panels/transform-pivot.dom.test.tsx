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

// Transform and the bar's rotation over the real engine (Direct Layout
// 18.16 and 22.05; editor ADR 1254): the Transform panel labels the
// object's own size apart from the box it covers on the page, and a turn
// goes about the editor's one reference point, from the panel and from the
// bar alike. Customize quick controls (the `paged.control` panel under
// Direct Layout) pins Rotation to the object bar; the pin keeps its place
// through a visit to the text, and the pinned field, the bar and the
// Transform panel write and read one rotation.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { ElementId, Mutation } from "@paged-media/client";
import {
  chooseDirectLayout,
  createEditorScope,
  DIRECT_LAYOUT_FEATURE,
  documentUnitStore,
  referencePointOf,
  setReferenceOrigin,
  useRegistries,
} from "@paged-media/shell";
import {
  BAR_CONTEXT,
  barArrangementOf,
  ControlBar,
} from "@paged-media/shell/control-bar-ui";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { composedBox } from "../../src/panels/geometry/page-box";
import { ObjectTransformPanel } from "../../src/panels/geometry/object-transform-panel";
import { ControlPanel } from "../../src/panels/inspector/control-panel";
import { apply, newestStory, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const MM = 72 / 25.4;

/** A 40 × 20 mm rectangle centred at 58, 42 mm ("Folio badge"), and a text
 *  frame with a story. */
interface PivotScene {
  badge: ElementId;
  textFrame: ElementId;
  storyId: string;
}

const pivotScene: SceneBuilder<PivotScene> = async ({ client, handle }) => {
  const pageId = handle.pageIds[0]!;
  const cx = 58 * MM;
  const cy = 42 * MM;
  const w = 40 * MM;
  const h = 20 * MM;
  const made = await apply(client, {
    op: "insertFrame",
    args: { pageId, bounds: [cy - h / 2, cx - w / 2, cy + h / 2, cx + w / 2] },
  } as Mutation);
  const text = await apply(client, {
    op: "insertTextFrame",
    args: { pageId, bounds: [300, 72, 420, 300] },
  } as Mutation);
  const storyId = await newestStory(client);
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text: "The shape of paper" },
  } as Mutation);
  return {
    badge: made.createdId!,
    textFrame: text.createdId!,
    storyId,
  };
};

type H = PanelHarness<PivotScene>;

/** The Transform panel beside the Direct Layout bar. */
function TransformAndBar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  return (
    <>
      <ControlBar width={1680} />
      <ObjectTransformPanel />
    </>
  );
}

/** The same, with Customize quick controls (Direct Layout's Control). */
function CustomizeTransformAndBar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  return (
    <>
      <ControlBar width={1680} />
      <ControlPanel />
      <ObjectTransformPanel />
    </>
  );
}

async function mount(customize = false): Promise<H> {
  // The bar's arrangement and the unit are stored: each test starts afresh.
  localStorage.clear();
  const scope = createEditorScope();
  if (customize)
    chooseDirectLayout(scope, { [DIRECT_LAYOUT_FEATURE]: true }, undefined);
  const h = (await mountPanel(
    customize ? CustomizeTransformAndBar : TransformAndBar,
    { id: "paged.object-transform", scene: pivotScene, scope },
  )) as H;
  await h.act(() => documentUnitStore(h.scope).set("mm"));
  return h;
}

/** Where the object is: its page box, its centre and its own size, in mm,
 *  read from the engine. */
async function placed(h: H, id: ElementId) {
  const [g] = await h.client.elementGeometry([id]);
  const box = composedBox(g!.bounds, g!.itemTransform);
  const [top, left, bottom, right] = g!.bounds as number[];
  const mm = (pt: number) => Math.round((pt / MM) * 100) / 100;
  return {
    centre: [mm((box.left + box.right) / 2), mm((box.top + box.bottom) / 2)],
    page: [mm(box.right - box.left), mm(box.bottom - box.top)],
    own: [mm(right! - left!), mm(bottom! - top!)],
  };
}

const panel = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-object-transform-panel]")!;
const pageBounds = (h: H) =>
  panel(h).querySelector("[data-page-bounds-value]")!.textContent;
const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const barRotation = (h: H) =>
  bar(h).querySelector<HTMLInputElement>(
    '[data-control-field="paged.layout.rotation"] input',
  );

/** Type into the panel's rotation dial (click its value, type, Enter). */
async function typeRotation(h: H, value: string) {
  const dial = panel(h).querySelector<HTMLElement>(
    '[data-smart-dial="Rotation"]',
  )!;
  await h.click(dial.querySelector("button")!);
  const input = dial.querySelector("input")!;
  await h.user.clear(input);
  await h.user.type(input, `${value}{Enter}`);
  await h.settle();
}

async function angle(h: H, id: ElementId): Promise<number> {
  const read = (await h.get(
    `${id.kind}:${String(id.id)}`,
    "frameRotationAngle",
  )) as { value: number };
  // + 0: a turn back to 0 may read -0.
  return Math.round(read.value * 1000) / 1000 + 0;
}

describe("Transform (paged.object-transform)", () => {
  test("DL-18.16 — Rotate a 40 × 20 mm rectangle 90° around its center: the center stays at 58, 42 mm, its own size is unchanged and its page bounds become 20 × 40 mm", async () => {
    covers("panel:paged.object-transform");
    const h = await mount();
    await h.select([h.scene.badge]);
    await h.act(() => setReferenceOrigin(referencePointOf(h.scope), 4));
    await h.settle();
    // Two labels: the object's own size, and the page-aligned box.
    expect(
      panel(h).querySelector("[data-object-size-label]")!.textContent,
    ).toBe("Object size");
    expect(
      panel(h).querySelector("[data-page-bounds-readout] span")!.textContent,
    ).toBe("Page bounds");
    expect(pageBounds(h)).toBe("40 × 20 mm");
    expect(await placed(h, h.scene.badge)).toEqual({
      centre: [58, 42],
      page: [40, 20],
      own: [40, 20],
    });

    const undoBefore = (await h.client.undoLog(0)).undoLen;
    await typeRotation(h, "90");
    expect(await angle(h, h.scene.badge)).toBe(90);
    // The centre held, the own size too; the page box turned.
    expect(await placed(h, h.scene.badge)).toEqual({
      centre: [58, 42],
      page: [20, 40],
      own: [40, 20],
    });
    expect(pageBounds(h)).toBe("20 × 40 mm");
    const size = (name: string) =>
      panel(h).querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!
        .value;
    expect([size("width"), size("height")]).toEqual(["40 mm", "20 mm"]);
    // One step: undo puts it back where it was.
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
    await h.client.undo();
    await h.settle();
    expect(await placed(h, h.scene.badge)).toEqual({
      centre: [58, 42],
      page: [40, 20],
      own: [40, 20],
    });

    // The bar turns about the same point: 90° from the bar, then Reset
    // rotation from the panel, and the centre never moves.
    await h.typeInto(barRotation(h)!, "90");
    await h.settle();
    expect(await angle(h, h.scene.badge)).toBe(90);
    expect((await placed(h, h.scene.badge)).centre).toEqual([58, 42]);
    expect(pageBounds(h)).toBe("20 × 40 mm");
    await h.click(panel(h).querySelector("[data-reset-rotation]")!);
    await h.settle();
    expect(await angle(h, h.scene.badge)).toBe(0);
    expect(await placed(h, h.scene.badge)).toEqual({
      centre: [58, 42],
      page: [40, 20],
      own: [40, 20],
    });
  });

  test("another reference point turns about that point: the top-left corner stays where it is", async () => {
    covers("panel:paged.object-transform");
    const h = await mount();
    await h.select([h.scene.badge]);
    await h.act(() => setReferenceOrigin(referencePointOf(h.scope), 0));
    await h.settle();
    const [g] = await h.client.elementGeometry([h.scene.badge]);
    const [top, left] = g!.bounds as number[];
    await typeRotation(h, "30");
    const [after] = await h.client.elementGeometry([h.scene.badge]);
    const [a, b, c, d, tx, ty] = after!.itemTransform ?? [1, 0, 0, 1, 0, 0];
    const [t2, l2] = after!.bounds as number[];
    const x = a! * l2! + c! * t2! + tx!;
    const y = b! * l2! + d! * t2! + ty!;
    expect(x).toBeCloseTo(left!, 3);
    expect(y).toBeCloseTo(top!, 3);
    expect(await angle(h, h.scene.badge)).toBe(30);
  });
});

describe("Customize quick controls (paged.control under Direct Layout)", () => {
  test("DL-22.05 — Pin Rotation, enter a story and return to the frame: its position and angle survive, and a change updates the single shared rotation value", async () => {
    covers("panel:paged.control");
    const h = await mount(true);
    await h.select([h.scene.badge]);
    await h.settle();
    const customize = () =>
      h.root.querySelector<HTMLElement>("[data-customize-panel]")!;
    const order = () =>
      [...customize().querySelectorAll("[data-customize-entry]")].map((e) =>
        e.getAttribute("data-customize-entry"),
      );
    const entries = () =>
      [
        ...bar(h).querySelectorAll<HTMLElement>(":scope > [data-bar-entry]"),
      ].map((e) => e.getAttribute("data-bar-entry"));
    // A first angle, from the Transform panel.
    await typeRotation(h, "15");
    // Pin Rotation from search, then move it to the front by keyboard.
    await h.user.type(
      customize().querySelector<HTMLInputElement>("[data-customize-search]")!,
      "Rot",
    );
    await h.settle();
    const from = h.mark();
    await h.click(
      customize().querySelector('[data-pin-control="paged.layout.rotation"]')!,
    );
    expect(h.mutations(from)).toEqual([]);
    const pinned = "pin:paged.layout.rotation";
    for (let i = order().indexOf(pinned); i > 0; i -= 1) {
      customize()
        .querySelector<HTMLElement>(`[data-move-up="${pinned}"]`)!
        .focus();
      await h.user.keyboard("{Enter}");
      await h.settle();
    }
    expect(order()[0]).toBe(pinned);
    expect(entries()[0]).toBe(pinned);
    const shown = () =>
      bar(h).querySelector<HTMLInputElement>(
        `[data-bar-entry="${pinned}"] [data-control-field="paged.layout.rotation"] input`,
      );
    expect(shown()!.value).toMatch(/^15/);

    // Into the story: the text bar, no Rotation.
    await h.selectText(h.scene.storyId, 0, 9);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.text);
    expect(order()).not.toContain(pinned);
    expect(shown()).toBeNull();

    // Back to the frame: the pin in its place, the angle as it was.
    await h.leaveText();
    await h.select([h.scene.badge]);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-context")).toBe(BAR_CONTEXT.object);
    expect(order()[0]).toBe(pinned);
    expect(entries()[0]).toBe(pinned);
    expect(shown()!.value).toMatch(/^15/);
    expect(barArrangementOf(h.scope).get()[BAR_CONTEXT.object]?.pins).toEqual([
      "paged.layout.rotation",
    ]);

    // One rotation: typed in the pinned field, it is the model's, the
    // Transform panel's and the bar's other Rotation field's.
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    await h.typeInto(shown()!, "40");
    await h.settle();
    expect(await angle(h, h.scene.badge)).toBe(40);
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
    expect(
      panel(h).querySelector('[data-smart-dial="Rotation"]')!.textContent,
    ).toContain("+40");
    const fields = [
      ...bar(h).querySelectorAll<HTMLInputElement>(
        '[data-control-field="paged.layout.rotation"] input',
      ),
    ].map((i) => i.value);
    expect(fields.length).toBeGreaterThan(0);
    for (const v of fields) expect(v).toMatch(/^40/);
  });
});
