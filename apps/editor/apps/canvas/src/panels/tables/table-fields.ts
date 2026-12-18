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

// The Table panel's shared half (the brief's 17.13): its words, the cell's
// and the table's object fields, and the readers over them. The views
// (Cell, Row / column, Table, Text) each take what they show from here.

import { useObjectField, type ObjectField } from "@paged-media/shell";

import { defineMessages } from "@paged-media/strings";

export const M = defineMessages("app.tablePanel", {
  top: "Top",
  center: "Center",
  bottom: "Bottom",
  justify: "Justify",
  left: "Left",
  right: "Right",
  empty:
    "Click into a table cell to edit its row, column, insets, fill, and " +
    "applied styles.",
  title: "Table",
  cellAddress: "Row {row}, Column {col}",
  row: "Row",
  column: "Column",
  rowsByColumns: "Rows × columns",
  rowHeight: "Row height",
  columnWidth: "Column width",
  addRow: "+ Row",
  removeRow: "− Row",
  addColumn: "+ Col",
  removeColumn: "− Col",
  deleteTable: "Delete table",
  headerFooter: "Header & footer",
  headerRows: "Header rows",
  addHeader: "+ Header",
  removeHeader: "− Header",
  footerRows: "Footer rows",
  addFooter: "+ Footer",
  removeFooter: "− Footer",
  totalRows: "Total rows",
  split: "Split",
  keepOptions: "Keep options",
  startRow: "Start row",
  keepWithNext: "Keep with next row",
  cell: "Cell",
  fill: "Fill",
  none: "[None]",
  tint: "Tint",
  insets: "Insets (T L B R)",
  vertJustify: "Vert. justify",
  cellStrokes: "Cell strokes",
  weightShort: "Wt",
  appliedStyles: "Applied styles",
  cellStyle: "Cell style",
  tableStyle: "Table style",
  textNote:
    "Cell text: pick the Type tool and click into a cell to edit its text " +
    "in place. This panel edits cell structure, fills, strokes, insets, " +
    "spans, and styles.",
  // ── the four views and the active range above them ──
  views: "Table views",
  viewCell: "Cell",
  viewRowColumn: "Row / column",
  viewTable: "Table",
  viewText: "Text",
  activeRange: "Active range",
  cellText: "Cell text",
  emptyCell: "Empty",
  unknown: "Unknown",
  currentSpan: "Current span",
  spanValue: "{rows} × {columns}",
  // ── merge: a proposal, named, with its content policy ──
  mergeSelected: "Merge selected cells",
  rows: "Rows",
  columns: "Columns",
  keepContents: "Keep contents",
  keepBoth: "Both values · New line",
  keepFirst: "First cell only · the others are kept for a split",
  rangeRow: "Row {row}, columns {from}–{to}",
  rangeColumn: "Rows {from}–{to}, column {col}",
  rangeBlock: "Rows {rowFrom}–{rowTo}, columns {colFrom}–{colTo}",
  merge: "Merge {range}",
  mergeNoteBoth:
    "The first cell's formatting applies to the merged values, one per line.",
  mergeNoteFirst:
    "Only the first cell's text shows; Split brings the others back.",
  mergeNoProposal: "Set more than one row or column to merge.",
  mergeTooLarge:
    "The table ends before that: {rows} rows and {columns} columns fit from this cell.",
  mergeUnknownSpan:
    "This cell's span could not be read. Enter the rows and columns to merge before merging.",
  mergeUnknownTable:
    "The table's size could not be read, so a merge cannot be checked.",
  cancel: "Cancel",
  unknownHeader:
    "The header and footer counts could not be read: add or remove rows only when you know the current depth.",
});

/** IDML `<Cell VerticalJustification>` values (same enum as the text
 *  frame preference). */
export const VJUSTIFY: ReadonlyArray<{ value: string; label: string }> = [
  { value: "TopAlign", label: M.top },
  { value: "CenterAlign", label: M.center },
  { value: "BottomAlign", label: M.bottom },
  { value: "JustifyAlign", label: M.justify },
];

/** The cell edges, by the name their paths carry, with their words. */
export const SIDE_LABELS: Readonly<Record<string, string>> = {
  Top: M.top,
  Bottom: M.bottom,
  Left: M.left,
  Right: M.right,
};

export const NO_TARGETS: readonly string[] = [];

// ADR 323 — every cell / table property is an object-model field on a
// `cell:<table>/<r>,<c>` or `table:<id>` address: reads and writes go
// through `host.objects` (one write = one undo step), and each control sits
// in an `ObjectFieldFrame` ("Bind to data…" + badges). Structure edits
// (rows, columns, spans, header/footer) are ops, not properties.

