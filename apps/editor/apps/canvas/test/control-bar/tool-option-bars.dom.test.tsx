/*
 * This file is part of paged (https://paged.media).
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

// The tool-option bars (editor ADR 1255): the tool in hand's options are
// controls of its context on the Direct Layout control bar, the same
// fields the rail's popover and Settings ▸ Tool options draw, over the
// same store. What the tools then do with them is
// packages/tools/test/dl-tool-option-bars.test.ts.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import { documentUnitStore, useRegistries } from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

const TOOLS = [
  "paged.tool.polygon",
  "paged.tool.pencil",
  "paged.tool.measure",
] as const;

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  return <ControlBar width={1680} />;
}

async function mount(tool: (typeof TOOLS)[number]) {
  localStorage.clear();
  const h = (await mountPanel(Bar, {
    id: "paged.test.toolOptionBars",
    registries: (r) => {
      for (const t of BUILT_IN_TOOLS)
        if ((TOOLS as readonly string[]).includes(t.id)) r.tools.register(t);
    },
  })) as PanelHarness;
  await h.act(() => h.paged.tool.setBaseTool(tool));
  await h.settle();
  return h;
}

const group = (h: PanelHarness, tool: string) =>
  h.root.querySelector<HTMLElement>(
    `[data-bar-entry="paged.toolOption.${tool}"]`,
  );
/** The option fields the bar shows for `tool`, in order. */
const fields = (h: PanelHarness, tool: string) =>
  [...(group(h, tool)?.querySelectorAll("[data-bar-field]") ?? [])].map((f) =>
    f.getAttribute("data-bar-field")!.split(".").at(-1),
  );
const input = (h: PanelHarness, key: string) =>
  h.root.querySelector<HTMLInputElement>(
    `[data-paged-control-bar] [data-tool-option="${key}"]`,
  );

describe("DL-09.30 — Polygon tool: its options on the bar; the inset shows only while Star is on and keeps its value", () => {
  test("Sides and Star on the bar, Star on shows Inset, 35% set there, Star off hides it, Star on shows 35% again; the popover's store holds the same", async () => {
    covers("tool:paged.tool.polygon", "setting:paged.tool.polygon.starInset");
    const h = await mount("paged.tool.polygon");
    const POLYGON = "paged.tool.polygon";
    expect(group(h, POLYGON)).not.toBeNull();
    expect(fields(h, POLYGON)).toEqual(["sides", "star", "reset"]);

    await h.typeInto(input(h, "sides")!, "8");
    await h.click(input(h, "star")!);
    expect(fields(h, POLYGON)).toEqual(["sides", "star", "starInset", "reset"]);
    await h.typeInto(input(h, "starInset")!, "35");
    const store = h.paged.toolSettings;
    expect(store.get(POLYGON)).toMatchObject({
      sides: 8,
      star: true,
      starInset: 35,
    });

    await h.click(input(h, "star")!);
    expect(fields(h, POLYGON)).toEqual(["sides", "star", "reset"]);
    expect(input(h, "starInset")).toBeNull();
    expect(store.getValue(POLYGON, "starInset")).toBe(35);

    await h.click(input(h, "star")!);
    expect(input(h, "starInset")!.value).toBe("35");
    expect(h.mutations()).toEqual([]);
  });

  test("a preset beside Sides sets the fields it names; Reset returns the tool's options to their defaults", async () => {
    const h = await mount("paged.tool.polygon");
    const POLYGON = "paged.tool.polygon";
    const preset = h.root.querySelector<HTMLSelectElement>(
      '[data-paged-control-bar] [data-tool-option-preset="sides"]',
    )!;
    expect(preset.value).toBe("");
    const star = [...preset.options].find(
      (o) => o.textContent === "Five-point star",
    )!;
    await h.choose(preset, star.value);
    expect(h.paged.toolSettings.get(POLYGON)).toMatchObject({
      sides: 5,
      star: true,
    });
    expect(preset.value).toBe(star.value);
    expect(fields(h, POLYGON)).toContain("starInset");
    await h.click(
      h.root.querySelector(`[data-tool-option-reset="${POLYGON}"]`)!,
    );
    expect(h.paged.toolSettings.storedOf(POLYGON)).toEqual({});
    expect(fields(h, POLYGON)).toEqual(["sides", "star", "reset"]);
  });
});

describe("DL-09.31 — Pencil tool: Fidelity, Smoothing and Close within on the bar", () => {
  test("Close within set to 6 px on the bar is the value the stroke reads", async () => {
    covers("tool:paged.tool.pencil", "setting:paged.tool.pencil.closeDistance");
    const h = await mount("paged.tool.pencil");
    const PENCIL = "paged.tool.pencil";
    expect(fields(h, PENCIL)).toEqual([
      "fidelity",
      "smoothing",
      "closeDistance",
      "reset",
    ]);
    await h.typeInto(input(h, "closeDistance")!, "6");
    expect(h.paged.toolSettings.getValue(PENCIL, "closeDistance")).toBe(6);
    // A tool without options shows none.
    await h.act(() => h.paged.tool.setBaseTool("paged.tool.select"));
    await h.settle();
    expect(group(h, PENCIL)).toBeNull();
  });
});

describe("DL-09.34 — Measure tool: its readouts on the bar, lengths in the document's unit with their sign", () => {
  test("From, To, Across, Down, Distance and Angle; 12 pt down reads 4.23 mm, reversed -4.23 mm, the distance unsigned; nobody can edit them", async () => {
    covers("tool:paged.tool.measure");
    const h = await mount("paged.tool.measure");
    const MEASURE = "paged.tool.measure";
    expect(fields(h, MEASURE)).toEqual([
      "from",
      "to",
      "across",
      "down",
      "distance",
      "angle",
    ]);
    const shown = () =>
      Object.fromEntries(
        [
          ...h.root.querySelectorAll(
            "[data-paged-control-bar] [data-tool-option-readout]",
          ),
        ].map((o) => [o.getAttribute("data-tool-option"), o.textContent]),
      );
    // Before a measurement: nothing read.
    expect(shown().distance).toBe("—");
    await act(async () => documentUnitStore(h.scope).set("mm"));
    // What the tool writes as it measures (packages/tools' DL-09.34).
    const write = async (values: Record<string, number | string>) => {
      await h.act(() => {
        for (const [k, v] of Object.entries(values))
          h.paged.toolSettings.set(MEASURE, k, v);
      });
      await h.settle();
    };
    await write({
      from: "Text frame bottom",
      to: "Line top",
      across: 0,
      down: 12,
      distance: 12,
      angle: 90,
    });
    expect(shown()).toEqual({
      from: "Text frame bottom",
      to: "Line top",
      across: "0 mm",
      down: "4.23 mm",
      distance: "4.23 mm",
      angle: "90°",
    });
    await write({ down: -12, angle: -90 });
    expect(shown()).toMatchObject({ down: "-4.23 mm", distance: "4.23 mm" });
    // Readouts only: no field to type into, no Reset.
    expect(
      group(h, MEASURE)!.querySelectorAll("input, select, button"),
    ).toHaveLength(0);
  });
});
