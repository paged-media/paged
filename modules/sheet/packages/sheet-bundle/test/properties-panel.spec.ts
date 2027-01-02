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

// ADR 323 — the sheet properties panel declares property rows (fields, not
// widgets); every row is a writable row of its kind's schema, the address
// forms are well-formed (plugin-sdk validatePanelSchema), and the active
// cell is published as an address the cell rows read.

import { describe, expect, it } from "bun:test";

import type { PropertySchema } from "@paged-media/plugin-api";
import { propertyRowsOf, validatePanelSchema } from "@paged-media/plugin-sdk";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";

import manifest from "../manifest.json";
import { SHEET_KINDS, SHEET_SCHEMAS, type SheetKind } from "../src/declared";
import {
  BIND,
  labelOf,
  PROPERTIES_PANEL_ID,
  SHEET_PANEL_FIELDS,
  SHEET_PROPERTIES_PANEL,
  activeCellAddress,
  publishPropertyBindings,
  sheetPropertiesPanel,
} from "../src/panels/properties-panel";

const PREFIX = `plugin:${manifest.id}/`;
const schemaOf = (k: string): readonly PropertySchema[] | undefined => {
  const kind = k.slice(PREFIX.length) as SheetKind;
  return k.startsWith(PREFIX) && SHEET_KINDS.includes(kind)
    ? SHEET_SCHEMAS[kind]
    : undefined;
};

