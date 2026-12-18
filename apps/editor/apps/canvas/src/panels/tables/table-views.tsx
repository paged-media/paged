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

// The Table panel's four views (the brief's 17.13): Cell, Row / column,
// Table and Text, each over the selected cell and its table. Every value is
// read back from the model (fills, insets, strokes, spans, the header and
// footer depth, the cell's text); a count the engine does not answer shows
// Unknown and holds the structural change it would steer.

import {
  CockpitBtn,
  CockpitRow,
  CockpitSection,
  ObjectFieldFrame,
  PropertyField,
  displayName,
  mutateReported,
  useCanvasClient,
  type ObjectField,
  type TableCellSelection,
} from "@paged-media/shell";
import type {
  CellStyleSummary,
  SwatchSummary,
  TableStyleSummary,
  Value,
} from "@paged-media/client";
import { KitSelect, NumberInput } from "@paged-media/ui";
import { useStrings } from "@paged-media/strings";

import { CoreCommandButton } from "../../commands/core-command-dialog";
import {
  tableLineMutation,
  type TableLineOp,
} from "../../commands/target-commands";
import {
  EMPTY_EDGE,
  M,
  NO_TARGETS,
  SIDE_LABELS,
  VJUSTIFY,
  type CellReadback,
  type EdgeStroke,
  type TableReadback,
} from "./table-fields";
import { MergeSection } from "./table-merge";

/** A number field that commits its value on Enter / blur. Seeds from
 *  `value` when provided (read-back); an unread value stays blank behind
 *  its placeholder. */
export function NumberCommit({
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

/** A swatch picker over the document's swatches (`[None]` clears). */
function SwatchSelect({
  attrs,
  value,
  swatches,
  onChange,
}: {
  attrs: Record<string, string>;
  value: string;
  swatches: readonly SwatchSummary[];
  onChange: (swatchId: string) => void;
}) {
  const strings = useStrings();
  return (
    <KitSelect
      {...attrs}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{strings.t(M.none)}</option>
      {swatches.map((s) => (
        <option key={s.selfId} value={s.selfId}>
          {displayName(s.name)}
        </option>
      ))}
    </KitSelect>
  );
}

/** Applied-style picker over a real *Styles collection. */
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
    <KitSelect
      data-apply-select={testId}
      data-collection={collection}
      value={value}
      onChange={(e) => onApply(e.target.value)}
    >
      <option value="">{strings.t(M.none)}</option>
      {items.map((s) => (
        <option key={s.selfId} value={s.selfId}>
          {displayName(s.name)}
        </option>
      ))}
    </KitSelect>
  );
}

// ------------------------------------------------------------- Cell

