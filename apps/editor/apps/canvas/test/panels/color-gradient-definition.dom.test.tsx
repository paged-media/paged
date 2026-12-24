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

// Color ▸ Gradients ▸ Edit gradient… (paged.color, Direct Layout 19.06;
// was the Gradient options panel, paged.gradient-options, and the
// Gradients panel's ramp editor): a gradient's shared definition as a
// drawer that loads on demand. Every edit is a draft until Update
// gradient, which writes ONE editGradient (one undo step); Cancel writes
// nothing. Dragging a stop or a midpoint on the ramp is browser work.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import { ColorPanel } from "../../src/panels/color/color-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { foldScene, type FoldScene } from "./support/fold-shadow";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

type H = PanelHarness<FoldScene>;

const q = <T extends HTMLElement = HTMLElement>(h: H, sel: string) =>
  h.root.querySelector<T>(sel);

type Edit = {
  op: string;
  args: {
    gradientId: string;
    spec: {
      name: string;
      kind: string;
      stops: Array<{
        stopColor: string;
        locationPct: number;
        midpointPct: number | null;
        opacityPct?: number;
        color?: { space: string; value: number[] };
      }>;
    };
  };
};
const sent = (h: H, from: number) => h.mutations(from) as unknown as Edit[];

/** Select page 1's frame, open Gradients and Edit gradient…: the drawer
 *  of Fold shadow. */
async function openDefinition(h: H) {
  await h.select([h.scene.uses[0]!.frame]);
  await h.click(q(h, '[data-color-picker-tab-button="gradients"]')!);
  await settleTimers(h);
  expect(q(h, "[data-gradient-definition]")).toBeNull();
  const edit = q(h, '[data-action="edit-gradient"]')!;
  expect(edit.getAttribute("data-edit-target")).toBe(h.scene.gradient);
  await h.click(edit);
  await settleTimers(h);
  await settleTimers(h);
  expect(
    q(h, "[data-gradient-definition]")?.getAttribute(
      "data-gradient-definition",
    ),
  ).toBe(h.scene.gradient);
}

/** Select a stop on the ramp from the keyboard. */
async function selectStop(h: H, i: number) {
  q(h, `[data-ramp-stop="${i}"]`)!.focus();
  await h.user.keyboard("{Enter}");
  await h.settle();
  expect(q(h, "[data-gradient-stop]")?.getAttribute("data-gradient-stop")).toBe(
    String(i),
  );
}

const mount = () =>
  mountPanel(ColorPanel, { id: "paged.color", scene: foldScene });

