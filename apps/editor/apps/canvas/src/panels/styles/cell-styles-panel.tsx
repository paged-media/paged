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

// SDK Phase 5 / gallery pixel-parity — Cell Styles panel (deep1
// `CellStyles` card): the REAL cell styles, each with its options and
// Delete through the typed core commands.
//
// Direct Layout, the Styles browser (the brief's 16.01): the selected
// cell is named with its source style, and a row applies its style to
// that cell (`appliedCellStyle`, one undo step). "Create from a cell"
// makes a style from the cell's own formatting (its fill and edge strokes
// and its vertical justification), one batch and one undo step, and
// leaves the cell's assignment alone unless "Apply to this cell" is on.
// The fake disabled applied-style select is gone (ADR 1248, DL-D6).
//
// Several cells (Direct Layout 16.01, 2026-12-18): the canvas selects one
// cell; "Add cells" picks more of its table here. The panel names each
// picked cell ("B3"), its style and its local formatting as the engine's
// table read reports them (protocol 92, `lookup table`), says when the
// styles are mixed, and "Create from a cell" takes the chosen source
// cell's formatting (fill, edges, vertical justification) into a new
// style; a cell style's insets cannot be set through `set` in protocol
// 92, so a cell's insets stay out of it. Applying it to the picked cells
// is a separate choice, off by default, so every cell keeps its
// assignment unless asked.

import { useState } from "react";

import {
  displayName,
  mutateReported,
  tableCellElementId,
  useCanvasClient,
  useCollectionRead,
  useObjectField,
  useObjectModel,
  useOptionalTableSelection,
} from "@paged-media/shell";
import { Checkbox, LoadFailed } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import type { CellStyleSummary, Mutation, Value } from "@paged-media/client";

import { useAddressOfElement } from "../../document/object-model";
import { useLookup } from "../../document/use-engine-read";
import { CoreCommandButton } from "../../commands/core-command-dialog";
import { StyleOptionsButton } from "./style-options-panel";
import { StylesBrowserTabs } from "./styles-browser";

const M = defineMessages("app.cellStylesPanel", {
  loading: "Loading cell styles…",
  newStyleButton: "New cell style…",
  newStyle: "New cell style",
  empty: "No cell styles.",
  delete: "Delete",
  readFailed: "The cell styles could not be read.",
  noCell: "Select a table cell to apply a cell style to it.",
  cell: "Row {row}, Column {col}",
  source: "Style: {style}",
  noStyle: "[None]",
  apply: "Apply",
  applied: "Applied",
  createFromCell: "Create from a cell",
  createName: "Name",
  applyToCell: "Apply to this cell",
  create: "Create",
  createAction: "create a cell style from the cell",
  cells: "{count, plural, one {# cell} other {# cells}}",
  cellName: "Cell",
  style: "Style",
  local: "Local",
  mixed: "Mixed: the picked cells have different styles.",
  viaTable: "{style} (from the table style)",
  localFill: "Fill",
  localBorders: "Borders",
  localInset: "Inset",
  localOther: "{count, plural, one {# more} other {# more}}",
  localNone: "None",
  addCells: "Add cells",
  pickCell: "Cell {name}",
  sourceCell: "Source cell",
  takes: "Takes the source cell's fill, edges and vertical justification.",
  applyToBoth: "Apply to both cells",
  applyToAll: "Apply to all {count} cells",
});

/** The test and spec hook of "Apply to this cell". */
const APPLY_HOOK: Record<string, string> = {
  "data-create-from-cell-apply": "",
};

/** The cell formatting a cell style can hold, read off the cell. */
const FROM_CELL = [
  "cellFillColor",
  "cellFillTint",
  "cellTopEdgeStrokeColor",
  "cellTopEdgeStrokeWeight",
  "cellBottomEdgeStrokeColor",
  "cellBottomEdgeStrokeWeight",
  "cellLeftEdgeStrokeColor",
  "cellLeftEdgeStrokeWeight",
  "cellRightEdgeStrokeColor",
  "cellRightEdgeStrokeWeight",
  "cellVerticalJustification",
] as const;

/** The ops of "Create from a cell": the style, then each of the source
 *  cell's values on it, then (asked) each picked cell's assignment. */
