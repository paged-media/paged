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

// ADR 323 (object-model design §4 "Panels") — the workbook's object
// properties as a SCHEMA panel of property rows: the host renders each row
// with its one schema-driven `PropertyField` over `host.objects` (widget
// from the kind's schema row, one undo step per commit, "Bind to data…" on
// every field). The bundle declares fields, never widgets. The Workbook and
// Grid panels keep their own controls.
//
//   · Workbook — the one workbook (an explicit address).
//   · Sheet / Named range / Chart — a list (publishObjectList) and the
//     picked object's rows, addressed `{ bind }`.
//   · Cell — the grid's ACTIVE cell, published from the session.
//   · Selected range — the grid selection (more than one cell), published
//     from the session: value / input grids row by row, formula fill and
//     the format rows across the whole range.
//
// Direct Layout 31.04 (schema v1.3, editor ADR 1248): the sections go by
// scope, the narrowest first — the selection (only while there is one),
// the active cell, the sheet, the workbook — under a sticky header that
// names the sheet and what the rows edit ("D2:D25 · 24 cells"). A format
// set on the selection writes that format on its cells and nothing else.
//   · Chart series — a list of struct items (values / categories ranges,
//     name, colour), edited item by item (plugin-sdk planValueEdit).

import type {
  Address,
  BundleHost,
  Disposable,
  PanelSchema,
  PanelSchemaPropertyRow,
  PanelSchemaRow,
} from "@paged-media/plugin-api";
import { propertyRows, publishObjectList } from "@paged-media/plugin-sdk";
import { listingHost } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import { CHART_KINDS, PLUGIN_ID } from "../declared";
import {
  WORKBOOK_ADDRESS,
  cellAddressOf,
  rangeAddressOf,
} from "../object-model";
import { FIELD, PANELS, PROPERTIES } from "../messages";
import { rectOfA1 } from "../../../sheet-host-model/src";
import type { WorkbookSession } from "../session";
import { tokenLabel } from "./format-section";

export const PROPERTIES_PANEL_ID = "media.paged.sheet.panel.properties";

type FieldKind =
  "workbook" | "sheet" | "cell" | "range" | "namedRange" | "chart" | "table";

/** The schema-driven panel fields (ADR 323 / Wave 4), in panel order. Every
 *  entry is a writable row of its kind (a spec holds it to that). */
export const SHEET_PANEL_FIELDS: ReadonlyArray<{
  kind: FieldKind;
  path: string;
  group: string;
}> = [
  { kind: "workbook", path: "name", group: "Workbook" },
  { kind: "workbook", path: "iterative", group: "Workbook" },
  { kind: "workbook", path: "chartStyle", group: "Workbook" },
  { kind: "sheet", path: "name", group: "Sheet" },
  { kind: "sheet", path: "freezeRows", group: "Sheet" },
  { kind: "sheet", path: "freezeCols", group: "Sheet" },
  { kind: "cell", path: "value", group: "Cell" },
  { kind: "cell", path: "formula", group: "Cell" },
  { kind: "cell", path: "input", group: "Cell" },
  { kind: "cell", path: "numberFormat", group: "Cell" },
  { kind: "cell", path: "fontName", group: "Cell" },
  { kind: "cell", path: "fontSize", group: "Cell" },
  { kind: "cell", path: "bold", group: "Cell" },
  { kind: "cell", path: "italic", group: "Cell" },
  { kind: "cell", path: "underline", group: "Cell" },
  { kind: "cell", path: "fontColor", group: "Cell" },
  { kind: "cell", path: "fill", group: "Cell" },
  { kind: "cell", path: "hAlign", group: "Cell" },
  { kind: "cell", path: "vAlign", group: "Cell" },
  { kind: "cell", path: "wrap", group: "Cell" },
  { kind: "range", path: "values", group: "Selected range" },
  { kind: "range", path: "inputs", group: "Selected range" },
  { kind: "range", path: "formula", group: "Selected range" },
  { kind: "range", path: "numberFormat", group: "Selected range" },
  { kind: "range", path: "fontName", group: "Selected range" },
  { kind: "range", path: "fontSize", group: "Selected range" },
  { kind: "range", path: "bold", group: "Selected range" },
  { kind: "range", path: "italic", group: "Selected range" },
  { kind: "range", path: "underline", group: "Selected range" },
  { kind: "range", path: "fontColor", group: "Selected range" },
  { kind: "range", path: "fill", group: "Selected range" },
  { kind: "range", path: "hAlign", group: "Selected range" },
  { kind: "range", path: "vAlign", group: "Selected range" },
  { kind: "range", path: "wrap", group: "Selected range" },
  { kind: "namedRange", path: "name", group: "Named range" },
  { kind: "namedRange", path: "refersTo", group: "Named range" },
  { kind: "namedRange", path: "scope", group: "Named range" },
  { kind: "chart", path: "kind", group: "Chart" },
  { kind: "chart", path: "title", group: "Chart" },
  { kind: "chart", path: "legend", group: "Chart" },
  { kind: "chart", path: "series", group: "Chart" },
  { kind: "chart", path: "categoryAxisTitle", group: "Chart" },
  { kind: "chart", path: "valueAxisTitle", group: "Chart" },
  { kind: "chart", path: "valueAxisMin", group: "Chart" },
  { kind: "chart", path: "valueAxisMax", group: "Chart" },
  { kind: "chart", path: "roles", group: "Chart" },
  { kind: "chart", path: "seriesColorGroup", group: "Chart" },
  { kind: "table", path: "name", group: "Table" },
  { kind: "table", path: "range", group: "Table" },
  { kind: "table", path: "totalsRow", group: "Table" },
  { kind: "table", path: "style", group: "Table" },
  { kind: "table", path: "bandedRows", group: "Table" },
  { kind: "table", path: "bandedColumns", group: "Table" },
  { kind: "table", path: "firstColumn", group: "Table" },
  { kind: "table", path: "lastColumn", group: "Table" },
];

