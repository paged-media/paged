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

// Draw's and Image's own tool families on the rail (Direct Layout
// 10.07–10.21; editor ADR 1255, amendment of 2026-12-18): paged.draw
// loaded through the editor's bundle loader, its tools on the rail beside
// the built-in ones, a symbol instance selected on an engine document.

import { act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";
import { useSyncExternalStore } from "react";

import type { ShellRegistries } from "@paged-media/shell";
import { createValueStore } from "@paged-media/shell";
import { ToolRail } from "@paged-media/shell/rail";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import type { ElementId } from "@paged-media/plugin-api";
import {
  applyDefineSymbol,
  applyPlaceSymbolInstance,
  drawBundle,
} from "@paged-media/draw";

import { unmountAll, type PanelHarness } from "../panels/harness";
import { shapesScene } from "../panels/fixtures";
import { mountModulePanel } from "../panels/support/module-panel";

afterEach(unmountAll);

const T = "media.paged.draw.tool.";
const height = createValueStore(1000);

function Rail() {
  const h = useSyncExternalStore(height.subscribe, height.get, height.get);
  return <ToolRail defaultLayout="single" height={h} />;
}

const q = <E extends Element = HTMLElement>(selector: string) =>
  document.querySelector<E>(selector);

/** The window `fn` runs in is `width` × `rows`, and every box in it sits
 *  at `box` (happy-dom lays nothing out). */
async function inWindow<R>(
  size: { width: number; height: number },
  box: { top: number; bottom: number },
  fn: () => Promise<R>,
): Promise<R> {
  const inner = [window.innerWidth, window.innerHeight];
  const rect = HTMLElement.prototype.getBoundingClientRect;
  Object.defineProperty(window, "innerWidth", {
    value: size.width,
    configurable: true,
  });
  Object.defineProperty(window, "innerHeight", {
    value: size.height,
    configurable: true,
  });
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({
      ...box,
      left: 0,
      right: 54,
      width: 54,
      height: box.bottom - box.top,
      x: 0,
      y: box.top,
      toJSON() {},
    }) as DOMRect;
  try {
    return await fn();
  } finally {
    HTMLElement.prototype.getBoundingClientRect = rect;
    Object.defineProperty(window, "innerWidth", {
      value: inner[0],
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: inner[1],
      configurable: true,
    });
  }
}

describe("DL-10.12 — Draw · Symbols: the family by keyboard at 800 × 600", () => {
  test("DL-10.12 — at 800 × 600, Shift+F10 on the Symbols slot opens its card inside the window, the arrows reach 9-Slice Guides under Selected instance with the note on instance and definition; Escape closes it, focus is back on the slot, and the selected instance and the document are as they were", async () => {
    localStorage.clear();
    height.set(1000);
    const h = await mountModulePanel(
      drawBundle,
      "media.paged.draw.panel.blend",
      {
        scene: shapesScene,
        beside: Rail,
        before: (r: ShellRegistries) => {
          for (const t of BUILT_IN_TOOLS) r.tools.register(t);
        },
      },
    );
    // A symbol of the rectangle, one instance of it placed and selected.
    await h.select([h.scene.rect]);
    const symbol = (await applyDefineSymbol(h.bundleHost, { name: "Mark" }))!;
    const [instance] = (await applyPlaceSymbolInstance(
      h.bundleHost,
      symbol.id,
      { x: 200, y: 200, pageId: h.scene.pageId },
    )) as ElementId[];
    expect(instance?.kind).toBe("instance");
    await h.select([instance!]);
    await h.act(() => h.paged.tool.setBaseTool(`${T}symbolSprayer`));
    await h.settle();
    const history = (await h.client.undoLog()).undoLen;

    await inWindow(
      { width: 800, height: 600 },
      { top: 520, bottom: 560 },
      async () => {
        // A short rail keeps the tool in hand's slot: Symbols.
        await h.act(() => height.set(300));
        await h.settle();
        const slot = q('[data-tool-rail] [data-tool-slot="symbolism"]')!;
        expect(slot).not.toBeNull();
        slot.focus();
        await h.act(() =>
          fireEvent.keyDown(slot, { key: "F10", shiftKey: true }),
        );
        await h.settle();

        const card = q('[data-tool-flyout="symbolism"]')!;
        expect(card.getAttribute("data-tool-family")).toBe("Draw · Symbols");
        // Low on the rail, the card opens upward and stands inside the
        // window, scrolling if it is taller.
        expect(card.style.bottom).toBe("40px");
        expect(card.style.top).toBe("");
        expect(card.style.maxHeight).toBe("552px");
        expect(card.style.overflowY).toBe("auto");
        // What the tools change: the instances, or the symbol.
        expect(card.querySelector("[data-family-hint]")!.textContent).toBe(
          "The Symbolism tools change the selected instances. 9-Slice Guides changes the symbol, and every instance follows.",
        );
        expect(
          card.querySelector('[data-family-section="Selected instance"]')
            ?.textContent,
        ).toBe("Selected instance");

        // The keyboard took focus into the card, on its first row; Down
        // arrows walk the seven Symbolism tools to 9-Slice Guides.
        expect(card.contains(document.activeElement)).toBe(true);
        const walked: (string | null)[] = [];
        for (let i = 0; i < 8; i++) {
          await h.act(() =>
            fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" }),
          );
          walked.push(document.activeElement!.getAttribute("data-tool"));
        }
        expect(walked).toEqual(
          [
            "symbolSprayer",
            "symbolShifter",
            "symbolScruncher",
            "symbolSizer",
            "symbolSpinner",
            "symbolStainer",
            "symbolScreener",
            "symbolNineSlice",
          ].map((id) => T + id),
        );
        const nine = document.activeElement!;
        expect(nine.textContent).toContain("9-Slice Guides");
        expect(
          card
            .querySelector('[data-family-section="Selected instance"]')!
            .compareDocumentPosition(nine) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();

        // Escape: the card closes, focus is on the slot that opened it.
        await h.act(() =>
          fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
        );
        await h.settle();
        expect(q('[data-tool-flyout="symbolism"]')).toBeNull();
        expect(document.activeElement).toBe(
          q('[data-tool-rail] [data-tool-slot="symbolism"]'),
        );
      },
    );

    // Nothing was picked, nothing was written: the instance stays
    // selected, the tool in hand is the Sprayer, the history is as it was.
    expect(h.paged.selection.elementSelection).toEqual([instance!]);
    expect(h.paged.tool.toolState.base).toBe(`${T}symbolSprayer`);
    expect((await h.client.undoLog()).undoLen).toBe(history);
  });
});

describe("DL-10.08 — Draw · Vector brushes: a family of their own, each brush its own settings", () => {
  const PAINTBRUSH = `${T}paintbrush`;
  const ERASER = `${T}eraserBrush`;

  /** The rail's settings for the slot's face: a double-click opens them. */
  async function openSettings(h: PanelHarness, toolId: string) {
    const face = q(
      `[data-tool-rail] [data-tool-slot="vectorBrushes"][data-tool="${toolId}"]`,
    )!;
    expect(face).not.toBeNull();
    await h.act(() =>
      face.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    await h.settle();
    const popover = q(`[role="dialog"][data-tool-options="${toolId}"]`)!;
    expect(popover).not.toBeNull();
    return {
      field: (key: string) =>
        popover.querySelector<HTMLInputElement>(`[data-tool-option="${key}"]`)!,
      async type(key: string, text: string) {
        const user = userEvent.setup();
        const input = popover.querySelector<HTMLInputElement>(
          `[data-tool-option="${key}"]`,
        )!;
        await act(async () => {
          await user.clear(input);
          await user.type(input, `${text}{Enter}`);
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

  /** Pick `toolId` from the Vector brushes card. */
  async function pick(h: PanelHarness, toolId: string) {
    const slot = q('[data-tool-rail] [data-tool-slot="vectorBrushes"]')!;
    await h.act(() =>
      slot.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    await h.settle();
    const card = q('[data-tool-flyout="vectorBrushes"]')!;
    const listed = [...card.querySelectorAll("[data-tool]")].map((b) =>
      b.getAttribute("data-tool"),
    );
    await h.click(card.querySelector(`[data-tool="${toolId}"]`)!);
    await h.settle();
    return { family: card.getAttribute("data-tool-family"), listed };
  }

  test("DL-10.08 — Paintbrush at 6 pt and 45° from the rail's settings reads 6 pt and 45° when they are opened again; the Eraser keeps a size of its own; back on the Paintbrush both values are its own, and the brushes' card holds no anchor tool", async () => {
    localStorage.clear();
    height.set(1000);
    const h = (await mountModulePanel(
      drawBundle,
      "media.paged.draw.panel.blend",
      {
        beside: Rail,
        before: (r: ShellRegistries) => {
          for (const t of BUILT_IN_TOOLS) r.tools.register(t);
        },
      },
    )) as PanelHarness;
    const settings = () => h.paged.toolSettings;

    // Its own family, apart from the anchor tools (10.08's delta).
    await h.act(() => h.paged.tool.setBaseTool(PAINTBRUSH));
    await h.settle();
    expect(await pick(h, PAINTBRUSH)).toEqual({
      family: "Draw · Vector brushes",
      listed: ["paintbrush", "blobBrush", "eraserBrush", "width"].map(
        (id) => T + id,
      ),
    });
    expect(h.paged.tool.toolState.base).toBe(PAINTBRUSH);

    // 6 pt at 45°, from the rail.
    const first = await openSettings(h, PAINTBRUSH);
    await first.type("size", "6");
    await first.type("angle", "45");
    await first.close();
    expect([
      settings().getValue(PAINTBRUSH, "size"),
      settings().getValue(PAINTBRUSH, "angle"),
    ]).toEqual([6, 45]);
    const again = await openSettings(h, PAINTBRUSH);
    expect([again.field("size").value, again.field("angle").value]).toEqual([
      "6",
      "45",
    ]);
    await again.close();

    // The Eraser: a size of its own.
    await pick(h, ERASER);
    expect(h.paged.tool.toolState.base).toBe(ERASER);
    const eraser = await openSettings(h, ERASER);
    expect(eraser.field("angle")).toBeNull();
    await eraser.type("size", "12");
    await eraser.close();

    // Back on the Paintbrush: its own values.
    await pick(h, PAINTBRUSH);
    expect(h.paged.tool.toolState.base).toBe(PAINTBRUSH);
    const back = await openSettings(h, PAINTBRUSH);
    expect([back.field("size").value, back.field("angle").value]).toEqual([
      "6",
      "45",
    ]);
    await back.close();
    expect(settings().getValue(ERASER, "size")).toBe(12);
  });
});
