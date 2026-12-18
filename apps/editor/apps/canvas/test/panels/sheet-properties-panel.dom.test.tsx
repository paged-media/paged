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

// paged.sheet's Properties panel in the editor (Direct Layout 31.04, the
// schema renderer v2): sections by scope under a header naming the sheet
// and the selection, over a workbook paged.sheet keeps itself, through the
// editor's bundle loader, object registry and schema renderer.

import { existsSync } from "node:fs";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { covers } from "@paged-media/test-kit";

import {
  PROPERTIES_BIND,
  PROPERTIES_PANEL_ID,
  cellAddressOf,
  rangeAddressOf,
  sheetBundle,
} from "@paged-media/sheet";

import { unmountAll } from "./harness";
import {
  mountModulePanel,
  repoPath,
  wasmFromDisk,
  type ModulePanelHarness,
} from "./support/module-panel";

const SHEET_WASM = repoPath(
  "modules/sheet/packages/sheet-bundle/bin/sheet_js_bg.wasm",
);
// The editor tests build the module wasm; locally a checkout without it
// skips.
const built = existsSync(SHEET_WASM) || process.env.CI === "true";

let restore: () => void = () => {};
beforeAll(() => {
  restore = wasmFromDisk();
});
afterAll(() => restore());
afterEach(unmountAll);

type H = ModulePanelHarness<undefined>;

const get = async (h: H, address: string, path: string) => {
  const v = await h.bundleHost.objects.get(address, path);
  return v.kind === "value" ? v.value : null;
};

describe.skipIf(!built)("paged.sheet's Properties panel in the editor", () => {
  test("DL-31.04 — bold on 24 cells with mixed weights and formulas changes only their weights: values, formulas and number formats are as they were", async () => {
    covers("panel:media.paged.sheet.panel.properties");
    const h = await mountModulePanel(sheetBundle, PROPERTIES_PANEL_ID, {});
    await h.act(() =>
      h.registries.commands.invoke("media.paged.sheet.command.newWorkbook"),
    );
    await h.settle();
    const objects = h.bundleHost.objects;
    const [sheet] = await objects.query("plugin:media.paged.sheet/sheet");
    expect(sheet).toBeDefined();
    const sheetName = String(await get(h, sheet!, "name"));

    // D2:D25: numbers, formulas over column A, number formats, and every
    // third cell bold. A1:A25 hold the formulas' inputs; C2 and D26 are
    // the neighbours, bold off.
    const cell = (row: number, col: number) =>
      cellAddressOf(sheetName, row, col);
    const set = (address: string, path: string, value: unknown) =>
      ({ op: "set", address, path, value }) as const;
    const ops = [];
    for (let r = 0; r < 26; r++) ops.push(set(cell(r, 0), "input", `${r + 1}`));
    for (let i = 0; i < 24; i++) {
      const at = cell(i + 1, 3);
      ops.push(set(at, "input", i % 2 === 0 ? `=A${i + 2}*2` : `${i * 1.5}`));
      if (i % 4 === 1) ops.push(set(at, "numberFormat", "0.00"));
      if (i % 3 === 0) ops.push(set(at, "bold", true));
    }
    ops.push(set(cell(1, 2), "input", "neighbour"));
    ops.push(set(cell(25, 3), "input", "below"));
    const seeded = await objects.batch(ops);
    expect(seeded.applied).toBe(true);

    const range = rangeAddressOf(sheetName, 1, 3, 24, 1);
    const cells = Array.from({ length: 24 }, (_, i) => cell(i + 1, 3));
    const snapshot = async (addresses: string[]) => {
      const out: Record<string, unknown> = {};
      for (const a of addresses)
        for (const p of ["value", "formula", "numberFormat", "bold"])
          out[`${a}.${p}`] = await get(h, a, p);
      return out;
    };
    const neighbours = [cell(1, 2), cell(25, 3), cell(0, 3)];
    const before = await snapshot([...cells, ...neighbours]);
    // Mixed weights and formulas.
    expect(new Set(cells.map((a) => before[`${a}.bold`]))).toEqual(
      new Set([true, false]),
    );
    expect(cells.filter((a) => before[`${a}.formula`])).toHaveLength(12);

    // The grid's selection: D2:D25, D2 the active cell.
    await h.act(() => {
      h.bundleHost.bindings.publish(PROPERTIES_BIND.cell, cell(1, 3));
      h.bundleHost.bindings.publish(PROPERTIES_BIND.range, range);
    });
    await h.settle();

    // The header names the sheet and the selection; the selection's
    // section comes before the active cell's.
    const top = h.root.querySelector<HTMLElement>("[data-schema-header]")!;
    expect(top.querySelector("[data-schema-header-title]")?.textContent).toBe(
      sheetName,
    );
    expect(top.querySelector("[data-schema-header-detail]")?.textContent).toBe(
      "D2:D25 · 24 cells",
    );
    const sections = [
      ...h.root.querySelectorAll<HTMLElement>("[data-schema-section]"),
    ].filter((s) => !s.hidden);
    const titles = sections.map((s) => s.getAttribute("data-schema-section"));
    expect(titles.indexOf("Selection")).toBeLessThan(
      titles.indexOf("Active cell"),
    );
    expect(titles.indexOf("Active cell")).toBeLessThan(titles.indexOf("Sheet"));
    const selection = sections.find(
      (s) => s.getAttribute("data-schema-section") === "Selection",
    )!;
    expect(selection.querySelector("[data-section-detail]")?.textContent).toBe(
      "D2:D25 · 24 cells",
    );
    const activeCell = sections.find(
      (s) => s.getAttribute("data-schema-section") === "Active cell",
    )!;
    expect(activeCell.querySelector("[data-section-detail]")?.textContent).toBe(
      "D2",
    );

    // Bold on the selection: the field is mixed, one press makes it bold.
    const bold = selection.querySelector<HTMLElement>(
      '[data-plugin-property-field="bold"]',
    )!;
    const control = bold.querySelector<HTMLElement>(
      "[role='switch'], [role='checkbox'], input[type='checkbox'], button",
    )!;
    // Mixed weights read as mixed, not as the first cell's.
    expect(bold.querySelector("[data-mixed]")).not.toBeNull();
    const from = h.mark();
    await h.click(control);
    await h.settle();
    expect(h.mutations(from).length).toBeGreaterThan(0);

    const after = await snapshot([...cells, ...neighbours]);
    for (const a of cells) {
      expect(after[`${a}.bold`]).toBe(true);
      for (const p of ["value", "formula", "numberFormat"])
        expect(after[`${a}.${p}`]).toEqual(before[`${a}.${p}`]);
    }
    // Only the selected cells' weights changed.
    const changed = Object.keys(after).filter(
      (k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]),
    );
    expect(changed.sort()).toEqual(
      cells
        .filter((a) => before[`${a}.bold`] !== true)
        .map((a) => `${a}.bold`)
        .sort(),
    );
  });
});