const qualified = (kind: FieldKind) => `plugin:${PLUGIN_ID}/${kind}`;

/** Published bindings the lists and their property rows share. */
export const BIND = {
  cell: "sheet.properties.cell",
  range: "sheet.properties.range",
  sheets: "sheet.properties.sheets",
  sheet: "sheet.properties.sheet",
  names: "sheet.properties.namedRanges",
  name: "sheet.properties.namedRange",
  charts: "sheet.properties.charts",
  chart: "sheet.properties.chart",
  tables: "sheet.properties.tables",
  table: "sheet.properties.table",
  /** The chart that is selected on the sheet. */
  chosenChart: "sheet.properties.chosenChart",
  /** The header: the sheet's name, what the rows edit. */
  title: "sheet.properties.title",
  headerDetail: "sheet.properties.headerDetail",
  /** "D2:D25 · 24 cells", "D2". */
  rangeLabel: "sheet.properties.rangeLabel",
  cellLabel: "sheet.properties.cellLabel",
} as const;

const pathsOf = (group: string) =>
  SHEET_PANEL_FIELDS.filter((f) => f.group === group).map((f) => f.path);
const kindOf = (group: string) =>
  SHEET_PANEL_FIELDS.find((f) => f.group === group)!.kind;

const list = (rows: string, select: string): PanelSchemaRow => ({
  widget: "paged.list",
  list: {
    items: { kind: "binding", bind: rows },
    labelField: "name",
    secondaryField: "secondary",
    selectionBinding: select,
  },
});

/** List / struct presentation per (kind.path). A range's rows are fixed
 *  by its shape (a write must match it), so its value grids edit row by
 *  row without add / remove / reorder; a chart's series are a stack of
 *  struct items titled by their name. The words are the panel's own, in the
 *  editor's locale. */
const rowOptions = (): Readonly<
  Record<string, Omit<PanelSchemaPropertyRow, "field" | "path" | "address">>
> => ({
  "range.values": { items: { add: false, remove: false, reorder: false } },
  "range.inputs": { items: { add: false, remove: false, reorder: false } },
  "chart.series": {
    items: {
      fields: (["name", "values", "categories", "color"] as const).map(
        (field) => ({ field, label: t(FIELD[field]) }),
      ),
      itemLabel: "name",
      newItem: { values: "", categories: "", name: "", color: "" },
    },
  },
  "chart.kind": {
    options: CHART_KINDS.map((value) => ({
      value,
      label: tokenLabel(t, value),
    })),
  },
  "workbook.chartStyle": {
    fields: [
      { field: "roles", label: t(FIELD.elementStyles) },
      { field: "seriesColorGroup", label: t(FIELD.seriesColors) },
    ],
  },
});

/** A row's label where its message is not named after its path. */
const LABELS: Readonly<Record<string, string>> = {
  "range.formula": FIELD.formulaFill,
  "table.style": FIELD.tableStyle,
  "chart.roles": FIELD.elementStyles,
  "chart.seriesColorGroup": FIELD.seriesColors,
};

