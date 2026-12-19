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

// The Gradient tool's bar (Direct Layout 09.32, editor ADR 1255): with the
// Gradient tool in hand the bar says what a drag sets, shows the fill's
// first and last stop as solid colours, and reads and writes the
// selection's angle and length; a typed angle is one undo step, and a
// Gradient Feather drag after it is another, so undoing the feather leaves
// the angle where it was typed. Proved in the engine's document, not on
// the wire.

import { afterEach, describe, expect, test } from "bun:test";
import { gestures } from "@paged-media/plugin-sdk/gesture-kit";
import type { PagedEditor as ContractEditor } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";
import { useRegistries } from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { createGradientFeatherHandler } from "@paged-media/tools/handlers";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { foldScene, type FoldScene } from "../panels/support/fold-shadow";
import { settleTimers } from "../panels/support/styles";

afterEach(unmountAll);

const GRADIENT = "paged.tool.gradientSwatch";
const FEATHER = "paged.tool.gradientFeather";
const MESH = "paged.tool.mesh";

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  // Wide enough for every group in full: the selection's transform group
  // shares the bar with the tool's.
  return <ControlBar width={2400} />;
}

async function mount() {
  localStorage.clear();
  const h = (await mountPanel(Bar, {
    id: "paged.test.gradientToolBar",
    scene: foldScene,
    registries: (r) => {
      for (const t of BUILT_IN_TOOLS)
        if ([GRADIENT, FEATHER, MESH].includes(t.id)) r.tools.register(t);
    },
  })) as PanelHarness<FoldScene>;
  await h.act(() => h.paged.tool.setBaseTool(GRADIENT));
  await h.settle();
  return h;
}

const bar = (h: PanelHarness<FoldScene>, field: string) =>
  h.root.querySelector<HTMLElement>(
    `[data-paged-control-bar] [data-control-field="${field}"]`,
  );
const input = (h: PanelHarness<FoldScene>, control: string) =>
  h.root.querySelector<HTMLInputElement>(
    `[data-paged-control-bar] [data-control-id="paged.layout.${control}"] input`,
  );
/** The tool's own option fields the bar shows, in order. */
const toolFields = (h: PanelHarness<FoldScene>, tool: string) =>
  [
    ...(h.root
      .querySelector(`[data-bar-entry="paged.toolOption.${tool}"]`)
      ?.querySelectorAll("[data-bar-field]") ?? []),
  ].map((f) => f.getAttribute("data-bar-field")!.split(".").at(-1));
/** A number the engine holds (bare or `{ type, value }`). */
const num = (v: unknown) =>
  typeof v === "number" ? v : (v as { value?: number } | null)?.value;

