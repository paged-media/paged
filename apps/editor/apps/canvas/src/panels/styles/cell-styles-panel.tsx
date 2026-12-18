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
// that cell (`appliedCellStyle`, one undo step). "Create from this cell"
// makes a style from the cell's own formatting (its fill and edge strokes
// and its vertical justification), one batch and one undo step, and
// leaves the cell's assignment alone unless "Apply to this cell" is on.
// The fake disabled applied-style select is gone (ADR 1248, DL-D6). The
// editor selects one cell at a time, so a selection of several cells and
// the preview of a style's stored formatting wait for the engine.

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
  createFromCell: "Create from this cell",
  createName: "Name",
  applyToCell: "Apply to this cell",
  create: "Create",
  createAction: "create a cell style from the cell",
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

/** The ops of "Create from this cell": the style, then each of the cell's
 *  own values on it, then (asked) the cell's assignment. */
export function createFromCellOps(
  selfId: string,
  name: string,
  values: ReadonlyArray<{ path: string; value: Value | null }>,
  applyTo: string | null,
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
  if (applyTo)
    ops.push({
      op: "set",
      args: {
        address: applyTo,
        path: "appliedCellStyle",
        value: { type: "text", value: selfId },
      },
    } as Mutation);
  return ops;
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

  const createFromCell = async () => {
    if (!address || !model) return;
    const values = await Promise.all(
      FROM_CELL.map(async (path) => {
        const v = await model.objects.get(address, path).catch(() => null);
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
    const selfId = `CellStyle/u${Date.now().toString(36)}`;
    await mutateReported(
      client,
      {
        op: "batch",
        args: {
          ops: createFromCellOps(
            selfId,
            name.trim() || strings.t(M.newStyle),
            values,
            applyToCell ? address : null,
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
              <details data-create-from-cell="">
                <summary>{strings.t(M.createFromCell)}</summary>
                <div className="mt-1 flex flex-col gap-1">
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
                    label={strings.t(M.applyToCell)}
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
