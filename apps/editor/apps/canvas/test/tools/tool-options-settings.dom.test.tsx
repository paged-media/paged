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

// Settings ▸ Tool options (Direct Layout ST, the brief's 12.12) on the
// mounted canvas over the real engine: one set of tool options, read alike
// by Settings, the contextual bar and the gesture. Polygon and Polygon
// frame share theirs; the options shape the next object drawn and never
// one already on the page; Reset this tool returns both tools to six sides
// with the star off.

import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId } from "@paged-media/client";
import { gestureFixture } from "@paged-media/test-kit";

import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

/** A point on page 1, page-local pt. */
const on = (at: readonly [number, number]) => ({
  page: 0,
  at: [at[0], at[1]] as [number, number],
});

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T & HTMLElement>(sel);

/** A live shape's side count and star inset, as the engine keeps them. */
async function shape(m: MountedCanvas, id: ElementId) {
  const props = await m.client.elementProperties(id);
  const read = (path: string) => {
    const v = props?.entries.find((e) => e.path === path)?.value as
      { value?: number } | number | undefined;
    return typeof v === "number" ? v : (v?.value ?? 0);
  };
  return {
    sides: read("frameShapeSides"),
    starInset: read("frameShapeStarInset"),
  };
}

/** The Settings page's option field `key`. */
const option = (key: string) =>
  q<HTMLInputElement>(
    `[data-settings-dialog] [data-tool-options="paged.tool.polygon"] [data-tool-option="${key}"]`,
  )!;

async function typeOption(m: MountedCanvas, key: string, text: string) {
  const user = userEvent.setup();
  const input = option(key);
  await act(async () => {
    await user.clear(input);
    await user.type(input, `${text}{Enter}`);
  });
  await m.settle();
}

describe("Settings ▸ Tool options", () => {
  test("DL-12.12 — with a hexagon selected, eight sides and a 50% star inset set in Settings shape the next polygon frame, the hexagon stays as it was, and Reset this tool returns Polygon and Polygon frame to six sides with the star off", async () => {
    const m = (c = await mountCanvas(gestureFixture("targets")));
    // An existing hexagon, drawn with the Polygon tool as it starts, and
    // selected.
    await m.g
      .tool("paged.tool.polygon")
      .drag({ from: on([300, 560]), to: on([400, 660]) })
      .settle();
    const [hexagon] = m.state.elementSelection;
    expect(hexagon).toBeDefined();
    expect(await shape(m, hexagon!)).toEqual({ sides: 6, starInset: 0 });

    // Settings ▸ Tool options opens on the tool in hand.
    await m.invoke("paged.settings.open", { page: "tool-options" });
    const page = q("[data-settings-dialog] [data-tool-options-page]")!;
    expect(page.getAttribute("data-tool-options-page")).toBe(
      "paged.tool.polygon",
    );
    expect(
      q<HTMLSelectElement>("[data-tool-options-tool]")!.selectedOptions[0]!
        .textContent,
    ).toBe("Polygon");
    expect(option("sides").value).toBe("6");
    expect(
      q<HTMLInputElement>('[data-tool-options-page] [data-tool-option="star"]')!
        .checked,
    ).toBe(false);
    expect(q('[data-tool-option-range="starInset"]')!.textContent).toBe(
      "Star Inset · Allowed: 0–99%",
    );
    // The tool that shares the set is named.
    expect(
      [...document.querySelectorAll("[data-tool-options-user]")].map(
        (li) => li.textContent,
      ),
    ).toEqual(["Polygon Frame · Shares the next shape's settings"]);
    expect(q("[data-tool-options-note]")!.textContent).toContain(
      "Existing objects stay unchanged.",
    );
    expect(q<HTMLButtonElement>("[data-tool-options-reset]")!.disabled).toBe(
      true,
    );

    // Eight sides and a 50 % star inset.
    await typeOption(m, "sides", "8");
    await act(async () =>
      q<HTMLInputElement>(
        '[data-tool-options-page] [data-tool-option="star"]',
      )!.click(),
    );
    await typeOption(m, "starInset", "50");
    const tool = m.state.paged.toolSettings;
    expect([
      tool.getValue("paged.tool.polygon", "sides"),
      tool.getValue("paged.tool.polygon", "star"),
      tool.getValue("paged.tool.polygon", "starInset"),
    ]).toEqual([8, true, 50]);
    // The selected hexagon is not edited.
    expect(m.state.elementSelection).toEqual([hexagon!]);
    expect(await shape(m, hexagon!)).toEqual({ sides: 6, starInset: 0 });
    await act(async () => q("[data-settings-done]")!.click());
    await m.settle();

    // A polygon frame drawn next takes those options.
    await m.g
      .tool("paged.tool.polygonFrame")
      .drag({ from: on([440, 560]), to: on([540, 660]) })
      .settle();
    const [frame] = m.state.elementSelection;
    expect(frame).toBeDefined();
    expect(frame).not.toEqual(hexagon);
    expect(await shape(m, frame!)).toEqual({ sides: 8, starInset: 50 });
    expect(await shape(m, hexagon!)).toEqual({ sides: 6, starInset: 0 });
    // The Polygon frame tool's double-click popover on the rail shows the
    // same set.
    const face =
      q('[data-tool-slot] [data-tool="paged.tool.polygonFrame"]') ??
      q('[data-tool="paged.tool.polygonFrame"]')!;
    await act(async () => {
      face.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const popover = q(
      '[role="dialog"][data-tool-options="paged.tool.polygon"]',
    )!;
    const field = (key: string) =>
      popover.querySelector<HTMLInputElement>(`[data-tool-option="${key}"]`)!;
    expect([
      field("sides").value,
      field("star").checked,
      field("starInset").value,
    ]).toEqual(["8", true, "50"]);
    await act(async () =>
      (popover.previousElementSibling as HTMLElement).click(),
    );
    expect(q('[role="dialog"][data-tool-options]')).toBeNull();

    // Reset this tool: both tools are back at six sides, the star off.
    await m.invoke("paged.settings.open", { page: "tool-options" });
    const reset = q<HTMLButtonElement>("[data-tool-options-reset]")!;
    expect(reset.disabled).toBe(false);
    await act(async () => reset.click());
    await m.settle();
    expect(option("sides").value).toBe("6");
    expect(
      q<HTMLInputElement>('[data-tool-options-page] [data-tool-option="star"]')!
        .checked,
    ).toBe(false);
    // The inset is the star's: hidden while Star is off (Direct Layout
    // 09.30), back at its default.
    expect(option("starInset")).toBeNull();
    expect(tool.getValue("paged.tool.polygon", "starInset")).toBe(0);
    expect(reset.disabled).toBe(true);
    await act(async () => q("[data-settings-done]")!.click());
    await m.settle();
    for (const id of ["paged.tool.polygon", "paged.tool.polygonFrame"]) {
      await m.g
        .tool(id)
        .drag({ from: on([300, 680]), to: on([360, 740]) })
        .settle();
      const [made] = m.state.elementSelection;
      expect({ id, ...(await shape(m, made!)) }).toEqual({
        id,
        sides: 6,
        starInset: 0,
      });
    }
    // The first two objects are as they were drawn.
    expect(await shape(m, hexagon!)).toEqual({ sides: 6, starInset: 0 });
    expect(await shape(m, frame!)).toEqual({ sides: 8, starInset: 50 });
  }, 120_000);
});
