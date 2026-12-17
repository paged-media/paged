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

// W3.A2 / W2.11 — the LIVE Table panel (v35 surface).
//
// Brings the panel-gallery Table concept live against the table surface
// (table ops + the cell PropertyPaths). Drives the SELECTED table cell
// (the `TableSelectionContext`, set by the canvas hit handler off
// `HitResult.tableContext`):
//
//   - cell fill colour      → setElementProperty(cellFillColor)
//   - cell insets ×4        → setElementProperty(cellInset{Top,Left,
//                             Bottom,Right})
//   - cell vert. justify    → setElementProperty(cellVerticalJustification)
//   - applied cell style    → setElementProperty(appliedCellStyle)
//   - applied table style   → setElementProperty(appliedTableStyle) on
//                             the containing Table NodeId
//   - row height / col width→ PropertyFields on the table's indexed
//                             rows[i].height / columns[i].width
//   - insert / delete row   → insertTableRow / deleteTableRow at row
//   - insert / delete column→ insertTableColumn / deleteTableColumn at col
//
// W2.11 (tables v2) adds, all against the freshly published protocol-v35
// surface:
//   - cell SPANS            → setCellSpan {rowSpan, columnSpan} (merge);
//                             span 1×1 splits back to single cells.
//                             Span has NO read-back path on the cell
//                             properties surface (probed empirically), so
//                             the inputs are write-forward — they seed
//                             from 1×1 on each fresh cell selection and
//                             reflect the last applied span. Undo restores
//                             the prior geometry over the wire.
//   - header / footer rows  → insertHeaderRow / removeHeaderRow /
//                             insertFooterRow / removeFooterRow. Header /
//                             footer rows count toward `tableRowCount`
//                             (probed: insertHeaderRow bumps it), and the
//                             engine exposes NO separate header/footer
//                             count read, so the panel shows the live
//                             `tableRowCount` total and tracks the panel-
//                             applied header/footer deltas as an honest
//                             write-forward count (a true count read is
//                             the documented seam).
//   - per-cell edge strokes → cell{Top,Bottom,Left,Right}EdgeStroke{Color,
//                             Weight,Tint} PropertyPaths, with full read-
//                             back (these paths DO read on the cell
//                             properties surface — probed).
//
// All cell + applied-style + edge-stroke values READ BACK via
// elementProperties(cell|table) and re-fetch on every Operation push, so
// the inputs reflect engine truth. The Table ElementId carries
// tableRowCount / tableColumnCount (integer-as-Length convention), so the
// panel shows the table's real row/column TOTALS alongside the selected
// cell's (row, col) address. A cell's row HEIGHT / column WIDTH are still
// write-forward (no read entry).
//
// CELL TEXT editing is live (v35 cell qualifier): with the Type tool, a
// click into a cell enters in-cell editing — the caret renders in the
// cell and typing inserts into the cell's stream — routed through the
// SAME caret/typing path body text uses (canvas-panel onHit →
// ContentSelection.cell → useTextEditing). This panel edits cell
// STRUCTURE; the in-canvas caret edits cell TEXT.

import { useCallback, useState } from "react";
import { NumberInput } from "@paged-media/ui";

import {
  CockpitBtn,
  CockpitPanelHeader,
  CockpitRow,
  CockpitSection,
  Icon,
  ObjectFieldFrame,
  PropertyField,
  displayName,
  useCanvasClient,
  useObjectField,
  type ObjectField,
  useCollection,
  useOptionalTableSelection,
  tableCellElementId,
} from "@paged-media/shell";
import type {
  CellStyleSummary,
  ElementId,
  SwatchSummary,
  TableStyleSummary,
  Value,
} from "@paged-media/client";

import { useAddressOfElement } from "../../document/object-model";
import { CoreCommandButton } from "../../commands/core-command-dialog";
import {
  tableLineMutation,
  type TableLineOp,
} from "../../commands/target-commands";
import { defineMessages, useStrings } from "@paged-media/strings";
import { mutateReported } from "@paged-media/shell";

