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

// Direct Layout 31.02 with 09.63 — ONE draft for the Grid panel and the
// control bar, over the real sheet engine (happy-dom, `bun run test:dom`):
// the session's open cell edit is what the panel's formula bar, its cell
// editor and the bar's formula field type into. Typed in one, it shows in
// the other; Escape in either restores the cell's formula in both; Enter
// writes it once, to its own cell, as one undo step.

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement, type ComponentType } from "react";
import type {
  ControlContribution,
  ControlProps,
} from "@paged-media/plugin-api";

import {
  P,
  initSheetWasm,
  unitEnv,
  value,
  type SheetEnv,
} from "./conformance/env";
import { ENGINE_BUILT } from "./perf/workload";

const GRID = "media.paged.sheet.panel.grid";
const NS = "media.paged.sheet.bar";
const COSTS = "SKU,Price,Qty,Total\nA-42,4.5,16,\nB-83,5,4,\nC-15,2.4,9,\n";

const q = <T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  sel: string,
): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};

async function settle(env: SheetEnv): Promise<void> {
  await act(async () => {
    await env.settle();
  });
}

describe.skipIf(!ENGINE_BUILT)(
  "one draft for the Grid panel and the control bar (sheet ADR 532, Direct Layout 31.02, 09.63)",
  () => {
    setDefaultTimeout(30_000);
    let env: ReturnType<typeof unitEnv>;
    beforeAll(initSheetWasm);
    beforeEach(async () => {
      env = unitEnv();
      await env.importer("media.paged.sheet.importer.csv").import({
        name: "costs.csv",
        bytes: new TextEncoder().encode(COSTS),
        mimeType: "",
      });
      await env.settle();
      const sheet = env.session.state().activeSheet!;
      expect(env.session.editCell(sheet, 1, 3, "=B2*C2")).toBe(true);
      env.session.selectCell(1, 3);
      await env.settle();
    });
    afterEach(() => {
      cleanup();
      env.dispose();
    });

    const cell = (a1: string, path = "value") =>
      value(env, `${P}/cell/costs!${a1}`, path);

    /** The Grid panel and the bar's Cell group, side by side. */
    const mount = () => {
      const panel = env.panel(GRID);
      const grid = render(
        createElement(panel.component as never, {
          paged: env.host.editor,
          api: {},
        }),
      ).container;
      const controls = env.fake
        .registered<ControlContribution>("controls")
        .filter((c) => c.group === `${NS}.cell`);
      const props: ControlProps = {
        context: "sheet",
        placement: "bar",
        compact: false,
      };
      const bar = render(
        createElement(
          "div",
          null,
          controls.map((c) =>
            createElement(c.render as ComponentType<ControlProps>, {
              ...props,
              key: c.id,
            }),
          ),
        ),
      ).container;
      return {
        grid,
        bar,
        panelField: () => q<HTMLInputElement>(grid, "[data-formula-input]"),
        barField: () => q<HTMLInputElement>(bar, "[data-sheet-bar-formula]"),
      };
    };

    it("typed in either, shown in both; Escape restores both; Enter writes once, to D2, as one undo step", async () => {
      const ui = mount();
      await settle(env);
      expect(ui.panelField().value).toBe("=B2*C2");
      expect(ui.barField().value).toBe("=B2*C2");

      // Typed on the bar: the panel's formula bar shows the same draft, D2's.
      await act(async () =>
        fireEvent.change(ui.barField(), { target: { value: "=B2*C2*2" } }),
      );
      expect(ui.panelField().value).toBe("=B2*C2*2");
      expect(ui.panelField().getAttribute("data-formula-draft")).toBe("D2");
      expect(ui.barField().getAttribute("data-formula-draft")).toBe("D2");

      // Typed in the panel: the bar follows.
      await act(async () =>
        fireEvent.change(ui.panelField(), { target: { value: "=B2*C2*3" } }),
      );
      expect(ui.barField().value).toBe("=B2*C2*3");
      expect(env.session.cellEditState()).toMatchObject({
        row: 1,
        col: 3,
        text: "=B2*C2*3",
      });

      // Escape in the panel: both read the cell again, nothing written.
      const mark = env.mark();
      const couldUndo = env.session.canUndoCellEdit();
      await act(async () =>
        fireEvent.keyDown(ui.panelField(), { key: "Escape" }),
      );
      await settle(env);
      expect(env.session.cellEditState()).toBeNull();
      expect(ui.panelField().value).toBe("=B2*C2");
      expect(ui.barField().value).toBe("=B2*C2");
      expect(ui.panelField().hasAttribute("data-formula-draft")).toBe(false);
      expect(ui.barField().hasAttribute("data-formula-draft")).toBe(false);
      expect(await cell("D2", "formula")).toBe("=B2*C2");
      expect(env.session.canUndoCellEdit()).toBe(couldUndo);
      expect(env.mutationsSince(mark)).toEqual([]);

      // The panel's cell editor opens the same draft: the bar shows it.
      await act(async () =>
        fireEvent.keyDown(q(ui.grid, "[data-grid-surface]"), { key: "9" }),
      );
      expect(q<HTMLInputElement>(ui.grid, "[data-grid-editor]").value).toBe(
        "9",
      );
      expect(ui.barField().value).toBe("9");
      // Escape on the bar drops it from the cell editor too.
      await act(async () =>
        fireEvent.keyDown(ui.barField(), { key: "Escape" }),
      );
      await settle(env);
      expect(ui.grid.querySelector("[data-grid-editor]")).toBeNull();
      expect(ui.panelField().value).toBe("=B2*C2");

      // Begun in the panel, entered on the bar: written once, to D2.
      await act(async () =>
        fireEvent.change(ui.panelField(), { target: { value: "=B2*C2*4" } }),
      );
      await act(async () => fireEvent.keyDown(ui.barField(), { key: "Enter" }));
      await settle(env);
      expect(env.session.cellEditState()).toBeNull();
      expect(await cell("D2", "formula")).toBe("=B2*C2*4");
      expect(await cell("D2")).toBe("288");
      expect(await cell("D3", "formula")).toBeNull();
      expect(ui.panelField().value).toBe("=B2*C2*4");
      expect(ui.panelField().hasAttribute("data-formula-draft")).toBe(false);
      expect(ui.barField().value).toBe("=B2*C2*4");

      // One step: one undo puts D2's formula back.
      await act(async () => {
        expect(env.session.undoCellEdit()).toBe(true);
      });
      await settle(env);
      expect(await cell("D2", "formula")).toBe("=B2*C2");
      expect(ui.panelField().value).toBe("=B2*C2");
      expect(ui.barField().value).toBe("=B2*C2");
    });

    it("a draft left on D2 while D3 is selected stays D2's on the bar too", async () => {
      const ui = mount();
      await settle(env);
      await act(async () =>
        fireEvent.change(ui.panelField(), { target: { value: "=B2*C2*2" } }),
      );
      await act(async () => env.session.selectCell(2, 3));
      await settle(env);
      expect(q(ui.grid, "[data-grid-pending]").textContent).toContain("D2");
      expect(ui.barField().value).toBe("=B2*C2*2");
      expect(q(ui.bar, "[data-sheet-bar-cell]").textContent).toBe("D2");
      await act(async () => fireEvent.keyDown(ui.barField(), { key: "Enter" }));
      await settle(env);
      expect(await cell("D2", "formula")).toBe("=B2*C2*2");
      expect(await cell("D3", "formula")).toBeNull();
      expect(ui.grid.querySelector("[data-grid-pending]")).toBeNull();
    });
  },
);
