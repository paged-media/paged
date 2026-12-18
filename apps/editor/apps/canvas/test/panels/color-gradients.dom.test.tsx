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

// Color ▸ Gradients (paged.color, Direct Layout 19.07; was the Gradients
// panel, paged.gradients): the document's gradients in the shell's one
// chooser, applied to the colour destination; the selected objects' own
// placement (angle, length, the fill's start, where the handles stand, a
// stroke's mapping); Create from fill… through the typed core command form;
// Edit gradient… opening the shared definition. Dragging the handles on the
// page is browser work.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { ComponentType } from "react";

import { CoreCommandDialog } from "../../src/commands/core-command-dialog";
import { ColorPanel } from "../../src/panels/color/color-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { foldScene, type FoldScene } from "./support/fold-shadow";
import { runCoreCommand, settleTimers } from "./support/styles";

afterEach(unmountAll);

function WithForm() {
  return (
    <>
      <ColorPanel />
      <CoreCommandDialog />
    </>
  );
}

type Any = PanelHarness<unknown>;

const q = <T extends HTMLElement = HTMLElement>(h: Any, sel: string) =>
  h.root.querySelector<T>(sel);

/** Open the Gradients tab and wait for it to load. */
async function openGradients(h: Any) {
  await h.click(q(h, '[data-color-picker-tab-button="gradients"]')!);
  await settleTimers(h);
  expect(q(h, '[data-gradients-list="ready"]')).not.toBeNull();
}

const row = (h: Any, id: string) =>
  q(h, `[data-chooser-option="${CSS.escape(id)}"]`);

const PT_PER_MM = 72 / 25.4;