describe("Color ▸ Gradients ▸ Edit gradient…", () => {
  test("the drawer shows the definition: the name, the type and the stops in order", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    expect(q<HTMLInputElement>(h, "[data-gradient-name]")!.value).toBe(
      "Fold shadow",
    );
    expect(
      q(h, '[data-gradient-kind="linear"]')?.getAttribute("data-active"),
    ).toBe("true");
    expect(h.root.querySelectorAll("[data-ramp-stop]")).toHaveLength(3);
    expect(q(h, "[data-gradient-stop-label]")?.textContent).toBe("Stop 1 of 3");
    expect(q(h, "[data-gradient-placement]")?.textContent).toContain(
      "Angle and length belong to each placement.",
    );
  });

  test("a stop's swatch, position, midpoint and opacity are a draft: nothing is written until Update gradient, which writes them as one edit", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    const before = await h.client.gradientDetail(h.scene.gradient);
    const from = h.mark();
    await selectStop(h, 0);
    await h.choose(q(h, "[data-gradient-stop-swatch]")!, h.scene.signalRed);
    await h.typeInto(
      q<HTMLInputElement>(h, "[data-gradient-stop-midpoint]")!,
      "30",
    );
    await h.typeInto(
      q<HTMLInputElement>(h, "[data-gradient-stop-opacity]")!,
      "60",
    );
    expect(sent(h, from)).toEqual([]);
    expect(await h.client.gradientDetail(h.scene.gradient)).toEqual(before);
    expect(
      q(h, "[data-gradient-draft]")?.getAttribute("data-gradient-draft"),
    ).toBe("dirty");
    await h.click(q(h, '[data-action="gradient-update"]')!);
    await settleTimers(h);
    const edits = sent(h, from);
    expect(edits.map((m) => m.op)).toEqual(["editGradient"]);
    expect(edits[0]!.args.spec.stops[0]).toMatchObject({
      stopColor: h.scene.signalRed,
      locationPct: 0,
      midpointPct: 30,
      opacityPct: 60,
    });
    const after = await h.client.gradientDetail(h.scene.gradient);
    expect(after?.stops[0]).toMatchObject({
      stopColorRef: h.scene.signalRed,
      midpointPct: 30,
      opacityPct: 60,
    });
    // Update closes the drawer.
    expect(q(h, '[data-gradients-tab="list"]')).not.toBeNull();
  });

  test("the last stop has no midpoint: nothing follows it to blend into", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    await h.click(q(h, '[data-action="next-stop"]')!);
    await h.click(q(h, '[data-action="next-stop"]')!);
    expect(q(h, "[data-gradient-stop-label]")?.textContent).toBe("Stop 3 of 3");
    expect(
      q<HTMLInputElement>(h, "[data-gradient-stop-midpoint]")!.disabled,
    ).toBe(true);
    expect(q<HTMLButtonElement>(h, '[data-action="next-stop"]')!.disabled).toBe(
      true,
    );
  });

  test("Cancel drops the draft: the shared definition is as it was and nothing was written", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    const before = await h.client.gradientDetail(h.scene.gradient);
    const from = h.mark();
    await selectStop(h, 1);
    await h.typeInto(
      q<HTMLInputElement>(h, "[data-gradient-stop-position]")!,
      "48",
    );
    await h.typeInto(q<HTMLInputElement>(h, "[data-gradient-name]")!, "Other");
    await h.click(q(h, '[data-action="gradient-cancel"]')!);
    await settleTimers(h);
    expect(sent(h, from)).toEqual([]);
    expect(await h.client.gradientDetail(h.scene.gradient)).toEqual(before);
    expect(q(h, "[data-gradient-definition]")).toBeNull();
    // Opened again, it shows the definition, not the dropped draft.
    await h.click(q(h, '[data-action="edit-gradient"]')!);
    await settleTimers(h);
    expect(q<HTMLInputElement>(h, "[data-gradient-name]")!.value).toBe(
      "Fold shadow",
    );
  });

  test("with no draft the drawer follows the definition; a draft says the definition changed under it", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    const rename = (name: string) =>
      h.mutate({
        op: "editGradient",
        args: {
          gradientId: h.scene.gradient,
          spec: {
            selfId: h.scene.gradient,
            name,
            kind: "Linear",
            stops: [
              { stopColor: "Color/Black", locationPct: 0, midpointPct: null },
              {
                stopColor: h.scene.vermilion,
                locationPct: 40,
                midpointPct: null,
              },
              { stopColor: "Color/Paper", locationPct: 100, midpointPct: null },
            ],
          },
        },
      } as never);
    await rename("Fold shade");
    await settleTimers(h);
    expect(q<HTMLInputElement>(h, "[data-gradient-name]")!.value).toBe(
      "Fold shade",
    );
    await h.click(q(h, '[data-gradient-kind="radial"]')!);
    await rename("Fold shadow 2");
    await settleTimers(h);
    expect(q(h, "[data-gradient-changed-elsewhere]")).not.toBeNull();
    expect(q<HTMLInputElement>(h, "[data-gradient-name]")!.value).toBe(
      "Fold shade",
    );
  });

  test("Inline color… gives a stop its own colour, and Update writes it [color-swatches.paint-v2]", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    await selectStop(h, 0);
    await h.choose(q(h, "[data-gradient-stop-swatch]")!, "__inline__");
    expect(q(h, "[data-gradient-stop]")?.getAttribute("data-inline")).toBe(
      "true",
    );
    const picker = q<HTMLInputElement>(h, "[data-stop-inline-colour]")!;
    await h.act(() =>
      fireEvent.change(picker, { target: { value: "#ff0000" } }),
    );
    await h.click(q(h, '[data-gradient-kind="conic"]')!);
    const from = h.mark();
    await h.click(q(h, '[data-action="gradient-update"]')!);
    await settleTimers(h);
    const edits = sent(h, from);
    expect(edits).toHaveLength(1);
    expect(edits[0]!.args.spec.kind).toBe("Conic");
    expect(edits[0]!.args.spec.stops[0]).toMatchObject({
      stopColor: "",
      color: { space: "RGB", value: [255, 0, 0] },
    });
    const d = await h.client.gradientDetail(h.scene.gradient);
    expect(d?.kind).toBe("conic");
    expect(d?.stops[0]!.resolvedRgbHex.toLowerCase()).toBe("#ff0000");
  });

  test("DL-19.06 — stop 2 moved to 48% and the gradient updated: one undo step reverts it on all four pages together, and each keeps its placement angle", async () => {
    covers("panel:paged.color");
    const h = await mount();
    const s = h.scene;
    expect(s.pageIds).toHaveLength(8);
    expect(s.uses.map((u) => u.page)).toEqual([1, 3, 5, 7]);
    await openDefinition(h);

    await selectStop(h, 1);
    expect(q(h, "[data-gradient-stop-label]")?.textContent).toBe("Stop 2 of 3");
    const from = h.mark();
    await h.typeInto(
      q<HTMLInputElement>(h, "[data-gradient-stop-position]")!,
      "48",
    );
    expect(sent(h, from)).toEqual([]);
    await h.click(q(h, '[data-action="gradient-update"]')!);
    await settleTimers(h);
    const edits = sent(h, from);
    expect(edits.map((m) => m.op)).toEqual(["editGradient"]);
    expect(edits[0]!.args.spec.stops.map((t) => t.locationPct)).toEqual([
      0, 48, 100,
    ]);

    // One definition: every page's frame shows stop 2 at 48%.
    const at = async () =>
      (await h.client.gradientDetail(s.gradient))!.stops.map(
        (t) => t.locationPct,
      );
    expect(await at()).toEqual([0, 48, 100]);
    for (const use of s.uses) {
      expect(await h.get(use.address, "frameFillColor")).toEqual({
        type: "colorRef",
        value: s.gradient,
      });
    }

    // Undo once: the definition reverts, for all four pages at once, and
    // each placement keeps its angle (the update wrote none of them).
    await h.act(() => h.client.undo());
    await settleTimers(h);
    expect(await at()).toEqual([0, 40, 100]);
    for (const use of s.uses) {
      expect(await h.get(use.address, "frameFillColor")).toEqual({
        type: "colorRef",
        value: s.gradient,
      });
      expect(await h.get(use.address, "frameGradientFillAngle")).toMatchObject({
        value: use.angle,
      });
      expect(await h.get(use.address, "frameGradientFillLength")).toMatchObject(
        { value: use.length },
      );
    }
    expect(new Set(s.uses.map((u) => u.angle)).size).toBe(4);
  });

  test("Reverse mirrors the stops, Add stop puts one halfway to the next, Remove stop keeps two at least: one edit on Update", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    await h.click(q(h, '[data-action="reverse-gradient"]')!);
    await selectStop(h, 0);
    await h.click(q(h, '[data-action="add-stop"]')!);
    expect(h.root.querySelectorAll("[data-ramp-stop]")).toHaveLength(4);
    expect(q(h, "[data-gradient-stop-label]")?.textContent).toBe("Stop 2 of 4");
    await h.click(q(h, '[data-action="remove-stop"]')!);
    await h.click(q(h, '[data-action="remove-stop"]')!);
    await h.click(q(h, '[data-action="remove-stop"]')!);
    expect(h.root.querySelectorAll("[data-ramp-stop]")).toHaveLength(2);
    const remove = q<HTMLButtonElement>(h, '[data-action="remove-stop"]')!;
    expect(remove.disabled).toBe(true);
    expect(remove.title).toBe("A gradient keeps at least two stops.");
    const from = h.mark();
    await h.click(q(h, '[data-action="gradient-update"]')!);
    await settleTimers(h);
    const edits = sent(h, from);
    expect(edits).toHaveLength(1);
    expect(edits[0]!.args.spec.stops).toHaveLength(2);
    // Reversed: Paper 0, Vermilion 60, Black 100; the stop added at 30
    // and Paper removed again leave Vermilion and Black.
    expect(
      edits[0]!.args.spec.stops.map((t) => [t.stopColor, t.locationPct]),
    ).toEqual([
      [h.scene.vermilion, 60],
      ["Color/Black", 100],
    ]);
  });

  // UX audit F-22 (PN-156, PN-166): the ramp's stops and the stop's swatch
  // are named by the swatch's name, never its IDML id.
  test("PN-156 (UX F-22): the stops are named by their swatch's name, not its id", async () => {
    covers("panel:paged.color");
    const h = await mount();
    await openDefinition(h);
    const names = [...h.root.querySelectorAll("[data-ramp-stop]")].map(
      (b) => b.getAttribute("title") ?? "",
    );
    expect(names).toHaveLength(3);
    expect(names.some((n) => n.includes("Color/"))).toBe(false);
    expect(names[1]).toContain("Vermilion");
  });

  test("Delete gradient asks first, then removes it from the document", async () => {
    covers("panel:paged.color", "command:paged.core.deleteGradient");
    const h = await mount();
    await openDefinition(h);
    await h.click(q(h, '[data-action="delete-gradient"]')!);
    const confirm = h.root.ownerDocument.querySelector<HTMLButtonElement>(
      "[data-confirm-action]",
    );
    expect(confirm).not.toBeNull();
    await h.click(confirm!);
    await settleTimers(h);
    const ids = (
      (await h.client.collection("gradients")) as Array<{ selfId: string }>
    ).map((g) => g.selfId);
    expect(ids).not.toContain(h.scene.gradient);
  });
});