const labelOfRow = (kind: FieldKind, path: string): string => {
  const own = (FIELD as Readonly<Record<string, string>>)[path];
  const key = LABELS[`${kind}.${path}`] ?? own;
  return key ? t(key) : path;
};

/** A group's section title, in the editor's locale. */
const GROUP_TITLES: Readonly<Record<string, string>> = {
  Cell: PROPERTIES.cell,
  "Selected range": PROPERTIES.range,
  Sheet: PROPERTIES.sheet,
  Workbook: PROPERTIES.workbook,
  "Named range": PROPERTIES.namedRange,
  Chart: PROPERTIES.chart,
  Table: PROPERTIES.table,
};

const section = (
  group: string,
  address: Parameters<typeof propertyRows>[2],
  lead: PanelSchemaRow[] = [],
) => {
  const kind = kindOf(group);
  const options = rowOptions();
  return {
    title: GROUP_TITLES[group] ? t(GROUP_TITLES[group]) : group,
    rows: [
      ...lead,
      ...propertyRows(qualified(kind), pathsOf(group), address, {
        row: (p) => ({
          label: labelOfRow(kind, p),
          ...options[`${kind}.${p}`],
        }),
      }),
    ],
  };
};

/** The panel, from `SHEET_PANEL_FIELDS`, its titles in the editor's
 *  locale (read when the panel is registered). */
export const sheetPropertiesPanel = (): PanelSchema => ({
  id: PROPERTIES_PANEL_ID,
  title: t(PANELS.properties),
  icon: "panel-canvas",
  defaultDock: "right",
  header: {
    title: { bind: BIND.title },
    detail: { bind: BIND.headerDetail },
    visible: { bind: BIND.title },
  },
  sections: [
    // By scope, the narrowest first: what is selected on the sheet, the
    // selection while there is one, then the active cell.
    {
      ...section("Chart", { bind: BIND.chosenChart }),
      id: "chosenChart",
      visible: { bind: BIND.chosenChart },
    },
    {
      ...section("Selected range", { bind: BIND.range }),
      id: "range",
      detail: { bind: BIND.rangeLabel },
      visible: { bind: BIND.range },
    },
    {
      ...section("Cell", { bind: BIND.cell }),
      id: "cell",
      detail: { bind: BIND.cellLabel },
      visible: { bind: BIND.cell },
    },
    section("Sheet", { bind: BIND.sheet }, [list(BIND.sheets, BIND.sheet)]),
    section("Workbook", { addresses: [WORKBOOK_ADDRESS] }),
    {
      ...section("Named range", { bind: BIND.name }, [
        list(BIND.names, BIND.name),
      ]),
      collapsible: true,
    },
    {
      ...section("Chart", { bind: BIND.chart }, [
        list(BIND.charts, BIND.chart),
      ]),
      collapsible: true,
    },
    {
      ...section("Table", { bind: BIND.table }, [
        list(BIND.tables, BIND.table),
      ]),
      collapsible: true,
    },
  ],
});

/** The panel in the active locale at load (the bundle's tests read it). */
export const SHEET_PROPERTIES_PANEL: PanelSchema = sheetPropertiesPanel();

const sheetName = (session: WorkbookSession): string | null => {
  const { activeSheet } = session.state();
  return session.sheets().find((s) => s.id === activeSheet)?.name ?? null;
};

/** The address of the chart an object of a sheet is; null for another
 *  object. */
const chartAddressOf = (id: string): Address | null => {
  const index = /^chart:(\d+)$/.exec(id)?.[1];
  return index ? (`${qualified("chart")}/${index}` as Address) : null;
};

/** The grid's active cell as an address, or null. */
export function activeCellAddress(session: WorkbookSession): Address | null {
  const sheet = session.state().activeSheet;
  const at = session.activeCell();
  if (sheet === null || !at) return null;
  const name = session.sheets().find((s) => s.id === sheet)?.name;
  return name ? cellAddressOf(name, at.row, at.col) : null;
}

/** The grid selection as a range address, or null (no selection, or a
 *  single cell: the Cell section edits that one). */
export function selectedRangeAddress(session: WorkbookSession): Address | null {
  const st = session.state();
  const g = st.gridSelection;
  if (st.activeSheet === null || !g || (g.rows <= 1 && g.cols <= 1))
    return null;
  const name = session.sheets().find((s) => s.id === st.activeSheet)?.name;
  return name
    ? rangeAddressOf(name, g.anchorRow, g.anchorCol, g.rows, g.cols)
    : null;
}