const M = defineMessages("app.tablePanel", {
  top: "Top",
  center: "Center",
  bottom: "Bottom",
  justify: "Justify",
  left: "Left",
  right: "Right",
  rowSpan: "Row span",
  columnSpan: "Column span",
  empty:
    "Click into a table cell to edit its row, column, insets, fill, and " +
    "applied styles.",
  title: "Table",
  cellAddress: "Row {row}, Column {col}",
  selectedCell: "Selected cell",
  row: "Row",
  column: "Column",
  rowsByColumns: "Rows × columns",
  rowAndColumn: "Row & column",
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
  mergeSplit: "Merge & split",
  merge: "Merge 2×2",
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
  cellOptions: "Cell options",
  cellStrokes: "Cell strokes",
  weightShort: "Wt",
  appliedStyles: "Applied styles",
  cellStyle: "Cell style",
  tableStyle: "Table style",
  textNote:
    "Cell text: pick the Type tool and click into a cell to edit its text " +
    "in place. This panel edits cell structure, fills, strokes, insets, " +
    "spans, and styles.",
});

/** The cell edges, by the name their paths carry, with their words. */
const SIDE_LABELS: Readonly<Record<string, string>> = {
  Top: M.top,
  Bottom: M.bottom,
  Left: M.left,
  Right: M.right,
};

/** IDML `<Cell VerticalJustification>` values (same enum as the text
 *  frame preference). */
const VJUSTIFY: Array<{ value: string; label: string }> = [
  { value: "TopAlign", label: M.top },
  { value: "CenterAlign", label: M.center },
  { value: "BottomAlign", label: M.bottom },
  { value: "JustifyAlign", label: M.justify },
];

/** One cell edge's stroke read-back. `color` is a swatch ref (or null
 *  ⇒ inherit/none); `weight`/`tint` are lengths (null ⇒ unset). */
interface EdgeStroke {
  color: string | null;
  weight: number | null;
  tint: number | null;
}

const EMPTY_EDGE: EdgeStroke = { color: null, weight: null, tint: null };

interface CellReadback {
  fillColor: string | null;
  insetTop: number;
  insetLeft: number;
  insetBottom: number;
  insetRight: number;
  verticalJustification: string;
  appliedCellStyle: string;
  /** Per-edge stroke read-back (v35 cell edge-stroke paths). */
  edgeTop: EdgeStroke;
  edgeBottom: EdgeStroke;
  edgeLeft: EdgeStroke;
  edgeRight: EdgeStroke;
}

interface TableReadback {
  appliedTableStyle: string;
  /** Table row / column totals — `tableRowCount` / `tableColumnCount`
   *  read entries (integer-as-Length). `null` when the engine didn't
   *  carry them. */
  rowCount: number | null;
  columnCount: number | null;
}

const NO_TARGETS: readonly string[] = [];

// ADR 323 — every cell / table property is an object-model field on a
// `cell:<table>/<r>,<c>` or `table:<id>` address: reads and writes go
// through `host.objects` (the app's table seam maps them onto the same
// `setElementProperty` the panel used to send — one write = one undo
// step), and each control sits in an `ObjectFieldFrame` ("Bind to data…"
// + badges). Structure edits (rows, columns, spans, header/footer) are
// ops, not properties, and stay ops.
/** The cell's object fields, one per path, over its address. */
function useCellFields(address: string | null): Record<string, ObjectField> {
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

/** Cell paths with no bespoke control: schema-driven `PropertyField`s on
 *  the cell address (the span — core's `Set` lowers `rowSpan` /
 *  `columnSpan` to `setCellSpan`). The fill tint sits under the fill
 *  colour, as in InDesign's Cell Options ▸ Strokes and Fills. */
const CELL_SCHEMA_FIELDS: ReadonlyArray<{ path: string; label: string }> = [
  { path: "rowSpan", label: M.rowSpan },
  { path: "columnSpan", label: M.columnSpan },
];

/** The table's object fields, one per path, over its address. */
function useTableFields(address: string | null): Record<string, ObjectField> {
  const targets = address ? [address] : NO_TARGETS;
  const at = (path: string) => ({ path, targets, schemaKind: "table" });
  return {
    appliedTableStyle: useObjectField(at("appliedTableStyle")),
    tableRowCount: useObjectField(at("tableRowCount")),
    tableColumnCount: useObjectField(at("tableColumnCount")),
  };
}

const raw = (f: ObjectField | undefined): unknown =>
  f && f.state.state === "value" ? f.state.value : null;
const num = (f: ObjectField | undefined): number | null => {
  const v = raw(f);
  return typeof v === "number" ? v : null;
};
const str = (f: ObjectField | undefined): string | null => {
  const v = raw(f);
  return typeof v === "string" ? v : null;
};

function readCell(f: Record<string, ObjectField>): CellReadback {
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
    edgeTop: edge("Top"),
    edgeBottom: edge("Bottom"),
    edgeLeft: edge("Left"),
    edgeRight: edge("Right"),
  };
}

