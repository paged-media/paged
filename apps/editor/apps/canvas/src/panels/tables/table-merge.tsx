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

// Merge selected cells (the brief's 17.13): a merge is a PROPOSAL, named
// before it runs. The cell's current span (read) and the proposed one
// (typed) are two things on screen; a span that could not be read shows
// Unknown and starts no proposal, so a structural change is always
// deliberate. The proposal names the range it covers and what happens to
// the text of the cells it covers:
//
//   · Both values · New line: the covered cells' text joins the first
//     cell's, one paragraph each, and the covered cells are emptied — the
//     merged cell shows every value, in the first cell's formatting;
//   · First cell only: only the span changes; the covered cells keep their
//     text (hidden under the span) and a Split brings it back.
//
// Either way the merge is ONE batch — the text moves and `setCellSpan` —
// so one Undo returns the original cells with their text.

import { useState } from "react";

import {
  CockpitBtn,
  CockpitRow,
  CockpitSection,
  mutateReported,
  tableCellElementId,
  useCanvasClient,
  useObjectModel,
  type TableCellSelection,
} from "@paged-media/shell";
import type { Mutation } from "@paged-media/client";
import { KitSelect, NumberInput } from "@paged-media/ui";
import { useStrings, type Strings } from "@paged-media/strings";

import { useAddressOfElement } from "../../document/object-model";
import { M } from "./table-fields";

/** What a merge does with the text of the cells it covers. */
export type KeepContents = "both" | "first";

const utf8 = new TextEncoder();
/** A cell's text length in caret units (UTF-8 bytes, one per paragraph
 *  break: the `\n` the cell's `text` read joins paragraphs with). */
const caretLength = (text: string) => utf8.encode(text).length;

/** The cells a span of `rows` × `columns` from `(row, col)` covers, the
 *  first cell left out, in reading order. */
export function coveredCells(
  row: number,
  col: number,
  rows: number,
  columns: number,
): Array<{ row: number; col: number }> {
  const out: Array<{ row: number; col: number }> = [];
  for (let r = row; r < row + rows; r++)
    for (let c = col; c < col + columns; c++)
      if (r !== row || c !== col) out.push({ row: r, col: c });
  return out;
}

/** The merge as one batch: with `both`, the covered cells' text moves
 *  into the first cell (a paragraph each) and they are emptied; then the
 *  span. `textOf` reads a cell's text (`null`: unread, treated as empty —
 *  nothing of it is moved or deleted). */
export async function mergeMutation(
  cell: Pick<TableCellSelection, "storyId" | "tableId" | "row" | "col">,
  rows: number,
  columns: number,
  keep: KeepContents,
  textOf: (row: number, col: number) => Promise<string | null>,
): Promise<Mutation> {
  const at = (row: number, col: number) => ({
    tableId: cell.tableId,
    row,
    col,
  });
  const ops: Mutation[] = [];
  if (keep === "both") {
    const first = (await textOf(cell.row, cell.col)) ?? "";
    const moved: Array<{ row: number; col: number; text: string }> = [];
    for (const c of coveredCells(cell.row, cell.col, rows, columns)) {
      const text = (await textOf(c.row, c.col)) ?? "";
      if (text !== "") moved.push({ ...c, text });
    }
    if (moved.length > 0) {
      const joined = moved.map((m) => m.text).join("\n");
      ops.push({
        op: "insertText",
        args: {
          storyId: cell.storyId,
          offset: caretLength(first),
          text: first === "" ? joined : `\n${joined}`,
          cell: at(cell.row, cell.col),
        },
      } as Mutation);
      for (const m of moved)
        ops.push({
          op: "deleteRange",
          args: {
            storyId: cell.storyId,
            start: 0,
            end: caretLength(m.text),
            cell: at(m.row, m.col),
          },
        } as Mutation);
    }
  }
  ops.push({
    op: "setCellSpan",
    args: {
      storyId: cell.storyId,
      tableId: cell.tableId,
      row: cell.row,
      col: cell.col,
      rowSpan: rows,
      columnSpan: columns,
    },
  } as Mutation);
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}

/** The range a span covers, in words, counted from 1. */
export function rangeWords(
  strings: Strings,
  row: number,
  col: number,
  rows: number,
  columns: number,
): string {
  if (rows === 1 && columns === 1)
    return strings.t(M.cellAddress, { row: row + 1, col: col + 1 });
  if (rows === 1)
    return strings.t(M.rangeRow, {
      row: row + 1,
      from: col + 1,
      to: col + columns,
    });
  if (columns === 1)
    return strings.t(M.rangeColumn, {
      col: col + 1,
      from: row + 1,
      to: row + rows,
    });
  return strings.t(M.rangeBlock, {
    rowFrom: row + 1,
    rowTo: row + rows,
    colFrom: col + 1,
    colTo: col + columns,
  });
}

/** Why the proposal cannot run (words), or null when it can. */
function refusalOf(
  strings: Strings,
  cell: TableCellSelection,
  rows: number | null,
  columns: number | null,
  current: { rows: number | null; columns: number | null },
  table: { rows: number | null; columns: number | null },
): string | null {
  if (rows === null || columns === null)
    return strings.t(
      current.rows === null || current.columns === null
        ? M.mergeUnknownSpan
        : M.mergeNoProposal,
    );
  if (rows <= 1 && columns <= 1) return strings.t(M.mergeNoProposal);
  if (table.rows === null || table.columns === null)
    return strings.t(M.mergeUnknownTable);
  const fitRows = table.rows - cell.row;
  const fitColumns = table.columns - cell.col;
  if (rows > fitRows || columns > fitColumns)
    return strings.t(M.mergeTooLarge, { rows: fitRows, columns: fitColumns });
  return null;
}

