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

// What a panel shows when the thing it follows goes away or changes: the
// last object's values, drafts and counts never outlive it. These resets
// are made while the panel renders (React's "storing information from
// previous renders"), not from an effect (zero debt, CL-2); the tests pin
// what the user sees.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import type { ComponentType } from "react";

import type { CanvasClient, ColorPreview } from "@paged-media/client";
import { CanvasClientProvider } from "@paged-media/shell";

import { CoreCommandDialog } from "../../src/commands/core-command-dialog";
import { AppliedColour, ColorPanel } from "../../src/panels/color/color-panel";
import { AnchoredPanel } from "../../src/panels/geometry/anchored-panel";
import { InspectorPanel } from "../../src/panels/inspector/inspector-panel";
import { TablePanel } from "../../src/panels/tables/table-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { runCoreCommand, settleTimers } from "./support/styles";
import { anchoredScene } from "./support/options";

afterEach(() => {
  unmountAll();
  cleanup();
});

type H = PanelHarness<RichScene>;

describe("Anchored Object: a selection that goes away", () => {
  test("an anchored frame, then nothing: it asks again and offers no controls", async () => {
    const h = await mountPanel(AnchoredPanel, {
      id: "paged.anchored",
      scene: anchoredScene,
    });
    const status = () =>
      h.root
        .querySelector("[data-anchored-status]")!
        .getAttribute("data-anchored-status");
    await h.select([h.scene.anchored]);
    expect(status()).toBe("anchored");
    expect(h.root.querySelector("[data-anchored-select]")).not.toBe(null);
    await h.select([]);
    expect(status()).toBe("none");
    expect(h.root.querySelector("[data-anchored-select]")).toBe(null);
    await h.select([h.scene.anchored]);
    expect(status()).toBe("anchored");
  });
});

describe("Inspector: a selection that goes away", () => {
  test("a rectangle, then nothing: back to asking, no rows of the rectangle", async () => {
    const h = await mountPanel(InspectorPanel, {
      id: "paged.inspector",
      scene: richScene,
    });
    const state = () =>
      h.root.querySelector("[data-inspector]")?.getAttribute("data-inspector");
    await h.select([h.scene.rect]);
    expect(h.root.querySelectorAll("[data-property]").length).toBeGreaterThan(
      0,
    );
    await h.select([]);
    expect(state()).toBe("empty");
    expect(h.root.querySelectorAll("[data-property]").length).toBe(0);
    await h.select([h.scene.rect]);
    expect(h.root.querySelectorAll("[data-property]").length).toBeGreaterThan(
      0,
    );
  });
});

describe("Table: drafts follow the cell and the table", () => {
  const mount = () =>
    mountPanel(TablePanel, { id: "paged.table", scene: richScene });
  const enter = (h: H, row: number, col: number) =>
    h.enterTable({
      storyId: h.scene.tableStoryId,
      tableId: h.scene.tableId,
      row,
      col,
      pageId: h.scene.pageId,
      frameBounds: null,
    });
  const text = (h: H, selector: string) =>
    h.root.querySelector(selector)?.textContent ?? null;

  test("a merge proposal typed on one cell: another cell starts from its own span", async () => {
    const h = await mount();
    await enter(h, 0, 0);
    const rows = () =>
      h.root.querySelector<HTMLInputElement>('[data-num-input="merge-rows"]')!;
    await h.typeInto(rows(), "2");
    expect(rows().value).toBe("2");
    // A proposal is not the span: nothing was merged.
    expect(text(h, "[data-cell-span]")).toBe("1 × 1");
    await enter(h, 0, 1);
    expect(rows().value).toBe("1");
  });

  test("a header row added, then the table left and entered again: the count is the table's", async () => {
    const h = await mount();
    await enter(h, 0, 1);
    await h.click(
      h.root.querySelector('[data-cockpit-action="insert-header-row"]')!,
    );
    expect(text(h, "[data-header-count]")).toBe("1");
    // Another cell of the same table reads the same count.
    await enter(h, 1, 1);
    expect(text(h, "[data-header-count]")).toBe("1");
    // The count is read back from the table, not kept by the panel: the
    // header row is still there when the table is entered again.
    await h.enterTable(null);
    await enter(h, 0, 1);
    expect(text(h, "[data-header-count]")).toBe("1");
  });
});

describe("Create from fill…: each press makes its own gradient", () => {
  function WithForm() {
    return (
      <>
        <ColorPanel />
        <CoreCommandDialog />
      </>
    );
  }

  test("two runs of the form create two gradients", async () => {
    const h = await mountPanel(WithForm as ComponentType<never>, {
      id: "paged.color",
      scene: richScene,
    });
    await h.click(
      h.root.querySelector('[data-color-picker-tab-button="gradients"]')!,
    );
    await settleTimers(h);
    const before = (await h.client.collection("gradients")).length;
    const press = () =>
      h.click(
        h.root.querySelector('[data-core-command-button="createGradient"]')!,
      );
    await press();
    await runCoreCommand(h);
    await press();
    await runCoreCommand(h);
    const ids = (
      (await h.client.collection("gradients")) as Array<{ selfId: string }>
    ).map((g) => g.selfId);
    expect(ids.length).toBe(before + 2);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("Color panel: the applied colour without a swatch", () => {
  test("no swatch shows no readout, and a swatch again reads it", async () => {
    const client = {
      subscribe: () => () => {},
      colorPreview: async () =>
        ({
          name: "Brand",
          model: "Process",
          rgbHex: "#ff0000",
          cmyk: null,
        }) as unknown as ColorPreview,
    } as unknown as CanvasClient;
    const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));
    const view = render(
      <CanvasClientProvider client={client}>
        <AppliedColour swatchId="Color/u1" />
      </CanvasClientProvider>,
    );
    await tick();
    const rgb = () =>
      view.container.querySelector("[data-color-rgb]")?.textContent ?? null;
    expect(rgb()).toBe("#ff0000");
    view.rerender(
      <CanvasClientProvider client={client}>
        <AppliedColour swatchId={null} />
      </CanvasClientProvider>,
    );
    await tick();
    expect(rgb()).toBe(null);
    view.rerender(
      <CanvasClientProvider client={client}>
        <AppliedColour swatchId="Color/u1" />
      </CanvasClientProvider>,
    );
    await tick();
    expect(rgb()).toBe("#ff0000");
  });
});