export function CellView({
  cell,
  cellAddress,
  fields,
  read,
  table,
  swatches,
  cellStyles,
}: {
  cell: TableCellSelection;
  cellAddress: string | null;
  fields: Record<string, ObjectField>;
  read: CellReadback;
  table: TableReadback;
  swatches: readonly SwatchSummary[];
  cellStyles: readonly CellStyleSummary[];
}) {
  const strings = useStrings();
  const setCellProp = (path: string, value: Value) =>
    fields[path]?.onCommit?.(value);
  const inset = (side: "Top" | "Left" | "Bottom" | "Right") => {
    const path = `cellInset${side}`;
    const value = read[`inset${side}` as const];
    return (
      <ObjectFieldFrame field={fields[path]} className="relative min-w-0">
        <NumberCommit
          testId={`inset-${side.toLowerCase()}`}
          value={value}
          onCommit={(v) => setCellProp(path, { type: "length", value: v })}
        />
      </ObjectFieldFrame>
    );
  };
  const edges: Array<[string, EdgeStroke]> = [
    ["Top", read.edgeTop ?? EMPTY_EDGE],
    ["Bottom", read.edgeBottom ?? EMPTY_EDGE],
    ["Left", read.edgeLeft ?? EMPTY_EDGE],
    ["Right", read.edgeRight ?? EMPTY_EDGE],
  ];
  return (
    <>
      <MergeSection
        cell={cell}
        current={{ rows: read.rowSpan, columns: read.columnSpan }}
        table={{ rows: table.rowCount, columns: table.columnCount }}
      />
      <CockpitSection title={strings.t(M.cell)}>
        <CockpitRow label={strings.t(M.cellStyle)}>
          <ObjectFieldFrame
            field={fields.appliedCellStyle}
            className="relative inline-flex w-full"
          >
            <StyleSelect
              testId="apply-cell-style"
              collection="cellStyles"
              items={cellStyles}
              value={read.appliedCellStyle}
              onApply={(id) =>
                setCellProp("appliedCellStyle", { type: "text", value: id })
              }
            />
          </ObjectFieldFrame>
        </CockpitRow>
        <CockpitRow label={strings.t(M.fill)}>
          <ObjectFieldFrame
            field={fields.cellFillColor}
            className="relative inline-flex w-full"
          >
            <SwatchSelect
              attrs={{ "data-cell-fill-select": "" }}
              value={read.fillColor ?? ""}
              swatches={swatches}
              onChange={(id) =>
                setCellProp("cellFillColor", {
                  type: "colorRef",
                  value: id === "" ? null : id,
                })
              }
            />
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
            {inset("Top")}
            {inset("Left")}
            {inset("Bottom")}
            {inset("Right")}
          </div>
        </CockpitRow>
      </CockpitSection>
      <CockpitSection title={strings.t(M.cellStrokes)}>
        {edges.map(([side, edge]) => (
          <CockpitRow key={side} label={strings.t(SIDE_LABELS[side]!)}>
            <div className="grid grid-cols-[1fr_56px_56px] gap-1">
              <ObjectFieldFrame
                field={fields[`cell${side}EdgeStrokeColor`]}
                className="relative inline-flex w-full"
              >
                <SwatchSelect
                  attrs={{ "data-edge-color-select": side.toLowerCase() }}
                  value={edge.color ?? ""}
                  swatches={swatches}
                  onChange={(id) =>
                    setCellProp(`cell${side}EdgeStrokeColor`, {
                      type: "colorRef",
                      value: id === "" ? null : id,
                    })
                  }
                />
              </ObjectFieldFrame>
              <ObjectFieldFrame
                field={fields[`cell${side}EdgeStrokeWeight`]}
                className="relative min-w-0"
              >
                <NumberCommit
                  testId={`edge-weight-${side.toLowerCase()}`}
                  placeholder={strings.t(M.weightShort)}
                  value={edge.weight ?? undefined}
                  onCommit={(v) =>
                    setCellProp(`cell${side}EdgeStrokeWeight`, {
                      type: "length",
                      value: v,
                    })
                  }
                />
              </ObjectFieldFrame>
              <ObjectFieldFrame
                field={fields[`cell${side}EdgeStrokeTint`]}
                className="relative min-w-0"
              >
                <NumberCommit
                  testId={`edge-tint-${side.toLowerCase()}`}
                  placeholder={strings.t(M.tint)}
                  value={edge.tint ?? undefined}
                  onCommit={(v) =>
                    setCellProp(`cell${side}EdgeStrokeTint`, {
                      type: "length",
                      value: v,
                    })
                  }
                />
              </ObjectFieldFrame>
            </div>
          </CockpitRow>
        ))}
      </CockpitSection>
    </>
  );
}

// ------------------------------------------------------- Row / column

