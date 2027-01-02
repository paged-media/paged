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

// Direct Layout 31.02 — the grid's one draft, over the real sheet engine
// (happy-dom, `bun run test:dom`): the formula bar and the cell editor share
// it, selecting another cell asks instead of dropping it, the larger grid
// keeps the address, the draft and the scroll, and a write lands on the
// draft's own cell.

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  vi,
} from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";

import { cellRect } from "../../sheet-host-model/src";
import {
  P,
  initSheetWasm,
  unitEnv,
  value,
  type SheetEnv,
} from "./conformance/env";
import { ENGINE_BUILT } from "./perf/workload";

const GRID = "media.paged.sheet.panel.grid";
const COSTS = "SKU,Price,Qty,Total\nA-42,4.5,16,\nB-83,5,4,\nC-15,2.4,9,\n";

const q = (root: ParentNode, sel: string): HTMLElement => {
  const el = root.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel} in the panel`);
  return el;
};

async function settle(env: SheetEnv): Promise<void> {
  await act(async () => {
    await env.settle();
  });
}

describe.skipIf(!ENGINE_BUILT)(
  "the grid's one draft (sheet ADR 532, Direct Layout 31.02)",
  () => {
    setDefaultTimeout(30_000);
    let env: SheetEnv;
    beforeAll(initSheetWasm);
    beforeEach(async () => {
      env = unitEnv();
      await env.importer("media.paged.sheet.importer.csv").import({
        name: "costs.csv",
        bytes: new TextEncoder().encode(COSTS),
        mimeType: "",
      });
      await env.settle();
    });
    afterEach(() => {
      cleanup();
      env.dispose();
    });

    const mount = () => {
      const panel = env.panel(GRID);
      return render(
        createElement(panel.component as never, {
          paged: env.host.editor,
          api: {},
        }),
      ).container;
    };
    const cell = (a1: string, path = "value") =>
      value(env, `${P}/cell/costs!${a1}`, path);

    /** A press on the cell at (row, col), the way the pointer selects it. */
    const press = (root: HTMLElement, row: number, col: number) => {
      const scene = env.session.gridScene(0, 0, 280, 320);
      const rect = scene && cellRect(scene.viewport, row, col);
      if (!rect) throw new Error(`no cell ${row}:${col} in the grid`);
      const cells = q(root, "[data-grid-cells]");
      const at = {
        button: 0,
        clientX: rect[0] + rect[2] / 2,
        clientY: rect[1] + rect[3] / 2,
      };
      fireEvent.mouseDown(cells, at);
      fireEvent.mouseUp(cells, at);
      fireEvent.click(cells, at);
    };

    it("a press selects the cell under the pointer, though the panel would scroll to the grid it focuses", async () => {
      const root = mount();
      await settle(env);
      const surface = q(root, "[data-grid-surface]");
      const cells = q(root, "[data-grid-cells]");
      // A browser brings what it focuses into view unless told not to.
      let scrolled = 0;
      surface.focus = (options?: FocusOptions) => {
        if (!options?.preventScroll) scrolled = 80;
      };
      const still = cells.getBoundingClientRect();
      cells.getBoundingClientRect = () =>
        new DOMRect(still.x, still.y - scrolled, still.width, still.height);
      await act(async () => press(root, 1, 3));
      await settle(env);
      expect(env.session.activeCell()).toEqual({ row: 1, col: 3 });
    });

    it("DL-31.02 — Edit D2, click D3 and cancel the pending switch: D2 still holds the draft; expanded, Enter applies it to D2 only", async () => {
      const root = mount();
      await settle(env);
      await act(async () => press(root, 1, 3));
      await settle(env);
      const bar = q(root, "[data-formula-input]") as HTMLInputElement;
      expect(q(root, "[data-formula-cellref]").textContent).toBe("D2");
      fireEvent.change(bar, { target: { value: "=B2*C2" } });
      expect(bar.getAttribute("data-formula-draft")).toBe("D2");

      // Click D3: the selection moves, the draft neither lands nor goes.
      await act(async () => press(root, 2, 3));
      await settle(env);
      expect(env.session.activeCell()).toEqual({ row: 2, col: 3 });
      const prompt = q(root, "[data-grid-pending]");
      expect(prompt.textContent).toContain(
        "D2 has an edit that is not applied yet.",
      );
      expect(q(root, "[data-formula-cellref]").textContent).toBe("D2");
      expect(bar.value).toBe("=B2*C2");
      expect(await cell("D2", "formula")).toBeNull();

      // Cancel the switch: back on D2, the draft still there.
      await act(async () =>
        fireEvent.click(q(prompt, "[data-grid-pending-back]")),
      );
      await settle(env);
      expect(root.querySelector("[data-grid-pending]")).toBeNull();
      expect(env.session.activeCell()).toEqual({ row: 1, col: 3 });
      expect(bar.value).toBe("=B2*C2");
      expect(bar.getAttribute("data-formula-draft")).toBe("D2");

      // Expand: the same address, draft and scroll position.
      const origin = q(root, "[data-grid-origin]").textContent;
      await act(async () => fireEvent.click(q(root, "[data-grid-expand]")));
      expect(
        q(root, "[data-sheet-panel='grid']").hasAttribute("data-grid-expanded"),
      ).toBe(true);
      expect(q(root, "[data-grid-expand]").getAttribute("aria-pressed")).toBe(
        "true",
      );
      expect(q(root, "[data-formula-cellref]").textContent).toBe("D2");
      expect(q(root, "[data-grid-origin]").textContent).toBe(origin);
      expect((q(root, "[data-formula-input]") as HTMLInputElement).value).toBe(
        "=B2*C2",
      );

      // Accept by keyboard: the formula lands on D2, and only there.
      await act(async () =>
        fireEvent.keyDown(q(root, "[data-formula-input]"), { key: "Enter" }),
      );
      await settle(env);
      expect(await cell("D2", "formula")).toBe("=B2*C2");
      expect(await cell("D2")).toBe("72");
      expect(await cell("D3", "formula")).toBeNull();
      expect(await cell("D3")).toBe("");
      expect(await cell("D4")).toBe("");
      expect(
        root
          .querySelector("[data-formula-input]")
          ?.getAttribute("data-formula-draft"),
      ).toBeNull();
    });

    it("one draft: the cell editor and the bar show the same text; Discard drops it without a write", async () => {
      const root = mount();
      await settle(env);
      await act(async () => press(root, 1, 3));
      await settle(env);
      const surface = q(root, "[data-grid-surface]");
      await act(async () => fireEvent.keyDown(surface, { key: "9" }));
      const editor = q(root, "[data-grid-editor]") as HTMLInputElement;
      const bar = q(root, "[data-formula-input]") as HTMLInputElement;
      expect(editor.value).toBe("9");
      fireEvent.change(editor, { target: { value: "99" } });
      expect(bar.value).toBe("99");
      fireEvent.change(bar, { target: { value: "999" } });
      expect((q(root, "[data-grid-editor]") as HTMLInputElement).value).toBe(
        "999",
      );
      await act(async () => press(root, 3, 3));
      await settle(env);
      await act(async () =>
        fireEvent.click(q(root, "[data-grid-pending-discard]")),
      );
      await settle(env);
      expect(root.querySelector("[data-grid-pending]")).toBeNull();
      expect(await cell("D2")).toBe("");
      expect(env.session.activeCell()).toEqual({ row: 3, col: 3 });
    });

    it("a refused write is announced and the draft stays on its cell", async () => {
      const root = mount();
      await settle(env);
      await act(async () => press(root, 1, 3));
      await settle(env);
      const bar = q(root, "[data-formula-input]") as HTMLInputElement;
      fireEvent.change(bar, { target: { value: "=B2*C2" } });
      const refuse = vi.spyOn(env.session, "editCell").mockReturnValue(false);
      await act(async () => fireEvent.keyDown(bar, { key: "Enter" }));
      await settle(env);
      expect(refuse).toHaveBeenCalledWith(0, 1, 3, "=B2*C2");
      expect(q(root, "[data-grid-notice='error']").textContent).toContain(
        "D2 did not take the edit.",
      );
      expect(bar.value).toBe("=B2*C2");
      expect(bar.getAttribute("data-formula-draft")).toBe("D2");
      refuse.mockRestore();
      // Moving on still asks: the refused edit is not lost.
      await act(async () => press(root, 2, 3));
      await settle(env);
      expect(q(root, "[data-grid-pending]").textContent).toContain("D2");
    });
  },
);
