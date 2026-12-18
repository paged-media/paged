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

// Direct Layout 22.03: the Properties inspector's Output section — the
// output exceptions of the selection (Exclude from output, the two
// overprints), badged on the section's header while it is closed, and the
// layer's visibility, which changes the editing view and never the output
// policy.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { ElementId, Mutation } from "@paged-media/client";

import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

/** Four crop-mark paths on a "Marks" layer. */
const cropMarks: SceneBuilder<{ marks: ElementId[] }> = async ({
  client,
  handle,
}) => {
  const pageId = handle.pageIds[0];
  await apply(client, {
    op: "layerInsert",
    args: { position: 0, name: "Marks" },
  } as Mutation);
  const layers = (await client.collection("layers")) as Array<{
    selfId: string;
    name?: string | null;
  }>;
  const layer = layers.find((l) => l.name === "Marks")!.selfId;
  const marks: ElementId[] = [];
  for (const [t, l] of [
    [20, 20],
    [20, 560],
    [740, 20],
    [740, 560],
  ] as const) {
    const made = await apply(client, {
      op: "insertFrame",
      args: { pageId, bounds: [t, l, t + 30, l + 30] },
    } as Mutation);
    marks.push(made.createdId!);
    await apply(client, {
      op: "setElementProperty",
      args: {
        elementId: made.createdId!,
        path: "itemLayer",
        value: { type: "text", value: layer },
      },
    } as Mutation);
  }
  return { marks };
};

type H = PanelHarness<{ marks: ElementId[] }>;

const toggle = (h: H, row: string) =>
  h.root.querySelector<HTMLElement>(
    `[data-properties-section="output"] [data-check-row="${row}"] [role="switch"]`,
  )!;
const header = (h: H) =>
  h.root.querySelector<HTMLButtonElement>('[data-section-header="output"]')!;
const badges = (h: H) =>
  [
    ...h.root.querySelectorAll(
      '[data-inspector-section="output"] [data-section-badge]',
    ),
  ].map((b) => b.textContent);
const open = (h: H) =>
  h.root
    .querySelector('[data-inspector-section="output"]')
    ?.getAttribute("data-section-open");

async function each(h: H, path: string): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const id of h.scene.marks) {
    const v = (await h.props(id))[path] as { value?: unknown } | undefined;
    out.push(v?.value ?? v);
  }
  return out;
}

describe("DL-22.03 — Properties ▸ Output keeps the output exceptions", () => {
  test("DL-22.03 — Exclude the four paths from output, hide and show their layer, then reopen Output: exclusion and overprint stroke are still checked", async () => {
    covers("panel:paged.properties");
    const h = await mountPanel(PropertiesPanel, {
      id: "paged.properties",
      scene: cropMarks,
    });
    await h.select(h.scene.marks);
    // Output is an advanced section: closed until opened.
    expect(open(h)).toBe("false");
    await h.click(header(h));
    expect(open(h)).toBe("true");

    let from = h.mark();
    await h.click(toggle(h, "Nonprinting"));
    await h.click(toggle(h, "Overprint stroke"));
    // One write each, over all four paths.
    expect(h.mutations(from)).toHaveLength(2);
    expect(await each(h, "frameNonprinting")).toEqual([true, true, true, true]);
    expect(await each(h, "frameOverprintStroke")).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(h.root.querySelector("[data-overprint-note]")?.textContent).toBe(
      "These strokes print over the ink beneath them.",
    );

    // Hide and show their layer from the same section.
    const layerRow = h.root.querySelector<HTMLElement>("[data-output-layer]")!;
    const layerId = layerRow.getAttribute("data-output-layer")!;
    expect(layerRow.textContent).toContain("Marks");
    const layerSwitch = toggle(h, "Layer visibility");
    expect(layerSwitch.getAttribute("aria-checked")).toBe("true");
    from = h.mark();
    await h.click(layerSwitch);
    expect(await h.get(`layer:${layerId}`, "layerVisible")).toEqual({
      type: "bool",
      value: false,
    });
    expect(toggle(h, "Layer visibility").getAttribute("aria-checked")).toBe(
      "false",
    );
    await h.click(toggle(h, "Layer visibility"));
    expect(await h.get(`layer:${layerId}`, "layerVisible")).toEqual({
      type: "bool",
      value: true,
    });
    expect(h.mutations(from)).toHaveLength(2);

    // Close Output: the exceptions stay on its header.
    await h.click(header(h));
    expect(open(h)).toBe("false");
    expect(badges(h)).toEqual(["Excluded", "Overprint"]);
    // Reopen: both still checked, in the panel and in the model.
    await h.click(header(h));
    expect(toggle(h, "Nonprinting").getAttribute("aria-checked")).toBe("true");
    expect(toggle(h, "Overprint stroke").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(await each(h, "frameNonprinting")).toEqual([true, true, true, true]);
    expect(await each(h, "frameOverprintStroke")).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });
});