export function RowColumnView({
  cell,
  cellAddress,
  tableAddress,
}: {
  cell: TableCellSelection;
  cellAddress: string | null;
  tableAddress: string | null;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  // The row and column buttons run the table commands' op (Direct Layout
  // MN-3: `paged.table.insertRowAbove`, `deleteRow`, …); a refusal reaches
  // the Problems panel as every reported mutation's does.
  const lineOp = (op: TableLineOp, at: number) => {
    void mutateReported(client, tableLineMutation(cell, op, at));
  };
  return (
    <>
      <CockpitSection title={strings.t(M.viewRowColumn)}>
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
        <div className="flex flex-wrap gap-[5px] px-3 pb-1 pt-1">
          <CockpitBtn
            sm
            testId="insert-row"
            onClick={() => lineOp("insertTableRow", cell.row)}
          >
            {strings.t(M.addRow)}
          </CockpitBtn>
          <CockpitBtn
            sm
            testId="delete-row"
            onClick={() => lineOp("deleteTableRow", cell.row)}
          >
            {strings.t(M.removeRow)}
          </CockpitBtn>
          <CockpitBtn
            sm
            testId="insert-column"
            onClick={() => lineOp("insertTableColumn", cell.col)}
          >
            {strings.t(M.addColumn)}
          </CockpitBtn>
          <CockpitBtn
            sm
            testId="delete-column"
            onClick={() => lineOp("deleteTableColumn", cell.col)}
          >
            {strings.t(M.removeColumn)}
          </CockpitBtn>
        </div>
      </CockpitSection>
      {/* The selected cell's ROW (core 0.73.1, ADR 175), as InDesign's
          Table Options ▸ Rows and Columns ▸ Keep Options. */}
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
    </>
  );
}

// ------------------------------------------------------------- Table

export function TableView({
  cell,
  tableAddress,
  fields,
  read,
  tableStyles,
}: {
  cell: TableCellSelection;
  tableAddress: string | null;
  fields: Record<string, ObjectField>;
  read: TableReadback;
  tableStyles: readonly TableStyleSummary[];
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const counted = read.headerRows !== null && read.footerRows !== null;
  const bandOp = (
    op:
      | "insertHeaderRow"
      | "removeHeaderRow"
      | "insertFooterRow"
      | "removeFooterRow",
  ) => {
    // The depth is read back: without it, a + or − would change a band
    // whose size nobody can see.
    if (!counted) return;
    void mutateReported(client, {
      op,
      args: { storyId: cell.storyId, tableId: cell.tableId },
    });
  };
  const shown = (n: number | null) =>
    n === null ? strings.t(M.unknown) : String(n);
  return (
    <>
      <CockpitSection title={strings.t(M.viewTable)}>
        <CockpitRow label={strings.t(M.rowsByColumns)}>
          <span className="pg-value" data-table-dims>
            {read.rowCount != null && read.columnCount != null
              ? `${read.rowCount} × ${read.columnCount}`
              : strings.t(M.unknown)}
          </span>
        </CockpitRow>
        <CockpitRow label={strings.t(M.tableStyle)}>
          <ObjectFieldFrame
            field={fields.appliedTableStyle}
            className="relative inline-flex w-full"
          >
            <StyleSelect
              testId="apply-table-style"
              collection="tableStyles"
              items={tableStyles}
              value={read.appliedTableStyle}
              onApply={(id) =>
                fields.appliedTableStyle?.onCommit?.({
                  type: "text",
                  value: id,
                } as Value)
              }
            />
          </ObjectFieldFrame>
        </CockpitRow>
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
              disabled={!counted}
              onClick={() => bandOp("insertHeaderRow")}
            >
              {strings.t(M.addHeader)}
            </CockpitBtn>
            <CockpitBtn
              sm
              testId="remove-header-row"
              disabled={!counted || read.headerRows === 0}
              onClick={() => bandOp("removeHeaderRow")}
            >
              {strings.t(M.removeHeader)}
            </CockpitBtn>
            <span className="pg-value" data-header-count>
              {shown(read.headerRows)}
            </span>
          </div>
        </CockpitRow>
        <CockpitRow label={strings.t(M.footerRows)}>
          <div className="flex items-center gap-[5px]">
            <CockpitBtn
              sm
              testId="insert-footer-row"
              disabled={!counted}
              onClick={() => bandOp("insertFooterRow")}
            >
              {strings.t(M.addFooter)}
            </CockpitBtn>
            <CockpitBtn
              sm
              testId="remove-footer-row"
              disabled={!counted || read.footerRows === 0}
              onClick={() => bandOp("removeFooterRow")}
            >
              {strings.t(M.removeFooter)}
            </CockpitBtn>
            <span className="pg-value" data-footer-count>
              {shown(read.footerRows)}
            </span>
          </div>
        </CockpitRow>
        <CockpitRow label={strings.t(M.totalRows)}>
          <span className="pg-value" data-table-total-rows>
            {shown(read.rowCount)}
          </span>
        </CockpitRow>
        {counted ? null : (
          <div
            className="pg-ui-xs px-3.5 pb-2"
            data-table-bands-unknown=""
            style={{ color: "var(--pg-muted-fg)", lineHeight: 1.45 }}
          >
            {strings.t(M.unknownHeader)}
          </div>
        )}
      </CockpitSection>
    </>
  );
}

// -------------------------------------------------------------- Text

export function TextView({
  fields,
  read,
}: {
  fields: Record<string, ObjectField>;
  read: CellReadback;
}) {
  const strings = useStrings();
  return (
    <>
      <CockpitSection title={strings.t(M.viewText)}>
        <CockpitRow label={strings.t(M.cellText)}>
          <span
            className="pg-ui-xs"
            data-cell-text=""
            style={{ whiteSpace: "pre-wrap", color: "var(--pg-fg)" }}
          >
            {read.text === null
              ? strings.t(M.unknown)
              : read.text === ""
                ? strings.t(M.emptyCell)
                : read.text}
          </span>
        </CockpitRow>
        <CockpitRow label={strings.t(M.vertJustify)}>
          <ObjectFieldFrame
            field={fields.cellVerticalJustification}
            className="relative inline-flex w-full"
          >
            <KitSelect
              data-cell-vjustify-select=""
              value={read.verticalJustification}
              onChange={(e) =>
                fields.cellVerticalJustification?.onCommit?.({
                  type: "text",
                  value: e.target.value,
                } as Value)
              }
            >
              {VJUSTIFY.map((o) => (
                <option key={o.value} value={o.value}>
                  {strings.t(o.label)}
                </option>
              ))}
            </KitSelect>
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
    </>
  );
}