describe("Color ▸ Gradients: the list", () => {
  test("the tab loads on demand: nothing of it is mounted before it opens", async () => {
    covers("panel:paged.color");
    const h = await mountPanel(ColorPanel, {
      id: "paged.color",
      scene: richScene,
    });
    expect(q(h, "[data-gradients-tab]")).toBeNull();
    await openGradients(h);
    expect(row(h, (h.scene as RichScene).gradient)).not.toBeNull();
    expect(
      q(h, '[data-color-picker-view="color"]')?.hasAttribute("hidden"),
    ).toBe(true);
  });

  test("a press applies the gradient to the destination: the frame's fill, then with Stroke its stroke", async () => {
    covers("panel:paged.color");
    const h = await mountPanel(ColorPanel, {
      id: "paged.color",
      scene: richScene,
    });
    const s = h.scene as RichScene;
    const rect = `rectangle:${String(s.rect.id)}`;
    await h.select([s.rect]);
    await openGradients(h);
    const from = h.mark();
    await h.click(row(h, s.gradient)!);
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: rect,
          path: "frameFillColor",
          value: { type: "colorRef", value: s.gradient },
        },
      },
    ] as never);
    expect(q(h, "[data-gradient-current]")?.textContent).toBe("Fill · Fade");
    await h.click(q(h, '[data-color-destination="stroke"]')!);
    await h.click(row(h, s.gradient)!);
    expect(await h.get(rect, "frameStrokeColor")).toEqual({
      type: "colorRef",
      value: s.gradient,
    });
    // The stroke's mapping: Within by default, Along one undo step.
    const mode = q(h, "[data-gradient-stroke-mode-row]")!;
    expect(
      mode
        .querySelector('[data-gradient-stroke-mode="Within"]')
        ?.getAttribute("data-active"),
    ).toBe("true");
    await h.click(mode.querySelector('[data-gradient-stroke-mode="Along"]')!);
    expect(await h.get(rect, "frameGradientStrokeMode")).toEqual({
      type: "text",
      value: "Along",
    });
    await h.act(() => h.client.undo());
    expect(await h.get(rect, "frameGradientStrokeMode")).toEqual({
      type: "text",
      value: "Within",
    });
  });

  test("nothing selected: a press applies nowhere and the destination says why", async () => {
    covers("panel:paged.color");
    const h = await mountPanel(ColorPanel, {
      id: "paged.color",
      scene: richScene,
    });
    await openGradients(h);
    const from = h.mark();
    await h.click(row(h, (h.scene as RichScene).gradient)!);
    expect(h.mutations(from)).toEqual([]);
    expect(q(h, "[data-gradients-blocked]")?.textContent).toContain(
      "New object default",
    );
    expect(q(h, "[data-gradient-placement]")).toBeNull();
  });

  test("a document without gradients says so, and Edit gradient… says why it is off", async () => {
    covers("panel:paged.color");
    const h = await mountPanel(ColorPanel, { id: "paged.color" });
    await openGradients(h).catch(() => undefined);
    await settleTimers(h);
    expect(q(h, "[data-gradients-empty]")).not.toBeNull();
    const edit = q<HTMLButtonElement>(h, '[data-action="edit-gradient"]')!;
    expect(edit.disabled).toBe(true);
    expect(edit.title).toBe("This document has no gradients.");
  });

  test("Create from fill… opens core.createGradient's form with a ramp from the frame's fill to Paper; each run is its own gradient", async () => {
    covers("panel:paged.color", "command:paged.core.createGradient");
    const h = await mountPanel(WithForm as ComponentType<never>, {
      id: "paged.color",
      scene: richScene,
    });
    const s = h.scene as RichScene;
    await h.mutate({
      op: "set",
      args: {
        address: `rectangle:${String(s.rect.id)}`,
        path: "frameFillColor",
        value: { type: "colorRef", value: s.red },
      },
    } as never);
    await h.select([s.rect]);
    await openGradients(h);
    const before = (await h.client.collection("gradients")).length;
    const press = () =>
      h.click(q(h, '[data-core-command-button="createGradient"]')!);
    await press();
    const from = h.mark();
    await runCoreCommand(h);
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { spec: Record<string, unknown> };
    }>;
    expect(sent.map((m) => m.op)).toEqual(["createGradient"]);
    expect(sent[0]!.args.spec).toMatchObject({
      name: "New gradient",
      kind: "Linear",
      stops: [
        { stopColor: s.red, locationPct: 0 },
        { stopColor: "Color/Paper", locationPct: 100 },
      ],
    });
    await press();
    await runCoreCommand(h);
    const ids = (
      (await h.client.collection("gradients")) as Array<{ selfId: string }>
    ).map((g) => g.selfId);
    expect(ids.length).toBe(before + 2);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("Color ▸ Gradients: the placement", () => {
  const mount = () =>
    mountPanel(ColorPanel, { id: "paged.color", scene: foldScene });

  test("text selected: the placement is a frame's, and the tab says so", async () => {
    covers("panel:paged.color");
    const h = await mount();
    const s = h.scene as FoldScene;
    await h.selectText(s.headlineStory, 0, s.headlineEnd);
    await openGradients(h);
    expect(q(h, '[data-gradient-placement="text"]')).not.toBeNull();
    expect(h.hasField("frameGradientFillAngle")).toBe(false);
  });

  test("Angle and Length are each one write on the frame, and leave the shared definition alone", async () => {
    covers("panel:paged.color");
    const h = await mount();
    const s = h.scene as FoldScene;
    const use = s.uses[0]!;
    await h.select([use.frame]);
    await openGradients(h);
    const detail = await h.client.gradientDetail(s.gradient);
    const from = h.mark();
    await h.typeInto("frameGradientFillAngle", "45");
    await h.typeInto("frameGradientFillLength", "150");
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { address: string; path: string };
    }>;
    expect(sent.map((m) => [m.op, m.args.path])).toEqual([
      ["set", "frameGradientFillAngle"],
      ["set", "frameGradientFillLength"],
    ]);
    expect(await h.get(use.address, "frameGradientFillAngle")).toMatchObject({
      value: 45,
    });
    expect(await h.client.gradientDetail(s.gradient)).toEqual(detail);
  });

  test("the start is the frame's own: two fields, one write of the point", async () => {
    covers("panel:paged.color");
    const h = await mount();
    const use = (h.scene as FoldScene).uses[1]!;
    await h.select([use.frame]);
    await openGradients(h);
    expect(
      q(h, "[data-gradient-start]")?.getAttribute("data-gradient-start"),
    ).toBe(`${use.start[0]} ${use.start[1]}`);
    const from = h.mark();
    await h.typeInto(
      q<HTMLInputElement>(h, "[data-gradient-start-x]")!,
      "50 pt",
    );
    expect(h.mutations(from)).toHaveLength(1);
    expect(await h.get(use.address, "frameGradientFillStart")).toEqual({
      type: "lengths",
      value: [50, use.start[1]],
    });
  });

  test("DL-19.07 — on page 7, length 72 mm and angle 24°: the start stays, the end handle moves to 72 mm at 24°, and another use of Fold shadow keeps its geometry", async () => {
    covers("panel:paged.color");
    const h = await mount();
    const s = h.scene as FoldScene;
    const page7 = s.uses.find((u) => u.page === 7)!;
    const page3 = s.uses.find((u) => u.page === 3)!;
    expect(s.pageIds).toHaveLength(8);
    await h.select([page7.frame]);
    await openGradients(h);
    expect(q(h, "[data-gradient-current]")?.textContent).toBe(
      "Fill · Fold shadow",
    );
    const definition = await h.client.gradientDetail(s.gradient);

    await h.typeInto("frameGradientFillLength", "72 mm");
    await h.typeInto("frameGradientFillAngle", "24");

    const length = (await h.get(page7.address, "frameGradientFillLength")) as {
      value: number;
    };
    expect(length.value).toBeCloseTo(72 * PT_PER_MM, 3);
    expect(await h.get(page7.address, "frameGradientFillAngle")).toMatchObject({
      value: 24,
    });
    // The start is where it was; the far end moved.
    expect(await h.get(page7.address, "frameGradientFillStart")).toEqual({
      type: "lengths",
      value: page7.start,
    });
    const handles = q(h, "[data-gradient-handles]")!;
    const r = (24 * Math.PI) / 180;
    const L = 72 * PT_PER_MM;
    expect(handles.getAttribute("data-gradient-handle-start")).toBe(
      `${page7.start[0].toFixed(2)} ${page7.start[1].toFixed(2)}`,
    );
    expect(handles.getAttribute("data-gradient-handle-end")).toBe(
      `${(page7.start[0] + L * Math.cos(r)).toFixed(2)} ${(page7.start[1] - L * Math.sin(r)).toFixed(2)}`,
    );

    // Another use of Fold shadow, on page 3: its own placement, unchanged.
    await h.select([page3.frame]);
    await settleTimers(h);
    expect(q(h, "[data-gradient-current]")?.textContent).toBe(
      "Fill · Fold shadow",
    );
    expect(await h.get(page3.address, "frameGradientFillAngle")).toMatchObject({
      value: page3.angle,
    });
    expect(await h.get(page3.address, "frameGradientFillLength")).toMatchObject(
      { value: page3.length },
    );
    expect(await h.get(page3.address, "frameGradientFillStart")).toEqual({
      type: "lengths",
      value: page3.start,
    });
    const r3 = (page3.angle * Math.PI) / 180;
    expect(
      q(h, "[data-gradient-handles]")!.getAttribute("data-gradient-handle-end"),
    ).toBe(
      `${(page3.start[0] + page3.length * Math.cos(r3)).toFixed(2)} ${(page3.start[1] - page3.length * Math.sin(r3)).toFixed(2)}`,
    );
    // The shared definition was never written.
    expect(await h.client.gradientDetail(s.gradient)).toEqual(definition);
  });
});