export function TablePanel() {
  const addressOfElement = useAddressOfElement();
  const strings = useStrings();
  const client = useCanvasClient();
  const ts = useOptionalTableSelection();
  const cell = ts?.cell ?? null;
  const swatches = useCollection<SwatchSummary>("swatches");
  const tableStyles = useCollection<TableStyleSummary>("tableStyles");
  const cellStyles = useCollection<CellStyleSummary>("cellStyles");
  const cellAddress = cell ? addressOfElement(tableCellElementId(cell)) : null;
  const tableAddress = cell
    ? addressOfElement({
        kind: "table",
        id: { story_id: cell.storyId, table_id: cell.tableId },
      } as ElementId)
    : null;
  const cellFields = useCellFields(cellAddress);
  const tableFields = useTableFields(tableAddress);
  const cellRead: CellReadback | null = cell ? readCell(cellFields) : null;
  const rowCount = num(tableFields.tableRowCount);
  const columnCount = num(tableFields.tableColumnCount);
  const tableRead: TableReadback | null = cell
    ? {
        appliedTableStyle: str(tableFields.appliedTableStyle) ?? "",
        rowCount: rowCount == null ? null : Math.round(rowCount),
        columnCount: columnCount == null ? null : Math.round(columnCount),
      }
    : null;

  // eslint-disable-next-line no-restricted-syntax -- handed to a component that may compare it (ADR 229)
  const setCellProp = useCallback(
    (path: string, value: Value) => {
      cellFields[path]?.onCommit?.(value);
    },
    [cellFields],
  );

  const setTableStyle = (styleId: string) => {
    tableFields.appliedTableStyle?.onCommit?.({
      type: "text",
      value: styleId,
    } as Value);
  };

  // The row and column buttons run the table commands' op (Direct Layout
  // MN-3: `paged.table.insertRowAbove`, `deleteRow`, …); a refusal reaches
  // the Problems panel as every reported mutation's does.
  const tableLineOp = (op: TableLineOp, at: number) => {
    if (!cell) return;
    void mutateReported(client, tableLineMutation(cell, op, at));
  };

  // ── Spans (v35 setCellSpan). No read-back path on the cell surface
  //    (probed), so the inputs are write-forward: seed 1×1 on each fresh
  //    cell selection, reflect the last applied span. Undo restores the
  //    prior geometry over the wire. ─────────────────────────────────
  const [rowSpan, setRowSpan] = useState(1);
  const [columnSpan, setColumnSpan] = useState(1);
  // Reset the span draft when the selected cell changes (a fresh cell is
  // 1×1 from the panel's perspective until the user merges it). Set while
  // rendering, when the cell changes.
  const cellKey = JSON.stringify([
    cell?.storyId,
    cell?.tableId,
    cell?.row,
    cell?.col,
  ]);
  const [spanOf, setSpanOf] = useState(cellKey);
  if (spanOf !== cellKey) {
    setSpanOf(cellKey);
    setRowSpan(1);
    setColumnSpan(1);
  }

  const applySpan = (nextRowSpan: number, nextColumnSpan: number) => {
    if (!cell) return;
    const rs = Math.max(1, Math.round(nextRowSpan));
    const cs = Math.max(1, Math.round(nextColumnSpan));
    setRowSpan(rs);
    setColumnSpan(cs);
    void mutateReported(client, {
      op: "setCellSpan",
      args: {
        storyId: cell.storyId,
        tableId: cell.tableId,
        row: cell.row,
        col: cell.col,
        rowSpan: rs,
        columnSpan: cs,
      },
    });
  };

  // ── Header / footer rows (v35). Header/footer rows count toward
  //    tableRowCount (probed); no separate count read exists, so we track
  //    the panel-applied delta as an honest write-forward count. Reset on
  //    cell/table change. ────────────────────────────────────────────
  const [headerApplied, setHeaderApplied] = useState(0);
  const [footerApplied, setFooterApplied] = useState(0);
  const [appliedOf, setAppliedOf] = useState(cell?.tableId);
  if (appliedOf !== cell?.tableId) {
    setAppliedOf(cell?.tableId);
    setHeaderApplied(0);
    setFooterApplied(0);
  }

  const headerFooterOp = (
    op:
      | "insertHeaderRow"
      | "removeHeaderRow"
      | "insertFooterRow"
      | "removeFooterRow",
  ) => {
    if (!cell) return;
    void mutateReported(client, {
      op,
      args: { storyId: cell.storyId, tableId: cell.tableId },
    });
    if (op === "insertHeaderRow") setHeaderApplied((n) => n + 1);
    else if (op === "removeHeaderRow")
      setHeaderApplied((n) => Math.max(0, n - 1));
    else if (op === "insertFooterRow") setFooterApplied((n) => n + 1);
    else setFooterApplied((n) => Math.max(0, n - 1));
  };

  // ── Per-cell edge strokes (v35 cell edge-stroke paths). One commit
  //    per channel; read-back drives the inputs. ────────────────────
  const setEdgeColor = (side: string, swatchId: string) => {
    setCellProp(`cell${side}EdgeStrokeColor`, {
      type: "colorRef",
      value: swatchId === "" ? null : swatchId,
    });
  };
  const setEdgeWeight = (side: string, weight: number) => {
    setCellProp(`cell${side}EdgeStrokeWeight`, {
      type: "length",
      value: weight,
    });
  };
  const setEdgeTint = (side: string, tint: number) => {
    setCellProp(`cell${side}EdgeStrokeTint`, { type: "length", value: tint });
  };

  if (!cell) {
    return (
      <div className="p-3" data-table-panel="empty">
        <div className="pg-ui-xs" style={{ color: "var(--pg-muted-fg)" }}>
          {strings.t(M.empty)}
        </div>
      </div>
    );
  }

  return (
    <div data-table-panel="ready" style={{ overflowY: "auto", height: "100%" }}>
      <CockpitPanelHeader
        title={strings.t(M.title)}
        action={
          // Counted from 1, in words, as InDesign's Table panel and a
          // spreadsheet's row headers count (the wire's indices are 0-based).
          <span className="pg-mono-meta" data-table-cell-address>
            {strings.t(M.cellAddress, { row: cell.row + 1, col: cell.col + 1 })}
          </span>
        }
      />

      <CockpitSection title={strings.t(M.selectedCell)}>
        <CockpitRow label={strings.t(M.row)}>
          <span className="pg-mono-meta" data-cell-row>
            {cell.row + 1}
          </span>
        </CockpitRow>
        <CockpitRow label={strings.t(M.column)}>
          <span className="pg-mono-meta" data-cell-col>
            {cell.col + 1}
          </span>
        </CockpitRow>
        {/* Aftercare-C: row / column totals now read back from the Table
            NodeId (tableRowCount / tableColumnCount). */}
        <CockpitRow label={strings.t(M.rowsByColumns)}>
          <span className="pg-mono-meta" data-table-dims>
            {tableRead?.rowCount != null && tableRead?.columnCount != null
              ? `${tableRead.rowCount} × ${tableRead.columnCount}`
              : "—"}
          </span>
        </CockpitRow>
      </CockpitSection>

      <CockpitSection title={strings.t(M.rowAndColumn)}>
        {/* ADR 323 §4 — the selected row's height and column's width as
            INDEXED table rows (`rows[i].height`, `columns[i].width` on
            the table address): read back, one undo step, Bind to data…. */}
        <div
          className="flex flex-col gap-1.5 pb-1"
          data-table-indexed-fields={tableAddress ?? ""}
        >
          <PropertyField
            key={`row-${cell.row}`}
            path={`rows[${cell.row}].height`}
            label={strings.t(M.rowHeight)}
            targets={tableAddress ? [tableAddress] : NO_TARGETS}
            schemaKind={tableAddress ?? "table"}
          />
          <PropertyField
            key={`col-${cell.col}`}
            path={`columns[${cell.col}].width`}
            label={strings.t(M.columnWidth)}
            targets={tableAddress ? [tableAddress] : NO_TARGETS}
            schemaKind={tableAddress ?? "table"}
          />
        </div>
        <div className="flex gap-[5px] px-3 pb-1 pt-1">
          <CockpitBtn
            sm
            testId="insert-row"
            onClick={() => tableLineOp("insertTableRow", cell.row)}
          >
            {strings.t(M.addRow)}
          </CockpitBtn>
          <CockpitBtn
            sm
            testId="delete-row"
            onClick={() => tableLineOp("deleteTableRow", cell.row)}
          >
            {strings.t(M.removeRow)}
          </CockpitBtn>
          <CockpitBtn
            sm
            testId="insert-column"
            onClick={() => tableLineOp("insertTableColumn", cell.col)}
          >
            {strings.t(M.addColumn)}
          </CockpitBtn>
          <CockpitBtn
            sm
            testId="delete-column"
            onClick={() => tableLineOp("deleteTableColumn", cell.col)}
          >
            {strings.t(M.removeColumn)}
          </CockpitBtn>
        </div>
        <div className="flex gap-[5px] px-3 pb-1 pt-1">
          <CoreCommandButton
            op="deleteTable"
            label={strings.t(M.deleteTable)}
            testId="delete-table"
            args={{
              storyId: `story:${cell.storyId}`,
              tableId: tableAddress ?? cell.tableId,
            }}
          />
        </div>
      </CockpitSection>

      <CockpitSection title={strings.t(M.headerFooter)}>
        <CockpitRow label={strings.t(M.headerRows)}>
          <div className="flex items-center gap-[5px]">
            <CockpitBtn
              sm
              testId="insert-header-row"
              onClick={() => headerFooterOp("insertHeaderRow")}
            >
              {strings.t(M.addHeader)}
            </CockpitBtn>
            <CockpitBtn
              sm
              testId="remove-header-row"
              onClick={() => headerFooterOp("removeHeaderRow")}
            >
              {strings.t(M.removeHeader)}
            </CockpitBtn>
            <span className="pg-mono-meta" data-header-count>
              {headerApplied}
            </span>
          </div>
        </CockpitRow>
        <CockpitRow label={strings.t(M.footerRows)}>
          <div className="flex items-center gap-[5px]">
            <CockpitBtn
              sm
              testId="insert-footer-row"
              onClick={() => headerFooterOp("insertFooterRow")}
            >
              {strings.t(M.addFooter)}
            </CockpitBtn>
            <CockpitBtn
              sm
              testId="remove-footer-row"
              onClick={() => headerFooterOp("removeFooterRow")}
            >
              {strings.t(M.removeFooter)}
            </CockpitBtn>
            <span className="pg-mono-meta" data-footer-count>
              {footerApplied}
            </span>
          </div>
        </CockpitRow>
        {/* Header / footer rows count toward the table's total row count;
            the engine exposes no separate header/footer read, so the
            count beside each control is the panel-applied delta. */}
        <CockpitRow label={strings.t(M.totalRows)}>
          <span className="pg-mono-meta" data-table-total-rows>
            {tableRead?.rowCount != null ? tableRead.rowCount : "—"}
          </span>
        </CockpitRow>
      </CockpitSection>

      <CockpitSection title={strings.t(M.mergeSplit)}>
        <CockpitRow label={strings.t(M.rowSpan)}>
          <NumberCommit
            testId="row-span"
            value={rowSpan}
            onCommit={(v) => applySpan(v, columnSpan)}
          />
        </CockpitRow>
        <CockpitRow label={strings.t(M.columnSpan)}>
          <NumberCommit
            testId="column-span"
            value={columnSpan}
            onCommit={(v) => applySpan(rowSpan, v)}
          />
        </CockpitRow>
        <div className="flex gap-[5px] px-3 pb-1 pt-1">
          <CockpitBtn
            sm
            testId="merge-cells"
            onClick={() =>
              applySpan(Math.max(2, rowSpan), Math.max(2, columnSpan))
            }
          >
            {strings.t(M.merge)}
          </CockpitBtn>
          <CockpitBtn sm testId="split-cells" onClick={() => applySpan(1, 1)}>
            {strings.t(M.split)}
          </CockpitBtn>
        </div>
        <div className="px-3">
          <span className="pg-mono-meta" data-cell-span>
            {rowSpan} × {columnSpan}
          </span>
        </div>
      </CockpitSection>

      {/* The selected cell's ROW (core 0.73.1, ADR 175), as InDesign's
          Table Options ▸ Rows and Columns ▸ Keep Options: where the row
          starts, and whether it keeps with the next. Schema fields on the
          cell address — the row is reached through any of its cells. */}
      <CockpitSection title={strings.t(M.keepOptions)}>
        <CockpitRow label={strings.t(M.startRow)}>
          <PropertyField
            path="rowStartRow"
            targets={cellAddress ? [cellAddress] : NO_TARGETS}
            schemaKind="cell"
          />
        </CockpitRow>
        <CockpitRow label={strings.t(M.keepWithNext)}>
          <PropertyField
            path="rowKeepWithNext"
            targets={cellAddress ? [cellAddress] : NO_TARGETS}
            schemaKind="cell"
          />
        </CockpitRow>
      </CockpitSection>

      <CockpitSection title={strings.t(M.cell)}>
        <CockpitRow label={strings.t(M.fill)}>
          <ObjectFieldFrame
            field={cellFields.cellFillColor}
            className="relative inline-flex w-full"
          >
            <span className="relative inline-flex w-full">
              <select
                data-cell-fill-select
                value={cellRead?.fillColor ?? ""}
                onChange={(e) =>
                  setCellProp("cellFillColor", {
                    type: "colorRef",
                    value: e.target.value === "" ? null : e.target.value,
                  })
                }
                className="h-[28px] w-full appearance-none rounded-[6px] border border-input bg-background pl-2.5 pr-7 text-[12px]"
                style={{ color: "var(--pg-fg)" }}
              >
                <option value="">{strings.t(M.none)}</option>
                {(swatches ?? []).map((s) => (
                  <option key={s.selfId} value={s.selfId}>
                    {displayName(s.name)}
                  </option>
                ))}
              </select>
              <Icon
                name="ui-chevron-down"
                size={13}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                style={{ color: "var(--pg-muted-fg)" }}
              />
            </span>
          </ObjectFieldFrame>
        </CockpitRow>
        <CockpitRow label={strings.t(M.tint)}>
          <PropertyField
            path="cellFillTint"
            targets={cellAddress ? [cellAddress] : NO_TARGETS}
            schemaKind="cell"
            chrome={{ suffix: "%" }}
          />
        </CockpitRow>
        <CockpitRow label={strings.t(M.insets)}>
          <div className="grid grid-cols-4 gap-1">
            <ObjectFieldFrame
              field={cellFields.cellInsetTop}
              className="relative min-w-0"
            >
              <NumberCommit
                testId="inset-top"
                value={cellRead?.insetTop}
                onCommit={(v) =>
                  setCellProp("cellInsetTop", { type: "length", value: v })
                }
              />
            </ObjectFieldFrame>
            <ObjectFieldFrame
              field={cellFields.cellInsetLeft}
              className="relative min-w-0"
            >
              <NumberCommit
                testId="inset-left"
                value={cellRead?.insetLeft}
                onCommit={(v) =>
                  setCellProp("cellInsetLeft", { type: "length", value: v })
                }
              />
            </ObjectFieldFrame>
            <ObjectFieldFrame
              field={cellFields.cellInsetBottom}
              className="relative min-w-0"
            >
              <NumberCommit
                testId="inset-bottom"
                value={cellRead?.insetBottom}
                onCommit={(v) =>
                  setCellProp("cellInsetBottom", { type: "length", value: v })
                }
              />
            </ObjectFieldFrame>
            <ObjectFieldFrame
              field={cellFields.cellInsetRight}
              className="relative min-w-0"
            >
              <NumberCommit
                testId="inset-right"
                value={cellRead?.insetRight}
                onCommit={(v) =>
                  setCellProp("cellInsetRight", { type: "length", value: v })
                }
              />
            </ObjectFieldFrame>
          </div>
        </CockpitRow>
        <CockpitRow label={strings.t(M.vertJustify)}>
          <ObjectFieldFrame
            field={cellFields.cellVerticalJustification}
            className="relative inline-flex w-full"
          >
            <span className="relative inline-flex w-full">
              <select
                data-cell-vjustify-select
                value={cellRead?.verticalJustification ?? ""}
                onChange={(e) =>
                  setCellProp("cellVerticalJustification", {
                    type: "text",
                    value: e.target.value,
                  })
                }
                className="h-[28px] w-full appearance-none rounded-[6px] border border-input bg-background pl-2.5 pr-7 text-[12px]"
                style={{ color: "var(--pg-fg)" }}
              >
                {VJUSTIFY.map((o) => (
                  <option key={o.value} value={o.value}>
                    {strings.t(o.label)}
                  </option>
                ))}
              </select>
              <Icon
                name="ui-chevron-down"
                size={13}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                style={{ color: "var(--pg-muted-fg)" }}
              />
            </span>
          </ObjectFieldFrame>
        </CockpitRow>
      </CockpitSection>

      <CockpitSection title={strings.t(M.cellOptions)}>
        <div
          className="flex flex-col gap-1.5 pb-2"
          data-cell-schema-fields={cellAddress ?? ""}
        >
          {CELL_SCHEMA_FIELDS.map((f) => (
            <PropertyField
              key={f.path}
              path={f.path}
              label={strings.t(f.label)}
              targets={cellAddress ? [cellAddress] : NO_TARGETS}
              schemaKind={cellAddress ?? "cell"}
            />
          ))}
        </div>
      </CockpitSection>

      <CockpitSection title={strings.t(M.cellStrokes)}>
        {/* v35 per-cell edge strokes — colour / weight / tint per edge,
            all read back from the cell properties surface. */}
        {(
          [
            ["Top", cellRead?.edgeTop ?? EMPTY_EDGE],
            ["Bottom", cellRead?.edgeBottom ?? EMPTY_EDGE],
            ["Left", cellRead?.edgeLeft ?? EMPTY_EDGE],
            ["Right", cellRead?.edgeRight ?? EMPTY_EDGE],
          ] as Array<[string, EdgeStroke]>
        ).map(([side, edge]) => (
          <CockpitRow key={side} label={strings.t(SIDE_LABELS[side]!)}>
            <div className="grid grid-cols-[1fr_56px_56px] gap-1">
              <ObjectFieldFrame
                field={cellFields[`cell${side}EdgeStrokeColor`]}
                className="relative inline-flex w-full"
              >
                <span className="relative inline-flex w-full">
                  <select
                    data-edge-color-select={side.toLowerCase()}
                    value={edge.color ?? ""}
                    onChange={(e) => setEdgeColor(side, e.target.value)}
                    className="h-[28px] w-full appearance-none rounded-[6px] border border-input bg-background pl-2.5 pr-7 text-[12px]"
                    style={{ color: "var(--pg-fg)" }}
                  >
                    <option value="">{strings.t(M.none)}</option>
                    {(swatches ?? []).map((s) => (
                      <option key={s.selfId} value={s.selfId}>
                        {displayName(s.name)}
                      </option>
                    ))}
                  </select>
                  <Icon
                    name="ui-chevron-down"
                    size={13}
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                    style={{ color: "var(--pg-muted-fg)" }}
                  />
                </span>
              </ObjectFieldFrame>
              <ObjectFieldFrame
                field={cellFields[`cell${side}EdgeStrokeWeight`]}
                className="relative min-w-0"
              >
                <NumberCommit
                  testId={`edge-weight-${side.toLowerCase()}`}
                  placeholder={strings.t(M.weightShort)}
                  value={edge.weight ?? undefined}
                  onCommit={(v) => setEdgeWeight(side, v)}
                />
              </ObjectFieldFrame>
              <ObjectFieldFrame
                field={cellFields[`cell${side}EdgeStrokeTint`]}
                className="relative min-w-0"
              >
                <NumberCommit
                  testId={`edge-tint-${side.toLowerCase()}`}
                  placeholder={strings.t(M.tint)}
                  value={edge.tint ?? undefined}
                  onCommit={(v) => setEdgeTint(side, v)}
                />
              </ObjectFieldFrame>
            </div>
          </CockpitRow>
        ))}
      </CockpitSection>

      <CockpitSection title={strings.t(M.appliedStyles)}>
        <CockpitRow label={strings.t(M.cellStyle)}>
          <ObjectFieldFrame
            field={cellFields.appliedCellStyle}
            className="relative inline-flex w-full"
          >
            <StyleSelect
              testId="apply-cell-style"
              collection="cellStyles"
              items={cellStyles ?? []}
              value={cellRead?.appliedCellStyle ?? ""}
              onApply={(id) =>
                setCellProp("appliedCellStyle", { type: "text", value: id })
              }
            />
          </ObjectFieldFrame>
        </CockpitRow>
        <CockpitRow label={strings.t(M.tableStyle)}>
          <ObjectFieldFrame
            field={tableFields.appliedTableStyle}
            className="relative inline-flex w-full"
          >
            <StyleSelect
              testId="apply-table-style"
              collection="tableStyles"
              items={tableStyles ?? []}
              value={tableRead?.appliedTableStyle ?? ""}
              onApply={setTableStyle}
            />
          </ObjectFieldFrame>
        </CockpitRow>
      </CockpitSection>

      <div
        className="pg-ui-xs"
        data-table-text-note
        style={{
          padding: "4px 14px 14px",
          lineHeight: 1.45,
          color: "var(--pg-muted-fg)",
        }}
      >
        {strings.t(M.textNote)}
      </div>
    </div>
  );
}

