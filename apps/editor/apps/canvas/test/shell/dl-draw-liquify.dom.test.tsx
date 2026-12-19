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

// Draw's Liquify family on the rail (Direct Layout 10.10; editor ADR
// 1255, amendment of 2026-12-19): each brush keeps its own settings and
// is reached from the keyboard, one brush can be pinned alone, and a
// preview cancelled with Escape leaves the artwork as it was.

import { act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";

import type { ShellRegistries } from "@paged-media/shell";
import { ToolRail } from "@paged-media/shell/rail";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import type { CanvasPointerEvent } from "@paged-media/plugin-api";
import { createLiquifyHandler, drawBundle } from "@paged-media/draw";

import { unmountAll, type PanelHarness } from "../panels/harness";
import { shapesScene, type ShapesScene } from "../panels/fixtures";
import {
  mountModulePanel,
  wasmFromDisk,
  type ModulePanelHarness,
} from "../panels/support/module-panel";

afterEach(unmountAll);

const T = "media.paged.draw.tool.";
const TWIRL = `${T}twirl`;
const WRINKLE = `${T}wrinkle`;

const Rail = () => <ToolRail defaultLayout="single" height={1000} />;

const q = <E extends Element = HTMLElement>(selector: string) =>
  document.querySelector<E>(selector);

async function mount(): Promise<ModulePanelHarness<ShapesScene>> {
  localStorage.clear();
  return (await mountModulePanel(drawBundle, "media.paged.draw.panel.blend", {
    scene: shapesScene,
    beside: Rail,
    before: (r: ShellRegistries) => {
      for (const t of BUILT_IN_TOOLS) r.tools.register(t);
    },
  })) as ModulePanelHarness<ShapesScene>;
}

/** The rail's settings of the slot showing `toolId` (`slot`, the family's
 *  by default): a double-click on its face opens them. */
async function openSettings(
  h: PanelHarness<ShapesScene>,
  toolId: string,
  slot = "liquify",
) {
  const face = q(
    `[data-tool-rail] [data-tool-slot="${slot}"][data-tool="${toolId}"]`,
  )!;
  expect(face).not.toBeNull();
  await h.act(() =>
    face.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
  );
  await h.settle();
  const popover = q(`[role="dialog"][data-tool-options="${toolId}"]`)!;
  expect(popover).not.toBeNull();
  const input = (key: string) =>
    popover.querySelector<HTMLInputElement>(`[data-tool-option="${key}"]`)!;
  return {
    value: (key: string) => input(key).value,
    async type(key: string, text: string) {
      const user = userEvent.setup();
      await act(async () => {
        await user.clear(input(key));
        await user.type(input(key), `${text}{Enter}`);
      });
      await h.settle();
    },
    async close() {
      await h.act(() =>
        (popover.previousElementSibling as HTMLElement).click(),
      );
      await h.settle();
      expect(q('[role="dialog"][data-tool-options]')).toBeNull();
    },
  };
}

/** From the keyboard: Shift+F10 on the Liquify slot opens its card, the
 *  arrows walk to `toolId`, Enter picks it. */
async function pickByKeyboard(h: PanelHarness<ShapesScene>, toolId: string) {
  const slot = q('[data-tool-rail] [data-tool-slot="liquify"]')!;
  slot.focus();
  await h.act(() => fireEvent.keyDown(slot, { key: "F10", shiftKey: true }));
  await h.settle();
  const card = q('[data-tool-flyout="liquify"]')!;
  expect(card.getAttribute("data-tool-family")).toBe("Draw · Liquify");
  expect(card.contains(document.activeElement)).toBe(true);
  for (
    let i = 0;
    i < 12 && document.activeElement!.getAttribute("data-tool") !== toolId;
    i++
  )
    await h.act(() =>
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" }),
    );
  expect(document.activeElement!.getAttribute("data-tool")).toBe(toolId);
  await h.act(() => h.user.keyboard("{Enter}"));
  await h.settle();
  expect(q('[data-tool-flyout="liquify"]')).toBeNull();
  expect(h.paged.tool.toolState.base).toBe(toolId);
}

describe("DL-10.10 — Draw · Liquify: each brush its own settings, one brush pinned alone, Escape discards", () => {
  test("DL-10.10 — Twirl at 80 % and Wrinkle at 20 % from the rail's settings: switched by keyboard through the Liquify card, each reads its own intensity again; Twirl pinned alone from All tools is a slot of its own, lit while Twirl is in hand and keeping its 80 %", async () => {
    const h = await mount();
    await h.act(() => h.paged.tool.setBaseTool(TWIRL));
    await h.settle();

    const twirl = await openSettings(h, TWIRL);
    await twirl.type("intensity", "80");
    await twirl.close();

    await pickByKeyboard(h, WRINKLE);
    const wrinkle = await openSettings(h, WRINKLE);
    // Wrinkle's own: the default, not Twirl's 80.
    expect(wrinkle.value("intensity")).toBe("50");
    await wrinkle.type("intensity", "20");
    await wrinkle.close();

    await pickByKeyboard(h, TWIRL);
    const back = await openSettings(h, TWIRL);
    expect(back.value("intensity")).toBe("80");
    await back.close();
    await pickByKeyboard(h, WRINKLE);
    const again = await openSettings(h, WRINKLE);
    expect(again.value("intensity")).toBe("20");
    await again.close();
    expect([
      h.paged.toolSettings.getValue(TWIRL, "intensity"),
      h.paged.toolSettings.getValue(WRINKLE, "intensity"),
    ]).toEqual([80, 20]);

    // Pin Twirl alone: a slot of its own beside the family's.
    await h.click(q("[data-all-tools-open]")!);
    await h.settle();
    expect(q("[data-all-tools]")).not.toBeNull();
    const pin = q(`[data-all-tools-pin-tool="${TWIRL}"]`)!;
    expect(pin.getAttribute("aria-label")).toBe("Pin Twirl alone");
    await h.click(pin);
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    expect(q(`[data-rail-pin="tool:${TWIRL}"]`)?.textContent).toContain(
      "Twirl",
    );
    await h.click(q("[data-rail-save]")!);
    await h.settle();
    const alone = () => q(`[data-tool-rail] [data-tool-slot="tool:${TWIRL}"]`)!;
    expect(alone().getAttribute("data-tool")).toBe(TWIRL);
    expect(q('[data-tool-rail] [data-tool-slot="liquify"]')).not.toBeNull();
    expect(
      JSON.parse(localStorage.getItem("paged.toolRail.v2") ?? "{}").pins,
    ).toContain(`tool:${TWIRL}`);
    // Wrinkle in hand: the family's slot is lit, not Twirl's.
    expect(alone().getAttribute("data-active")).toBe("false");
    // Twirl from its own slot: lit there, with its own 80 %.
    await h.click(alone());
    await h.settle();
    expect(h.paged.tool.toolState.base).toBe(TWIRL);
    expect(alone().getAttribute("data-active")).toBe("true");
    expect(
      q('[data-tool-rail] [data-tool-slot="liquify"]')!.getAttribute(
        "data-active",
      ),
    ).toBe("false");
    const own = await openSettings(h, TWIRL, `tool:${TWIRL}`);
    expect(own.value("intensity")).toBe("80");
    await own.close();
  });

  test("DL-10.10 — a Twirl preview on the selected oval, cancelled with Escape: the overlay showed the twisted outline, the oval's path coordinates are the original ones and nothing was written", async () => {
    const restore = wasmFromDisk();
    try {
      const h = await mount();
      await h.select([h.scene.oval]);
      await h.act(() => h.paged.tool.setBaseTool(TWIRL));
      await h.settle();
      const host = h.bundleHost;
      const original = JSON.stringify(
        await host.document.pathAnchors(h.scene.oval),
      );
      const from = h.mark();

      const at = (x: number, y: number): CanvasPointerEvent => ({
        pageId: h.scene.pageId,
        pagePoint: [x, y],
        docPoint: [x, y],
        modifiers: { shift: false, alt: false, cmd: false, ctrl: false },
        maxDelta: 0,
        button: 0,
        target: null,
        pressure: 0.5,
        tiltX: 0,
        tiltY: 0,
        pointerType: "mouse",
      });
      const tool = createLiquifyHandler(host, "twirl");
      tool.onActivate(h.paged as never);
      // Press on the oval's right edge and hold: the twirl dwells.
      tool.onPointerDown(at(400, 450));
      const shown = () => {
        const p = h.paged.overlaySignals.toolPreview as unknown;
        const list = (p == null ? [] : Array.isArray(p) ? p : [p]) as {
          anchors?: unknown[];
        }[];
        return list.filter((s) => Array.isArray(s.anchors));
      };
      for (let i = 0; i < 200 && shown().length === 0; i++)
        await new Promise((r) => setTimeout(r, 10));
      expect(shown().length).toBeGreaterThan(0);
      await new Promise((r) => setTimeout(r, 200));

      // Escape: the preview goes, nothing is written.
      tool.onKey!({ key: "Escape" } as KeyboardEvent);
      for (let i = 0; i < 100 && shown().length > 0; i++)
        await new Promise((r) => setTimeout(r, 10));
      expect(h.paged.overlaySignals.toolPreview ?? null).toBeNull();
      tool.onPointerUp(at(400, 450));
      await h.settle();
      expect(
        JSON.stringify(await host.document.pathAnchors(h.scene.oval)),
      ).toBe(original);
      expect(h.mutations(from)).toEqual([]);
      tool.onDeactivate("switch");
    } finally {
      restore();
    }
  });
});