/** The proposal's fields: their own state, seeded from the span the cell
 *  has (or blank when that is unknown) and reset with the cell. */
function useProposal(
  cell: TableCellSelection,
  current: { rows: number | null; columns: number | null },
) {
  const key = JSON.stringify([
    cell.storyId,
    cell.tableId,
    cell.row,
    cell.col,
    current.rows,
    current.columns,
  ]);
  const [proposal, setProposal] = useState<{
    key: string;
    rows: number | null;
    columns: number | null;
  }>({ key, rows: current.rows, columns: current.columns });
  // A new cell, or a span that changed under it: start from what it has
  // (set while rendering, not from an effect).
  if (proposal.key !== key)
    setProposal({ key, rows: current.rows, columns: current.columns });
  return {
    rows: proposal.key === key ? proposal.rows : current.rows,
    columns: proposal.key === key ? proposal.columns : current.columns,
    set: (patch: { rows?: number; columns?: number }) =>
      setProposal((p) => ({ ...p, ...patch })),
    reset: () =>
      setProposal({ key, rows: current.rows, columns: current.columns }),
  };
}

export function MergeSection({
  cell,
  current,
  table,
}: {
  cell: TableCellSelection;
  /** The span the cell has now (null: not read). */
  current: { rows: number | null; columns: number | null };
  /** The table's row and column counts (null: not read). */
  table: { rows: number | null; columns: number | null };
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const model = useObjectModel();
  const addressOfElement = useAddressOfElement();
  const proposal = useProposal(cell, current);
  const [keep, setKeep] = useState<KeepContents>("both");
  const [busy, setBusy] = useState(false);
  const refusal = refusalOf(
    strings,
    cell,
    proposal.rows,
    proposal.columns,
    current,
    table,
  );
  const rows = proposal.rows ?? 1;
  const columns = proposal.columns ?? 1;
  const merged =
    current.rows !== null &&
    current.columns !== null &&
    (current.rows > 1 || current.columns > 1);

  const textOf = async (row: number, col: number): Promise<string | null> => {
    if (!model) return null;
    const address = addressOfElement(tableCellElementId({ ...cell, row, col }));
    const read = await model.objects.get(address, "text").catch(() => null);
    return read?.kind === "value" && typeof read.value === "string"
      ? read.value
      : null;
  };

  const onMerge = () => {
    if (refusal !== null || busy) return;
    setBusy(true);
    void mergeMutation(cell, rows, columns, keep, textOf)
      .then((mutation) =>
        mutateReported(client, mutation, {
          action: strings.t(M.merge, {
            range: rangeWords(strings, cell.row, cell.col, rows, columns),
          }),
        }),
      )
      .finally(() => setBusy(false));
  };

  const onSplit = () => {
    void mutateReported(client, {
      op: "setCellSpan",
      args: {
        storyId: cell.storyId,
        tableId: cell.tableId,
        row: cell.row,
        col: cell.col,
        rowSpan: 1,
        columnSpan: 1,
      },
    } as Mutation);
  };

  return (
    <CockpitSection title={strings.t(M.mergeSelected)}>
      <CockpitRow label={strings.t(M.currentSpan)}>
        <span className="pg-value" data-cell-span>
          {current.rows === null || current.columns === null
            ? strings.t(M.unknown)
            : strings.t(M.spanValue, {
                rows: current.rows,
                columns: current.columns,
              })}
        </span>
      </CockpitRow>
      <CockpitRow label={strings.t(M.rows)}>
        <NumberInput
          value={proposal.rows}
          unsetText={proposal.rows === null ? "" : undefined}
          min={1}
          precision={0}
          className="w-full"
          inputAttributes={{ "data-num-input": "merge-rows" }}
          onChange={() => {}}
          onCommit={(v) => proposal.set({ rows: Math.max(1, Math.round(v)) })}
        />
      </CockpitRow>
      <CockpitRow label={strings.t(M.columns)}>
        <NumberInput
          value={proposal.columns}
          unsetText={proposal.columns === null ? "" : undefined}
          min={1}
          precision={0}
          className="w-full"
          inputAttributes={{ "data-num-input": "merge-columns" }}
          onChange={() => {}}
          onCommit={(v) =>
            proposal.set({ columns: Math.max(1, Math.round(v)) })
          }
        />
      </CockpitRow>
      <CockpitRow label={strings.t(M.keepContents)}>
        <KitSelect
          data-merge-keep=""
          value={keep}
          onChange={(e) => setKeep(e.target.value as KeepContents)}
        >
          <option value="both">{strings.t(M.keepBoth)}</option>
          <option value="first">{strings.t(M.keepFirst)}</option>
        </KitSelect>
      </CockpitRow>
      <div
        className="pg-ui-xs px-3.5 pb-1"
        data-merge-note={refusal === null ? keep : "refused"}
        style={{ color: "var(--pg-muted-fg)", lineHeight: 1.45 }}
      >
        {refusal ??
          strings.t(keep === "both" ? M.mergeNoteBoth : M.mergeNoteFirst)}
      </div>
      <div className="flex flex-wrap gap-[5px] px-3 pb-1 pt-1">
        <CockpitBtn
          sm
          testId="merge-cancel"
          disabled={
            proposal.rows === current.rows &&
            proposal.columns === current.columns
          }
          onClick={proposal.reset}
        >
          {strings.t(M.cancel)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="merge-cells"
          disabled={refusal !== null || busy}
          onClick={onMerge}
        >
          {strings.t(M.merge, {
            range: rangeWords(strings, cell.row, cell.col, rows, columns),
          })}
        </CockpitBtn>
        {merged ? (
          <CockpitBtn sm testId="split-cells" onClick={onSplit}>
            {strings.t(M.split)}
          </CockpitBtn>
        ) : null}
      </div>
    </CockpitSection>
  );
}