/** Keep the panel's bindings live: the active cell (from the session) and
 *  the sheet / named-range / chart lists (from `host.objects`). */
export function publishPropertyBindings(
  host: BundleHost,
  session: WorkbookSession,
): Disposable {
  const publishCell = () => {
    // A chart, a picture or a shape on a worksheet is selected instead of
    // the cells: their rows would change something else.
    const object = session.selectedObject();
    const chart = object && chartAddressOf(object.id);
    if (!chart) host.bindings.delete(BIND.chosenChart);
    else if (host.bindings.get(BIND.chosenChart) !== chart)
      host.bindings.publish(BIND.chosenChart, chart);
    const a = object ? null : activeCellAddress(session);
    if (a === null) host.bindings.delete(BIND.cell);
    else if (host.bindings.get(BIND.cell) !== a)
      host.bindings.publish(BIND.cell, a);
    const r = object ? null : selectedRangeAddress(session);
    if (r === null) host.bindings.delete(BIND.range);
    else if (host.bindings.get(BIND.range) !== r)
      host.bindings.publish(BIND.range, r);
  };
  publishCell();
  const sub = session.onDidChange(() => {
    publishCell();
    publishLabels();
  });
  // The header and the sections' details, from the published addresses
  // (whoever published them: the grid's selection, a script).
  const publishLabels = () => {
    const cell = labelOf(host.bindings.get(BIND.cell), "cell");
    const range = labelOf(host.bindings.get(BIND.range), "range");
    const set = (name: string, v: string | null) => {
      if (v === null) host.bindings.delete(name);
      else if (host.bindings.get(name) !== v) host.bindings.publish(name, v);
    };
    const rangeText = range
      ? t(PROPERTIES.rangeDetail, { range: range.a1, count: range.cells })
      : null;
    set(BIND.rangeLabel, rangeText);
    set(BIND.cellLabel, cell?.a1 ?? null);
    const object = session.selectedObject();
    set(
      BIND.title,
      object ? sheetName(session) : (range?.sheet ?? cell?.sheet ?? null),
    );
    set(BIND.headerDetail, object?.name ?? rangeText ?? cell?.a1 ?? null);
  };
  publishLabels();
  const labelSub = host.bindings.onDidChange((name) => {
    if (name === BIND.cell || name === BIND.range) publishLabels();
  });
  const chartHost = listingHost(host, (path, value) =>
    path === "kind" ? tokenLabel(t, String(value)) : value,
  );
  const lists = [
    publishObjectList(host, {
      rows: BIND.sheets,
      select: BIND.sheet,
      selector: () => qualified("sheet"),
    }),
    publishObjectList(host, {
      rows: BIND.names,
      select: BIND.name,
      selector: () => qualified("namedRange"),
      secondaryPath: "refersTo",
    }),
    // A chart's type reads in words ("Stacked column").
    publishObjectList(chartHost, {
      rows: BIND.charts,
      select: BIND.chart,
      selector: () => qualified("chart"),
      labelPath: "title",
      secondaryPath: "kind",
    }),
    publishObjectList(host, {
      rows: BIND.tables,
      select: BIND.table,
      selector: () => qualified("table"),
      secondaryPath: "range",
    }),
  ];
  // A workbook loading / switching sheets changes the lists the object
  // model does not announce: re-read on the session's structural changes.
  const listSub = session.onDidChange((c) => {
    if (c.kind === "other") for (const l of lists) void l.refresh();
  });
  return {
    dispose() {
      sub.dispose();
      labelSub.dispose();
      listSub.dispose();
      for (const l of lists) l.dispose();
    },
  };
}

/** What a cell or range address names: its sheet, its A1 text and how
 *  many cells it holds. */
export function labelOf(
  address: unknown,
  kind: "cell" | "range",
): { sheet: string; a1: string; cells: number } | null {
  const prefix = `plugin:${PLUGIN_ID}/${kind}/`;
  if (typeof address !== "string" || !address.startsWith(prefix)) return null;
  const id = address
    .slice(prefix.length)
    .replace(/%20/g, " ")
    .replace(/%25/g, "%");
  const bang = id.lastIndexOf("!");
  if (bang < 0) return null;
  const sheet = id.slice(0, bang);
  const a1 = id.slice(bang + 1);
  const r = rectOfA1(a1);
  const cells = r ? (r.bottom - r.top + 1) * (r.right - r.left + 1) : 1;
  return { sheet, a1, cells };
}
