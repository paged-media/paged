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

// The Table panel (paged.table; the brief's 17.13, Properties → Table),
// driven by the SELECTED table cell (the `TableSelectionContext`, set by
// the canvas hit handler off `HitResult.tableContext`).
//
// The active range sits above four related views — Cell, Row / column,
// Table and Text (table-views.tsx) — each a `TabPanel` that stays mounted
// while another is shown, so a draft in one survives a look at another.
//
// Every value READS BACK from the model through `host.objects` on the
// cell's `cell:<table>/<r>,<c>` and the table's `table:<id>` address: the
// fills, insets, strokes and applied styles, the cell's span and text, the
// table's size and its header and footer depth. Where the engine does not
// answer a count, the panel says Unknown and holds the structural change
// that count would steer (a merge needs a typed proposal; header and
// footer rows wait for their depth). A merge is a named proposal, one
// batch and one undo step (table-merge.tsx).
//
// CELL TEXT editing is the canvas's: with the Type tool, a click into a
// cell enters in-cell editing through the same caret path body text uses.

import { useId, useState } from "react";

import {
  CockpitPanelHeader,
  useCollection,
  useOptionalTableSelection,
  tableCellElementId,
} from "@paged-media/shell";
import type {
  CellStyleSummary,
  ElementId,
  SwatchSummary,
  TableStyleSummary,
} from "@paged-media/client";
import { Tab, TabList, TabPanel } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { useAddressOfElement } from "../../document/object-model";
import {
  M,
  readCell,
  readTable,
  useCellFields,
  useTableFields,
} from "./table-fields";
import { rangeWords } from "./table-merge";
import { CellView, RowColumnView, TableView, TextView } from "./table-views";

type View = "cell" | "rowColumn" | "table" | "text";

const VIEWS: ReadonlyArray<{ id: View; label: string }> = [
  { id: "cell", label: M.viewCell },
  { id: "rowColumn", label: M.viewRowColumn },
  { id: "table", label: M.viewTable },
  { id: "text", label: M.viewText },
];

export function TablePanel() {
  const addressOfElement = useAddressOfElement();
  const strings = useStrings();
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
  const [view, setView] = useState<View>("cell");
  const ids = useId();

  if (!cell) {
    return (
      <div className="p-3" data-table-panel="empty">
        <div className="pg-ui-xs" style={{ color: "var(--pg-muted-fg)" }}>
          {strings.t(M.empty)}
        </div>
      </div>
    );
  }

  const cellRead = readCell(cellFields);
  const tableRead = readTable(tableFields);
  const range = rangeWords(
    strings,
    cell.row,
    cell.col,
    cellRead.rowSpan ?? 1,
    cellRead.columnSpan ?? 1,
  );

  return (
    <div data-table-panel="ready" style={{ overflowY: "auto", height: "100%" }}>
      <CockpitPanelHeader
        title={strings.t(M.title)}
        action={
          // Counted from 1, in words, as InDesign's Table panel and a
          // spreadsheet's row headers count (the wire's indices are 0-based).
          <span className="pg-value" data-table-cell-address>
            {strings.t(M.cellAddress, { row: cell.row + 1, col: cell.col + 1 })}
          </span>
        }
      />
      {/* The active range, above the views: the cells it covers (the
          selected cell and its span) and their text. */}
      <div
        className="px-3.5 pb-2"
        role="group"
        data-table-active-range={range}
        aria-label={strings.t(M.activeRange)}
      >
        <div
          className="pg-ui-xs"
          data-active-range-name=""
          style={{ color: "var(--pg-fg)" }}
        >
          {range}
        </div>
        <div
          className="pg-ui-xs"
          data-active-range-text=""
          style={{ whiteSpace: "pre-wrap", color: "var(--pg-muted-fg)" }}
        >
          {cellRead.text === null
            ? strings.t(M.unknown)
            : cellRead.text === ""
              ? strings.t(M.emptyCell)
              : cellRead.text}
        </div>
      </div>
      <TabList
        label={strings.t(M.views)}
        className="flex gap-[4px] px-3 pb-2"
        data-table-views=""
      >
        {VIEWS.map((v) => (
          <Tab
            key={v.id}
            id={`${ids}-${v.id}`}
            selected={view === v.id}
            data-table-view-tab={v.id}
            onClick={() => setView(v.id)}
            className="rounded-[5px] border-0 bg-transparent px-2 py-1 text-[12px] data-[active=true]:font-semibold"
            style={{
              color: view === v.id ? "var(--pg-fg)" : "var(--pg-muted-fg)",
              background: view === v.id ? "var(--pg-muted)" : "transparent",
            }}
          >
            {strings.t(v.label)}
          </Tab>
        ))}
      </TabList>
      <TabPanel
        selected={view === "cell"}
        labelledBy={`${ids}-cell`}
        data-table-view="cell"
      >
        <CellView
          cell={cell}
          cellAddress={cellAddress}
          fields={cellFields}
          read={cellRead}
          table={tableRead}
          swatches={swatches ?? []}
          cellStyles={cellStyles ?? []}
        />
      </TabPanel>
      <TabPanel
        selected={view === "rowColumn"}
        labelledBy={`${ids}-rowColumn`}
        data-table-view="rowColumn"
      >
        <RowColumnView
          cell={cell}
          cellAddress={cellAddress}
          tableAddress={tableAddress}
        />
      </TabPanel>
      <TabPanel
        selected={view === "table"}
        labelledBy={`${ids}-table`}
        data-table-view="table"
      >
        <TableView
          cell={cell}
          tableAddress={tableAddress}
          fields={tableFields}
          read={tableRead}
          tableStyles={tableStyles ?? []}
        />
      </TabPanel>
      <TabPanel
        selected={view === "text"}
        labelledBy={`${ids}-text`}
        data-table-view="text"
      >
        <TextView fields={cellFields} read={cellRead} />
      </TabPanel>
    </div>
  );
}
