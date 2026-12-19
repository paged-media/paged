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

// Direct Layout 09.63, 09.64 — the sheet's control bar over the real sheet
// engine (happy-dom, `bun run test:dom`): the controls the bundle
// contributes to the `sheet` edit context, rendered as the host's bar
// renders a custom control, checked against the workbook, its history and
// the focus.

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
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";

import {
  P,
  headlessEnv,
  initSheetWasm,
  unitEnv,
  value,
  type SheetEnv,
} from "./conformance/env";
import { ENGINE_BUILT, exportedTableCells } from "./perf/workload";

type UnitEnv = Awaited<ReturnType<typeof unitEnv>>;
type HeadlessEnv = Awaited<ReturnType<typeof headlessEnv>>;

const NS = "media.paged.sheet.bar";
const COSTS = "SKU,Price,Qty,Total\nA-42,4.5,16,\nB-83,5,4,\nC-15,2.4,9,\n";

const q = <T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  sel: string,
): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`no ${sel} on the bar`);
  return el;
};

async function settle(env: SheetEnv): Promise<void> {
  await act(async () => {
    await env.settle();
  });
}

/** What a host recorded of the bar: its groups and its controls. */
interface Recorded {
  groups: ControlGroupContribution[];
  controls: ControlContribution[];
}

const ofFake = (env: UnitEnv): Recorded => ({
  groups: env.fake.registered<ControlGroupContribution>("controlGroups"),
  controls: env.fake.registered<ControlContribution>("controls"),
});

const ofHeadless = (env: HeadlessEnv): Recorded => ({
  groups: env.h.controlGroupsContributed(),
  controls: env.h.controlsContributed(),
});

/** The bar as the host draws it for the `sheet` context: every group the
 *  bundle registered, in order, its controls in registration order. */
function mountBar(recorded: Recorded) {
  const groups = recorded.groups
    .filter((g) => g.id.startsWith(NS) && g.contexts.includes("sheet"))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const controls = recorded.controls.filter((c) => c.id.startsWith(NS));
  const props: ControlProps = {
    context: "sheet",
    placement: "bar",
    compact: false,
  };
  return render(
    createElement(
      "div",
      { "data-bar": "" },
      groups.map((g) =>
        createElement(
          "div",
          { key: g.id, "data-group": g.id },
          controls
            .filter((c) => c.group === g.id)
            .map((c) =>
              createElement(
                "div",
                { key: c.id, "data-control": c.id },
                createElement(c.render as ComponentType<ControlProps>, props),
              ),
            ),
        ),
      ),
    ),
  ).container;
}