/** A bare number input that commits its value on Enter / blur. Seeds
 *  from `value` when provided (read-back); placeholder-only inputs
 *  (row height / column width — no read surface) stay blank until the
 *  user types. */
function NumberCommit({
  value,
  placeholder,
  onCommit,
  testId,
}: {
  value?: number;
  placeholder?: string;
  onCommit: (v: number) => void;
  testId: string;
}) {
  // The one numeric field: Enter / blur commits once, Escape restores; an
  // unread value (no read surface) stays blank behind its placeholder.
  return (
    <NumberInput
      value={value ?? null}
      unsetText={value == null ? "" : undefined}
      placeholder={placeholder}
      className="w-full"
      inputAttributes={{ "data-num-input": testId }}
      onChange={() => {}}
      onCommit={onCommit}
    />
  );
}

/** Applied-style select over a real *Styles collection. */
function StyleSelect({
  items,
  value,
  collection,
  onApply,
  testId,
}: {
  items: ReadonlyArray<{ selfId: string; name: string }>;
  value: string;
  collection: string;
  onApply: (id: string) => void;
  testId: string;
}) {
  const strings = useStrings();
  return (
    <span className="relative inline-flex w-full">
      <select
        data-apply-select={testId}
        data-collection={collection}
        value={value}
        onChange={(e) => onApply(e.target.value)}
        className="h-[28px] w-full appearance-none rounded-[6px] border border-input bg-background pl-2.5 pr-7 text-[12px]"
        style={{ color: "var(--pg-fg)" }}
      >
        <option value="">{strings.t(M.none)}</option>
        {items.map((s) => (
          <option key={s.selfId} value={s.selfId}>
            {displayName(s.name)}
          </option>
        ))}
      </select>
      <Icon
        name="ui-chevron-down"
        size={13}
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
        style={{ color: "var(--pg-muted-fg)" }}
      />
    </span>
  );
}