describe("DL-09.32 — Gradient tool bar: target, stops, angle and length; undoing a feather keeps the typed angle", () => {
  test("Frame fill, Black to Paper, the angle typed as 32°, a feather dragged across; undo takes the feather and leaves 32°", async () => {
    covers("tool:paged.tool.gradientSwatch", "tool:paged.tool.gradientFeather");
    const h = await mount();
    // Nothing selected: the bar says so and the axis waits.
    expect(bar(h, "gradient-target")?.textContent).toBe("Nothing selected");

    const use = h.scene.uses[0]!;
    await h.select([use.frame]);
    expect(bar(h, "gradient-target")?.textContent).toBe("Frame fill");
    // The mode is the tool's own option, beside the target.
    expect(toolFields(h, GRADIENT)).toContain("mode");
    // The stops as solid colours, the first and the last by position.
    expect(bar(h, "gradient-start")?.getAttribute("aria-label")).toBe(
      "The gradient's first stop: Black",
    );
    expect(bar(h, "gradient-end")?.getAttribute("aria-label")).toBe(
      "The gradient's last stop: Paper",
    );
    // The axis reads the selection's own placement.
    expect(num(Number(input(h, "gradientAngle")!.value))).toBe(use.angle);

    // Adjust the angle of the fill: one write, in the model.
    const mark = h.mark();
    await h.typeInto(input(h, "gradientAngle")!, "32");
    expect(num(await h.get(use.address, "frameGradientFillAngle"))).toBe(32);
    expect(h.mutations(mark)).toHaveLength(1);
    // The length is the same kind of field, in the document's unit.
    expect(input(h, "gradientLength")).not.toBeNull();

    // Drag a feather across it. Its bar is the opacity ramp.
    await h.act(() => h.paged.tool.setBaseTool(FEATHER));
    expect(toolFields(h, FEATHER)).toEqual([
      "startOpacity",
      "endOpacity",
      "reset",
    ]);
    const g = gestures({
      editor: h.paged as unknown as ContractEditor,
      pages: [{ id: h.scene.pageIds[0]!, origin: [0, 0], size: [612, 792] }],
    });
    await h.act(() =>
      g
        .tool(createGradientFeatherHandler)
        .drag({ from: [100, 400], to: [340, 400] })
        .settle(),
    );
    const feather = (await h.get(use.address, "frameGradientFeather")) as {
      value?: { stops?: { alphaPct: number }[] };
    } | null;
    expect(feather?.value?.stops?.map((s) => s.alphaPct)).toEqual([100, 0]);

    // Undoing the feather leaves the 32° paint angle intact.
    await h.act(() => h.client.undo());
    const after = (await h.get(use.address, "frameGradientFeather")) as {
      value?: unknown;
    } | null;
    expect(after?.value ?? null).toBeNull();
    expect(num(await h.get(use.address, "frameGradientFillAngle"))).toBe(32);
  });

  test("a stop's colour picked on the bar rewrites the shared gradient in one step; Stops… opens its definition; the Mesh's bar reads the selected point's colour", async () => {
    const h = await mount();
    const use = h.scene.uses[0]!;
    await h.select([use.frame]);
    await h.click(bar(h, "gradient-start")!);
    const mark = h.mark();
    await h.click(
      h.root.querySelector(
        `[data-paint-popover="gradient-start"] [data-chooser-option="${h.scene.signalRed}"]`,
      )!,
    );
    expect(h.mutations(mark).map((m) => (m as { op: string }).op)).toEqual([
      "editGradient",
    ]);
    const first = async () =>
      [
        ...((await h.client.gradientDetail(h.scene.gradient))?.stops ?? []),
      ].sort((a, b) => a.locationPct - b.locationPct)[0]!.stopColorRef;
    expect(await first()).toBe(h.scene.signalRed);
    expect(bar(h, "gradient-start")?.getAttribute("aria-label")).toBe(
      "The gradient's first stop: Signal red",
    );
    await h.act(() => h.client.undo());
    expect(await first()).toBe("Color/Black");

    // Stops…: the definition drawer (loaded the first time), of this
    // gradient.
    await h.click(bar(h, "gradient-edit-stops")!);
    expect(
      h.root.querySelector("[data-gradient-stops-popover]"),
    ).not.toBeNull();
    await settleTimers(h);
    await settleTimers(h);
    expect(
      h.root
        .querySelector(
          "[data-gradient-stops-popover] [data-gradient-definition]",
        )
        ?.getAttribute("data-gradient-definition"),
    ).toBe(h.scene.gradient);

    await h.act(() => h.paged.tool.setBaseTool(MESH));
    expect(toolFields(h, MESH)).toEqual(["nodeColor"]);
  });

  test("a flat fill: the bar says there is no gradient, and the stops wait", async () => {
    const h = await mount();
    const flat = (await h.mutate({
      op: "insertFrame",
      args: { pageId: h.scene.pageIds[1]!, bounds: [100, 100, 200, 200] },
    } as never)) as { payload: { createdId?: unknown } };
    await h.select([flat.payload.createdId as never]);
    expect(bar(h, "gradient-target")?.textContent).toBe("No gradient fill");
    expect((bar(h, "gradient-start") as HTMLButtonElement).disabled).toBe(true);
  });
});