describe.skipIf(!ENGINE_BUILT)(
  "the sheet's control bar (sheet ADR 532, Direct Layout 09.63, 09.64)",
  () => {
    setDefaultTimeout(30_000);
    let env: SheetEnv;
    beforeAll(initSheetWasm);
    afterEach(() => {
      cleanup();
      env.dispose();
    });

    const cell = (a1: string, path = "value") =>
      value(env, `${P}/cell/costs!${a1}`, path);

    async function open(csv: string): Promise<number> {
      await env.importer("media.paged.sheet.importer.csv").import({
        name: "costs.csv",
        bytes: new TextEncoder().encode(csv),
        mimeType: "",
      });
      await env.settle();
      const sheet = env.session.state().activeSheet;
      if (sheet === null) throw new Error("no sheet");
      return sheet;
    }

    describe("09.63 Spreadsheet cell", () => {
      let headless: HeadlessEnv;
      /** The placed table's cells, as the exported document holds them. */
      const placedTable = async () =>
        (await exportedTableCells(headless.h)).map((t) => [...t.entries()]);
      beforeEach(async () => {
        headless = await headlessEnv();
        env = headless;
        const sheet = await open(COSTS);
        expect(env.session.editCell(sheet, 1, 3, "=B2*C2")).toBe(true);
        env.session.selectCell(1, 3);
        expect(env.session.setStyle({ numFmt: '"€"#,##0.00' }).ok).toBe(true);
        // Place the table, then work in its cells.
        env.session.setGridSelection(0, 0, 4, 4);
        expect(await env.session.lowerSelection()).not.toBeNull();
        await env.settle();
        env.session.selectCell(1, 3);
        await env.settle();
      });

      it("registers the bar on the sheet context: Back first, the cell's formula beside its result", () => {
        const groups = ofHeadless(headless).groups.filter((g) =>
          g.id.startsWith(NS),
        );
        expect(groups.map((g) => g.id)).toEqual([
          `${NS}.back`,
          `${NS}.cell`,
          `${NS}.range`,
          `${NS}.source`,
          `${NS}.view`,
        ]);
        for (const g of groups) expect(g.contexts).toEqual(["sheet"]);
        const cellIds = ofHeadless(headless)
          .controls.filter((c) => c.group === `${NS}.cell`)
          .map((c) => c.id);
        expect(cellIds.indexOf(`${NS}.cell.result`)).toBe(
          cellIds.indexOf(`${NS}.cell.formula`) + 1,
        );
      });

      it("DL-09.63 — Change the formula in D2 and press Escape: the original formula and €72.00 result return and the placed table remains unchanged", async () => {
        expect(await cell("D2", "formula")).toBe("=B2*C2");
        expect(await cell("D2", "display")).toBe("€72.00");
        const before = await placedTable();
        expect(before).toHaveLength(1);
        expect(new Map(before[0]).get("1:3")).toBe("€72.00");
        const root = mountBar(ofHeadless(headless));
        await settle(env);
        const field = q<HTMLInputElement>(root, "[data-sheet-bar-formula]");
        const result = q(root, "[data-sheet-bar-result]");
        expect(q(root, "[data-sheet-bar-cell]").textContent).toBe("D2");
        expect(field.value).toBe("=B2*C2");
        expect(field.getAttribute("aria-label")).toBe("Formula of D2");
        expect(result.textContent).toBe("€72.00");
        expect(q(root, "[data-sheet-bar-format]").textContent).toBe("EUR");
        expect(q(root, "[data-sheet-bar-source]").dataset.sheetBarSource).toBe(
          "file",
        );

        const mark = env.mark();
        const couldUndo = env.session.canUndoCellEdit();
        field.focus();
        await act(async () =>
          fireEvent.change(field, { target: { value: "=B2*C2*2" } }),
        );
        // The bar's text is the context's one draft, bound to D2.
        expect(env.session.cellEditState()).toMatchObject({
          row: 1,
          col: 3,
          text: "=B2*C2*2",
        });
        expect(field.getAttribute("data-formula-draft")).toBe("D2");
        expect(
          q<HTMLButtonElement>(root, "[data-sheet-bar-cancel]").disabled,
        ).toBe(false);
        // Nothing is written while it is typed: the result stays the cell's.
        expect(result.textContent).toBe("€72.00");
        expect(await cell("D2", "formula")).toBe("=B2*C2");

        await act(async () => fireEvent.keyDown(field, { key: "Escape" }));
        await settle(env);
        expect(env.session.cellEditState()).toBeNull();
        expect(field.value).toBe("=B2*C2");
        expect(field.hasAttribute("data-formula-draft")).toBe(false);
        expect(result.textContent).toBe("€72.00");
        expect(document.activeElement).toBe(field);
        // The workbook, its history and the placed frame are untouched.
        expect(await cell("D2", "formula")).toBe("=B2*C2");
        expect(await cell("D2", "display")).toBe("€72.00");
        expect(env.session.canUndoCellEdit()).toBe(couldUndo);
        expect(env.session.canRedoCellEdit()).toBe(false);
        expect(env.mutationsSince(mark)).toEqual([]);
        expect(await placedTable()).toEqual(before);
      });

      it("Enter writes the draft into its own cell; Expand grid keeps the draft bound to it", async () => {
        const root = mountBar(ofHeadless(headless));
        await settle(env);
        const field = q<HTMLInputElement>(root, "[data-sheet-bar-formula]");
        await act(async () =>
          fireEvent.change(field, { target: { value: "=B2*C2*2" } }),
        );
        // No surface shows the grid here: Expand opens the Grid panel and
        // the draft stays D2's.
        await act(async () =>
          fireEvent.click(q(root, "[data-sheet-bar-expand]")),
        );
        expect(env.opened).toContain("media.paged.sheet.panel.grid");
        expect(env.session.cellEditState()).toMatchObject({
          row: 1,
          col: 3,
          text: "=B2*C2*2",
        });
        await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
        await settle(env);
        expect(await cell("D2", "formula")).toBe("=B2*C2*2");
        expect(await cell("D2", "display")).toBe("€144.00");
        expect(q(root, "[data-sheet-bar-result]").textContent).toBe("€144.00");
        expect(await cell("D3", "formula")).toBeNull();
      });
    });

    describe("09.64 Spreadsheet range", () => {
      const ROWS = 24;
      let unit: UnitEnv;
      beforeEach(async () => {
        unit = unitEnv();
        env = unit;
        let csv = "SKU,Price,Qty,Total\n";
        for (let i = 0; i < ROWS; i++)
          csv += `S-${i},${1 + i * 0.5},${2 + i},\n`;
        const sheet = await open(csv);
        for (let r = 2; r <= ROWS + 1; r++)
          expect(env.session.editCell(sheet, r - 1, 3, `=B${r}*C${r}`)).toBe(
            true,
          );
        // Mixed weights: D2–D10 bold, the rest regular.
        env.session.setGridSelection(1, 3, 9, 1);
        expect(env.session.setStyle({ bold: true }).ok).toBe(true);
        await env.settle();
      });

      it("DL-09.64 — Set two decimal places for D2–D25: all 24 formulas and mixed font weights survive the display-format change", async () => {
        const formulas: unknown[] = [];
        for (let r = 2; r <= ROWS + 1; r++)
          formulas.push(await cell(`D${r}`, "formula"));
        expect(formulas[0]).toBe("=B2*C2");
        env.session.setGridSelection(1, 3, ROWS, 1);
        await env.settle();
        const root = mountBar(ofFake(unit));
        await settle(env);
        expect(q(root, "[data-sheet-bar-range]").textContent).toBe(
          "D2–D25 · 24 cells",
        );
        expect(q(root, "[data-sheet-bar-weight]").textContent).toBe("Mixed");

        const kind = q<HTMLSelectElement>(root, "[data-sheet-bar-format-kind]");
        await act(async () =>
          fireEvent.change(kind, { target: { value: "number" } }),
        );
        const decimals = q<HTMLInputElement>(
          root,
          "[data-sheet-bar-decimals] input",
        );
        decimals.focus();
        await act(async () => {
          fireEvent.change(decimals, { target: { value: "2" } });
          fireEvent.keyDown(decimals, { key: "Enter" });
        });
        expect(
          q(root, "[data-sheet-bar-decimals]").dataset.sheetBarDecimals,
        ).toBe("2");
        const mark = env.mark();
        await act(async () =>
          fireEvent.click(q(root, "[data-sheet-bar-format-range]")),
        );
        await settle(env);
        expect(q(root, "[data-sheet-bar-format-note]").textContent).toBe(
          "D2–D25 shows the new format.",
        );

        for (let r = 2; r <= ROWS + 1; r++) {
          expect(await cell(`D${r}`, "formula")).toBe(formulas[r - 2]);
          expect(await cell(`D${r}`, "numberFormat")).toBe("#,##0.00");
          expect(await cell(`D${r}`, "bold")).toBe(r <= 10);
        }
        expect(await cell("D2", "display")).toBe("2.00");
        expect(await cell("D25", "display")).toBe("312.50");
        expect(q(root, "[data-sheet-bar-weight]").textContent).toBe("Mixed");
        // The workbook's own history: one step, and undo restores it whole.
        expect(env.mutationsSince(mark)).toEqual([]);
        expect(env.session.undoCellEdit()).toBe(true);
        await env.settle();
        expect(await cell("D2", "numberFormat")).not.toBe("#,##0.00");
        expect(await cell("D25", "numberFormat")).not.toBe("#,##0.00");
        expect(await cell("D25", "formula")).toBe("=B25*C25");
      });
    });
  },
);