/** The cell's object fields, one per path, over its address. */
export function useCellFields(
  address: string | null,
): Record<string, ObjectField> {
  const targets = address ? [address] : NO_TARGETS;
  const at = (path: string) => ({ path, targets, schemaKind: "cell" });
  return {
    cellFillColor: useObjectField(at("cellFillColor")),
    cellInsetTop: useObjectField(at("cellInsetTop")),
    cellInsetLeft: useObjectField(at("cellInsetLeft")),
    cellInsetBottom: useObjectField(at("cellInsetBottom")),
    cellInsetRight: useObjectField(at("cellInsetRight")),
    cellVerticalJustification: useObjectField(at("cellVerticalJustification")),
    appliedCellStyle: useObjectField(at("appliedCellStyle")),
    // The span the cell has now, and its text (read-only paths of the
    // cell address: engine `virtual_set`).
    rowSpan: useObjectField(at("rowSpan")),
    columnSpan: useObjectField(at("columnSpan")),
    text: useObjectField(at("text")),
    cellTopEdgeStrokeColor: useObjectField(at("cellTopEdgeStrokeColor")),
    cellTopEdgeStrokeWeight: useObjectField(at("cellTopEdgeStrokeWeight")),
    cellTopEdgeStrokeTint: useObjectField(at("cellTopEdgeStrokeTint")),
    cellBottomEdgeStrokeColor: useObjectField(at("cellBottomEdgeStrokeColor")),
    cellBottomEdgeStrokeWeight: useObjectField(
      at("cellBottomEdgeStrokeWeight"),
    ),
    cellBottomEdgeStrokeTint: useObjectField(at("cellBottomEdgeStrokeTint")),
    cellLeftEdgeStrokeColor: useObjectField(at("cellLeftEdgeStrokeColor")),
    cellLeftEdgeStrokeWeight: useObjectField(at("cellLeftEdgeStrokeWeight")),
    cellLeftEdgeStrokeTint: useObjectField(at("cellLeftEdgeStrokeTint")),
    cellRightEdgeStrokeColor: useObjectField(at("cellRightEdgeStrokeColor")),
    cellRightEdgeStrokeWeight: useObjectField(at("cellRightEdgeStrokeWeight")),
    cellRightEdgeStrokeTint: useObjectField(at("cellRightEdgeStrokeTint")),
  };
}

/** The table's object fields, one per path, over its address. The counts
 *  are read-only. */
export function useTableFields(
  address: string | null,
): Record<string, ObjectField> {
  const targets = address ? [address] : NO_TARGETS;
  const at = (path: string) => ({ path, targets, schemaKind: "table" });
  return {
    appliedTableStyle: useObjectField(at("appliedTableStyle")),
    tableRowCount: useObjectField(at("tableRowCount")),
    tableColumnCount: useObjectField(at("tableColumnCount")),
    tableHeaderRowCount: useObjectField(at("tableHeaderRowCount")),
    tableFooterRowCount: useObjectField(at("tableFooterRowCount")),
  };
}

export const raw = (f: ObjectField | undefined): unknown =>
  f && f.state.state === "value" ? f.state.value : null;
export const num = (f: ObjectField | undefined): number | null => {
  const v = raw(f);
  return typeof v === "number" ? v : null;
};
export const str = (f: ObjectField | undefined): string | null => {
  const v = raw(f);
  return typeof v === "string" ? v : null;
};
/** A count read as integer-as-Length: null when it was not read. */
export const count = (f: ObjectField | undefined): number | null => {
  const n = num(f);
  return n === null ? null : Math.round(n);
};

/** One cell edge's stroke read-back. `color` is a swatch ref (or null
 *  ⇒ inherit/none); `weight`/`tint` are lengths (null ⇒ unset). */
export interface EdgeStroke {
  color: string | null;
  weight: number | null;
  tint: number | null;
}

export const EMPTY_EDGE: EdgeStroke = { color: null, weight: null, tint: null };

export interface CellReadback {
  fillColor: string | null;
  insetTop: number;
  insetLeft: number;
  insetBottom: number;
  insetRight: number;
  verticalJustification: string;
  appliedCellStyle: string;
  /** The span the cell has now; null when it could not be read. */
  rowSpan: number | null;
  columnSpan: number | null;
  /** Its text, paragraphs joined by `\n`; null when not read. */
  text: string | null;
  edgeTop: EdgeStroke;
  edgeBottom: EdgeStroke;
  edgeLeft: EdgeStroke;
  edgeRight: EdgeStroke;
}

export function readCell(f: Record<string, ObjectField>): CellReadback {
  const edge = (side: string): EdgeStroke => ({
    color: str(f[`cell${side}EdgeStrokeColor`]),
    weight: num(f[`cell${side}EdgeStrokeWeight`]),
    tint: num(f[`cell${side}EdgeStrokeTint`]),
  });
  return {
    fillColor: str(f.cellFillColor),
    insetTop: num(f.cellInsetTop) ?? 0,
    insetLeft: num(f.cellInsetLeft) ?? 0,
    insetBottom: num(f.cellInsetBottom) ?? 0,
    insetRight: num(f.cellInsetRight) ?? 0,
    verticalJustification: str(f.cellVerticalJustification) ?? "",
    appliedCellStyle: str(f.appliedCellStyle) ?? "",
    rowSpan: count(f.rowSpan),
    columnSpan: count(f.columnSpan),
    text: str(f.text),
    edgeTop: edge("Top"),
    edgeBottom: edge("Bottom"),
    edgeLeft: edge("Left"),
    edgeRight: edge("Right"),
  };
}

export interface TableReadback {
  appliedTableStyle: string;
  /** The counts (integer-as-Length); null when the engine did not answer. */
  rowCount: number | null;
  columnCount: number | null;
  headerRows: number | null;
  footerRows: number | null;
}

export function readTable(f: Record<string, ObjectField>): TableReadback {
  return {
    appliedTableStyle: str(f.appliedTableStyle) ?? "",
    rowCount: count(f.tableRowCount),
    columnCount: count(f.tableColumnCount),
    headerRows: count(f.tableHeaderRowCount),
    footerRows: count(f.tableFooterRowCount),
  };
}