export function createFromCellOps(
  selfId: string,
  name: string,
  values: ReadonlyArray<{ path: string; value: Value | null }>,
  applyTo: readonly string[],
): Mutation[] {
  const ops: Mutation[] = [
    { op: "createCellStyle", args: { selfId, name } } as Mutation,
  ];
  for (const { path, value } of values) {
    if (value === null) continue;
    ops.push({
      op: "set",
      args: { address: `style:cell/${selfId}`, path, value },
    } as Mutation);
  }
  for (const address of applyTo)
    ops.push({
      op: "set",
      args: {
        address,
        path: "appliedCellStyle",
        value: { type: "text", value: selfId },
      },
    } as Mutation);
  return ops;
}

/** A fresh cell style id (the time, base 36). */
const newCellStyleId = () => `CellStyle/u${Date.now().toString(36)}`;

/** A cell's spreadsheet name: column letters, row number ("B3"). */
export function cellName(row: number, col: number): string {
  let letters = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26))
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row + 1}`;
}

const keyOf = (row: number, col: number) => `${row},${col}`;
const cellOfKey = (key: string) =>
  key.split(",").map(Number) as [number, number];

/** The kinds of local formatting a cell's overrides name. */
export function localKinds(overrides: readonly string[]): {
  fill: boolean;
  borders: boolean;
  inset: boolean;
  other: number;
} {
  let other = 0;
  const out = { fill: false, borders: false, inset: false, other: 0 };
  for (const o of overrides) {
    if (o.startsWith("fill")) out.fill = true;
    else if (/EdgeStroke/.test(o)) out.borders = true;
    else if (o.startsWith("inset")) out.inset = true;
    else other += 1;
  }
  out.other = other;
  return out;
}

export function CellStylesPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const model = useObjectModel();
  const addressOf = useAddressOfElement();
  const read = useCollectionRead<CellStyleSummary>("cellStyles");
  const cell = useOptionalTableSelection()?.cell ?? null;
  const address = cell ? addressOf(tableCellElementId(cell)) : null;
  const applied = useObjectField({
    path: "appliedCellStyle",
    targets: address ? [address] : [],
  });
  const appliedId =
    applied.value?.type === "text" ? (applied.value.value as string) : "";
  const [name, setName] = useState(() => strings.t(M.newStyle));
  const [applyToCell, setApplyToCell] = useState(false);
  const items = read.items;
  // The picked cells: the canvas cell, then those added here (kept per
  // table, so another table starts with its own cell alone).
  const tableKey = cell ? `${cell.storyId}/${cell.tableId}` : "";
  const [extra, setExtra] = useState<{ table: string; keys: string[] }>({
    table: "",
    keys: [],
  });
  const here = cell ? keyOf(cell.row, cell.col) : null;
  const picked = here
    ? [
        here,
        ...(extra.table === tableKey ? extra.keys : []).filter(
          (k) => k !== here,
        ),
      ]
    : [];
  const [sourcePick, setSourcePick] = useState<string | null>(null);
  const source =
    sourcePick !== null && picked.includes(sourcePick) ? sourcePick : here;
  const facts = useLookup(
    cell
      ? { kind: "table", tableId: cell.tableId, storyId: cell.storyId }
      : null,
  ).value;
  const factOf = (key: string) =>
    facts?.cells.find((c) => keyOf(c.row, c.column) === key) ?? null;
  const addressAt = (key: string) => {
    const [row, col] = cellOfKey(key);
    return cell ? addressOf(tableCellElementId({ ...cell, row, col })) : null;
  };
  const togglePick = (key: string) =>
    setExtra({
      table: tableKey,
      keys: picked.includes(key)
        ? picked.filter((k) => k !== key && k !== here)
        : [...picked.filter((k) => k !== here), key],
    });

  const createFromCell = async () => {
    const from = source ? addressAt(source) : null;
    if (!from || !model) return;
    const values = await Promise.all(
      FROM_CELL.map(async (path) => {
        const v = await model.objects.get(from, path).catch(() => null);
        const wire = model.wireOf?.(path);
        return {
          path,
          value:
            v?.kind === "value" && v.value !== null && wire
              ? ({ type: wire, value: v.value } as unknown as Value)
              : null,
        };
      }),
    );
    const selfId = newCellStyleId();
    await mutateReported(
      client,
      {
        op: "batch",
        args: {
          ops: createFromCellOps(
            selfId,
            name.trim() || strings.t(M.newStyle),
            values,
            applyToCell
              ? picked.map(addressAt).filter((a): a is string => a !== null)
              : [],
          ),
        },
      } as Mutation,
      { action: strings.t(M.createAction) },
    );
  };

  if (items === null && read.error === null) {
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-cell-styles-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }
  const names = new Map((items ?? []).map((s) => [s.selfId, s.name]));
  const styleName = (id: string) => displayName(names.get(id) ?? id);
  const styleOf = (key: string) => {
    const f = factOf(key);
    if (f?.cellStyle) return styleName(f.cellStyle);
    if (f?.regionCellStyle)
      return strings.t(M.viaTable, { style: styleName(f.regionCellStyle) });
    return strings.t(M.noStyle);
  };
  const localOf = (key: string) => {
    const f = factOf(key);
    if (!f) return "";
    const k = localKinds(f.overrides);
    const parts = [
      k.fill ? strings.t(M.localFill) : null,
      k.borders ? strings.t(M.localBorders) : null,
      k.inset ? strings.t(M.localInset) : null,
      k.other ? strings.t(M.localOther, { count: k.other }) : null,
    ].filter((p): p is string => p !== null);
    return parts.length ? parts.join(", ") : strings.t(M.localNone);
  };
  const mixed =
    facts !== null &&
    new Set(picked.map((k) => factOf(k)?.cellStyle ?? "")).size > 1;
  const applyLabel =
    picked.length <= 1
      ? strings.t(M.applyToCell)
      : picked.length === 2
        ? strings.t(M.applyToBoth)
        : strings.t(M.applyToAll, { count: picked.length });
  return (
    <div className="p-0" data-cell-styles-panel="ready">
      <StylesBrowserTabs family="cell" />
      <div className="p-3">
        {/* ADR 323 §4 — create / delete through the typed core commands
            (core.createCellStyle / core.deleteCellStyle), one undo step. */}
        <div className="mb-2 flex gap-[5px]" data-cell-style-actions="">
          <CoreCommandButton
            op="createCellStyle"
            label={strings.t(M.newStyleButton)}
            testId="cell-style-new"
            prefill={() => ({
              selfId: `CellStyle/u${Date.now().toString(36)}`,
              name: strings.t(M.newStyle),
            })}
          />
        </div>
        <section
          className="mb-2 flex flex-col gap-1 text-[11px]"
          data-cell-style-target={cell ? `${cell.row + 1},${cell.col + 1}` : ""}
        >
          {cell ? (
            <>
              <div className="pg-label">
                {strings.t(M.cell, { row: cell.row + 1, col: cell.col + 1 })}
              </div>
              <div data-cell-style-source={appliedId}>
                {strings.t(M.source, {
                  style: appliedId
                    ? displayName(names.get(appliedId) ?? appliedId)
                    : strings.t(M.noStyle),
                })}
              </div>
              <div
                className="pg-label pt-1"
                data-cell-set-count={picked.length}
              >
                {strings.t(M.cells, { count: picked.length })}
              </div>
              <table className="w-full text-left" data-cell-set="">
                <thead>
                  <tr style={{ color: "var(--pg-muted-fg)" }}>
                    <th className="font-normal">{strings.t(M.cellName)}</th>
                    <th className="font-normal">{strings.t(M.style)}</th>
                    <th className="font-normal">{strings.t(M.local)}</th>
                  </tr>
                </thead>
                <tbody>
                  {picked.map((k) => {
                    const [r, c] = cellOfKey(k);
                    return (
                      <tr key={k} data-cell-set-row={cellName(r, c)}>
                        <td>{cellName(r, c)}</td>
                        <td data-cell-set-style="">{styleOf(k)}</td>
                        <td data-cell-set-local="">{localOf(k)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {mixed ? (
                <div
                  style={{ color: "var(--pg-muted-fg)" }}
                  data-cell-set-mixed=""
                >
                  {strings.t(M.mixed)}
                </div>
              ) : null}
              {facts ? (
                <details data-cell-pick-grid="">
                  <summary>{strings.t(M.addCells)}</summary>
                  <div
                    className="mt-1 grid gap-[3px]"
                    style={{
                      gridTemplateColumns: `repeat(${facts.columns}, minmax(0, 1fr))`,
                    }}
                  >
                    {facts.cells.map((f) => {
                      const k = keyOf(f.row, f.column);
                      const n = cellName(f.row, f.column);
                      return (
                        <button
                          key={k}
                          type="button"
                          data-cell-pick={n}
                          aria-pressed={picked.includes(k)}
                          aria-label={strings.t(M.pickCell, { name: n })}
                          disabled={k === here}
                          onClick={() => togglePick(k)}
                          className={`rounded-[3px] border px-1 text-[10px] ${picked.includes(k) ? "border-primary" : "border-input"}`}
                          style={{
                            gridColumn: `${f.column + 1} / span ${f.columnSpan}`,
                          }}
                        >
                          {n}
                        </button>
                      );
                    })}
                  </div>
                </details>
              ) : null}
              <details data-create-from-cell="">
                <summary>{strings.t(M.createFromCell)}</summary>
                <div className="mt-1 flex flex-col gap-1">
                  {picked.length > 1 ? (
                    <label className="flex items-center gap-2">
                      <span>{strings.t(M.sourceCell)}</span>
                      <select
                        data-create-from-cell-source=""
                        value={source ?? ""}
                        onChange={(e) => setSourcePick(e.target.value)}
                        className="h-6 flex-1 rounded-[4px] border border-input px-1"
                      >
                        {picked.map((k) => {
                          const [r, c] = cellOfKey(k);
                          return (
                            <option key={k} value={k}>
                              {`${cellName(r, c)} · ${styleOf(k)}`}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                  ) : null}
                  <div
                    style={{ color: "var(--pg-muted-fg)" }}
                    data-create-from-cell-preview={
                      source ? localOf(source) : ""
                    }
                  >
                    {strings.t(M.takes)}
                  </div>
                  <label className="flex items-center gap-2">
                    <span>{strings.t(M.createName)}</span>
                    <input
                      data-create-from-cell-name=""
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="h-6 flex-1 rounded-[4px] border border-input px-1.5"
                    />
                  </label>
                  <Checkbox
                    checked={applyToCell}
                    onChange={setApplyToCell}
                    label={applyLabel}
                    inputProps={APPLY_HOOK}
                  />
                  <button
                    type="button"
                    data-cockpit-action="create-cell-style-from-cell"
                    onClick={() => void createFromCell()}
                    className="self-start rounded-[4px] border border-input px-2 py-0.5"
                  >
                    {strings.t(M.create)}
                  </button>
                </div>
              </details>
            </>
          ) : (
            <div style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(M.noCell)}
            </div>
          )}
        </section>
        {read.error !== null ? (
          <LoadFailed
            message={strings.t(M.readFailed)}
            detail={read.error}
            onRetry={read.retry}
            attr="data-cell-styles-failed"
          />
        ) : !items || items.length === 0 ? (
          <div className="text-xs text-muted-foreground" data-empty-cell-styles>
            {strings.t(M.empty)}
          </div>
        ) : (
          <div
            className="overflow-hidden rounded-[8px] border border-input"
            data-cell-style-list
          >
            {items.map((s, i) => {
              const on = cell !== null && s.selfId === appliedId;
              return (
                <div
                  key={s.selfId}
                  data-style-id={s.selfId}
                  data-applied={on ? "true" : undefined}
                  className="flex items-center gap-[9px] px-[10px] py-2"
                  style={{
                    borderTop: i ? "1px solid var(--pg-border)" : "none",
                  }}
                >
                  <span
                    className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-xs"
                    style={{ color: "var(--pg-fg)" }}
                  >
                    {displayName(s.name)}
                  </span>
                  {s.basedOn ? (
                    <span
                      className="shrink-0 text-[9px]"
                      style={{
                        fontFamily: "var(--font-mono)",
                        color: "var(--pg-muted-fg)",
                      }}
                    >
                      ← {displayName(s.basedOn)}
                    </span>
                  ) : null}
                  {cell && applied.onCommit && (
                    <button
                      type="button"
                      data-apply-cell-style={s.selfId}
                      aria-pressed={on}
                      onClick={() =>
                        applied.onCommit?.({
                          type: "text",
                          value: s.selfId,
                        } as Value)
                      }
                      className="shrink-0 rounded-[4px] px-1.5 text-[10px] hover:bg-[var(--pg-muted)]"
                    >
                      {strings.t(on ? M.applied : M.apply)}
                    </button>
                  )}
                  <StyleOptionsButton family="cell" selfId={s.selfId} />
                  <CoreCommandButton
                    op="deleteCellStyle"
                    label={strings.t(M.delete)}
                    testId="cell-style-delete"
                    args={{ styleId: `style:cell/${s.selfId}` }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