describe("sheet properties panel (property rows)", () => {
  it("validates against the kinds' schemas", () => {
    expect(
      validatePanelSchema(SHEET_PROPERTIES_PANEL, {
        pluginId: manifest.id,
        schemaOf,
      }),
    ).toEqual([]);
  });

  it("every SHEET_PANEL_FIELDS entry is a writable row, rendered through a property row", () => {
    for (const f of SHEET_PANEL_FIELDS) {
      const row = SHEET_SCHEMAS[f.kind].find((r) => r.path === f.path);
      expect(row, `${f.kind}.${f.path}`).toBeDefined();
      expect(row!.access ?? "readWrite", `${f.kind}.${f.path}`).toBe(
        "readWrite",
      );
    }
    const rows = propertyRowsOf(SHEET_PROPERTIES_PANEL).map(
      (r) => `${r.field.kind!.slice(PREFIX.length)}.${r.field.path}`,
    );
    // A chart's twice: the one selected on the sheet, and the one in the list.
    expect([...new Set(rows)].sort()).toEqual(
      SHEET_PANEL_FIELDS.map((f) => `${f.kind}.${f.path}`).sort(),
    );
    // Tables are edited from the panel too (ADR 517).
    expect(SHEET_PANEL_FIELDS.some((f) => (f.kind as string) === "table")).toBe(
      true,
    );
  });

  it("covers EVERY writable row of every kind (derived / read-only rows are readouts)", () => {
    const declared = new Set(
      SHEET_PANEL_FIELDS.map((f) => `${f.kind}.${f.path}`),
    );
    const writable = SHEET_KINDS.flatMap((k) =>
      SHEET_SCHEMAS[k]
        .filter((r) => (r.access ?? "readWrite") === "readWrite")
        .map((r) => `${k}.${r.path}`),
    );
    expect(writable.filter((w) => !declared.has(w))).toEqual([]);
  });

  it("list rows: range grids row by row at a fixed shape, chart series as struct items", () => {
    const row = (kind: string, path: string) =>
      propertyRowsOf(SHEET_PROPERTIES_PANEL).find(
        (r) => r.field.kind === `${PREFIX}${kind}` && r.field.path === path,
      )!.field;
    for (const p of ["values", "inputs"]) {
      expect(row("range", p).items).toEqual({
        add: false,
        remove: false,
        reorder: false,
      });
      expect(row("range", p).address).toEqual({ bind: BIND.range });
    }
    expect(row("chart", "series").items).toMatchObject({
      fields: [
        { field: "name", label: "Name" },
        { field: "values", label: "Values" },
        { field: "categories", label: "Labels" },
        { field: "color", label: "Color" },
      ],
      itemLabel: "name",
    });
  });

  it("names every row in words, in the editor's language", () => {
    const labels = () =>
      propertyRowsOf(sheetPropertiesPanel()).map((r) => r.field.label);
    // No row falls back to its path ("seriesColorGroup").
    for (const label of labels()) expect(label).toMatch(/^[A-Z][^A-Z]*$/);
    setActiveStrings(createStrings("de", BUILT_IN_LOCALES["de"]));
    try {
      expect(labels()).toEqual(
        expect.arrayContaining([
          "Fixierte Zeilen",
          "Fixierte Spalten",
          "Iterative Berechnung",
          "Diagrammstil",
        ]),
      );
    } finally {
      setActiveStrings(createStrings());
    }
  });

  it("is declared in the manifest", () => {
    expect(manifest.contributes.panels).toContain(PROPERTIES_PANEL_ID);
  });

  it("publishes the grid's active cell as the cell rows' address", () => {
    let active: { row: number; col: number } | null = { row: 1, col: 2 };
    let grid: {
      anchorRow: number;
      anchorCol: number;
      rows: number;
      cols: number;
    } | null = { anchorRow: 1, anchorCol: 2, rows: 1, cols: 1 };
    let object: { id: string; name: string } | null = null;
    const listeners: Array<(c: { kind: string }) => void> = [];
    const session = {
      state: () => ({ activeSheet: 7, gridSelection: grid }),
      activeCell: () => active,
      sheets: () => [{ id: 7, name: "Sheet1", rows: 3, cols: 3 }],
      selectedObject: () => object,
      onDidChange: (l: (c: { kind: string }) => void) => (
        listeners.push(l),
        { dispose() {} }
      ),
    };
    expect(activeCellAddress(session as never)).toBe(`${PREFIX}cell/Sheet1!C2`);
    const values = new Map<string, unknown>();
    const host = {
      bindings: {
        publish: (n: string, v: unknown) => values.set(n, v),
        get: (n: string) => values.get(n),
        delete: (n: string) => values.delete(n),
        onDidChange: () => ({ dispose() {} }),
      },
      selection: { get: () => [], onDidChange: () => ({ dispose() {} }) },
      objects: {
        query: async () => [],
        get: async () => ({ kind: "absent" }),
        onDidChange: () => ({ dispose() {} }),
      },
    };
    const d = publishPropertyBindings(host as never, session as never);
    expect(values.get(BIND.cell)).toBe(`${PREFIX}cell/Sheet1!C2`);
    // One cell selected: no range (the Cell section edits it).
    expect(values.has(BIND.range)).toBe(false);
    grid = { anchorRow: 0, anchorCol: 0, rows: 3, cols: 2 };
    for (const l of listeners) l({ kind: "selection" });
    expect(values.get(BIND.range)).toBe(`${PREFIX}range/Sheet1!A1:B3`);
    // A chart selected on the sheet is what the rows edit; a picture has none,
    // and the cells under either are left alone.
    object = { id: "chart:2", name: "Costs" };
    for (const l of listeners) l({ kind: "selection" });
    expect(values.get(BIND.chosenChart)).toBe(`${PREFIX}chart/2`);
    expect(values.has(BIND.range) || values.has(BIND.cell)).toBe(false);
    expect(values.get(BIND.title)).toBe("Sheet1");
    expect(values.get(BIND.headerDetail)).toBe("Costs");
    object = { id: "xl/drawings/drawing1.xml#3", name: "Logo" };
    for (const l of listeners) l({ kind: "selection" });
    expect(values.has(BIND.chosenChart)).toBe(false);
    expect(values.get(BIND.headerDetail)).toBe("Logo");
    object = null;
    grid = null;
    active = { row: 0, col: 0 };
    for (const l of listeners) l({ kind: "selection" });
    expect(values.get(BIND.cell)).toBe(`${PREFIX}cell/Sheet1!A1`);
    active = null;
    for (const l of listeners) l({ kind: "selection" });
    expect(values.has(BIND.cell)).toBe(false);
    expect(values.has(BIND.range)).toBe(false);
    d.dispose();
  });
  it("names the sheet and what the rows edit: the header and the sections' details (Direct Layout 31.04)", () => {
    expect(labelOf(`${PREFIX}range/Costs!D2:D25`, "range")).toEqual({
      sheet: "Costs",
      a1: "D2:D25",
      cells: 24,
    });
    expect(labelOf(`${PREFIX}range/Q1%20costs!B3:C4`, "range")).toEqual({
      sheet: "Q1 costs",
      a1: "B3:C4",
      cells: 4,
    });
    expect(labelOf(`${PREFIX}cell/Costs!D2`, "cell")).toEqual({
      sheet: "Costs",
      a1: "D2",
      cells: 1,
    });
    expect(labelOf(`${PREFIX}cell/Costs!D2`, "range")).toBeNull();
    expect(labelOf(undefined, "cell")).toBeNull();
    // Narrowest scope first: the selection, then the active cell.
    const ids = SHEET_PROPERTIES_PANEL.sections.map((s) => s.id ?? s.title);
    expect(ids.indexOf("range")).toBeLessThan(ids.indexOf("cell"));
    expect(SHEET_PROPERTIES_PANEL.header?.title).toEqual({ bind: BIND.title });
  });
});
