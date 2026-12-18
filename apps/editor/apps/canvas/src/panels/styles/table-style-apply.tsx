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

// Table Styles: assign one style to several tables (Direct Layout 16.07,
// 2026-12-18). The document's tables come from the object model's query
// (`table`) and the engine's table read (protocol 92, `lookup table`):
// each with its header, body and footer rows, its style and the cells
// that carry formatting of their own. Picking a style shows the cell
// style it gives each region; the selected table is picked, others can
// be added. Local exceptions are listed per cell and kept unless
// unticked. "Apply to N" writes every assignment and every cleared
// exception as ONE batch, one undo step; header depths and cell text are
// not touched. "New style…" (the panel's) makes a definition and assigns
// nothing.

import { useState } from "react";

import {
  displayName,
  mutateReported,
  useCanvasClient,
} from "@paged-media/shell";
import type {
  Mutation,
  TableFacts,
  TableStyleSummary,
  WorkerToMain,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useEngineRead } from "../../document/use-engine-read";
import { cellName } from "./cell-styles-panel";

const M = defineMessages("app.tableStyleApply", {
  style: "Table style",
  tables: "Tables",
  tableN: "Table {index}",
  rows: "{header} header · {body} body · {footer} footer",
  current: "Now: {style}",
  none: "[None]",
  regions: "Region cell styles",
  header: "Header",
  body: "Body",
  footer: "Footer",
  noRegion: "–",
  exceptions:
    "{count, plural, =0 {No local exceptions} one {Local exceptions · # cell} other {Local exceptions · # cells}}",
  keep: "Keep",
  exception: "{table} · {cell}: {what}",
  apply: "{count, plural, one {Apply to this table} other {Apply to # tables}}",
  applyAction: "apply a table style",
  readFailed: "The document's tables could not be read.",
  pickTable: "Pick a table to apply the style to.",
});

/** A cell property's path from the table read's field name. */
export const cellPath = (field: string) =>
  `cell${field.charAt(0).toUpperCase()}${field.slice(1)}`;

export interface DocumentTable {
  address: string;
  facts: TableFacts;
}

async function readTables(
  client: ReturnType<typeof useCanvasClient>,
): Promise<DocumentTable[]> {
  const reply = (await client.send({
    kind: "requestQuery",
    payload: { selector: "table" },
  })) as WorkerToMain;
  if (reply.kind !== "queryResult" || reply.payload.error)
    throw new Error("the tables cannot be listed");
  const out: DocumentTable[] = [];
  for (const address of reply.payload.addresses) {
    const tableId = address.slice(address.indexOf(":") + 1);
    const answer = await client.lookup({ kind: "table", tableId });
    if (answer.kind === "table" && answer.answer)
      out.push({ address, facts: answer.answer });
  }
  return out;
}

const REGION_PATHS = [
  ["header", "tableStyleHeaderRegionCellStyle"],
  ["body", "tableStyleBodyRegionCellStyle"],
  ["footer", "tableStyleFooterRegionCellStyle"],
] as const;

async function readRegions(
  client: ReturnType<typeof useCanvasClient>,
  styleId: string,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [region, path] of REGION_PATHS) {
    const reply = (await client.send({
      kind: "requestGet",
      payload: { address: `style:table/${styleId}`, path },
    })) as WorkerToMain;
    const v =
      reply.kind === "propertyValue"
        ? (reply.payload.value as { value?: unknown } | null)
        : null;
    out[region] = typeof v?.value === "string" ? v.value : "";
  }
  return out;
}

/** The ops of "Apply to N": each table's style, then each unticked
 *  exception's local values cleared, one batch. */
export function applyTableStyleOps(
  styleId: string,
  tables: readonly DocumentTable[],
  cleared: ReadonlyArray<{
    tableId: string;
    row: number;
    column: number;
    overrides: readonly string[];
  }>,
): Mutation {
  const ops: Mutation[] = tables.map(
    (t) =>
      ({
        op: "set",
        args: {
          address: t.address,
          path: "appliedTableStyle",
          value: { type: "text", value: styleId },
        },
      }) as Mutation,
  );
  for (const c of cleared)
    for (const field of c.overrides)
      ops.push({
        op: "clearProperty",
        args: {
          address: `cell:${c.tableId}/${c.row},${c.column}`,
          path: cellPath(field),
        },
      } as Mutation);
  return { op: "batch", args: { ops } } as Mutation;
}

export function TableStyleApply({
  styles,
  selectedTable,
}: {
  styles: readonly TableStyleSummary[];
  /** The canvas cell's table, picked by default. */
  selectedTable: string | null;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const read = useEngineRead("tables", readTables);
  const tables = read.value ?? [];
  const names = new Map(styles.map((s) => [s.selfId, displayName(s.name)]));
  const [stylePick, setStylePick] = useState<string | null>(null);
  const styleId =
    stylePick && names.has(stylePick) ? stylePick : (styles[0]?.selfId ?? "");
  const regions = useEngineRead(styleId ? `regions:${styleId}` : null, (c) =>
    readRegions(c, styleId),
  ).value;
  // Picked tables, kept per canvas table so a new selection starts anew.
  const [picks, setPicks] = useState<{ of: string | null; ids: string[] }>({
    of: null,
    ids: [],
  });
  const pickedIds =
    picks.of === selectedTable
      ? picks.ids
      : selectedTable
        ? [selectedTable]
        : [];
  const picked = tables.filter((t) => pickedIds.includes(t.facts.tableId));
  const toggleTable = (id: string) =>
    setPicks({
      of: selectedTable,
      ids: pickedIds.includes(id)
        ? pickedIds.filter((x) => x !== id)
        : [...pickedIds, id],
    });
  const [cleared, setCleared] = useState<string[]>([]);
  const exceptions = picked.flatMap((t) =>
    t.facts.cells
      .filter((c) => c.overrides.length > 0)
      .map((c) => ({
        key: `${t.facts.tableId}:${c.row},${c.column}`,
        table: tables.indexOf(t) + 1,
        tableId: t.facts.tableId,
        row: c.row,
        column: c.column,
        overrides: c.overrides,
      })),
  );
  const apply = () => {
    if (!styleId || picked.length === 0) return;
    void mutateReported(
      client,
      applyTableStyleOps(
        styleId,
        picked,
        exceptions.filter((e) => cleared.includes(e.key)),
      ),
      { action: strings.t(M.applyAction) },
    );
    setCleared([]);
  };
  if (read.error)
    return (
      <div className="text-[11px]" data-table-apply-failed="">
        {strings.t(M.readFailed)}
      </div>
    );
  if (!styleId || tables.length === 0) return null;
  return (
    <section
      className="mb-2 flex flex-col gap-1 text-[11px]"
      data-table-style-apply=""
    >
      <label className="flex items-center gap-2">
        <span className="pg-label">{strings.t(M.style)}</span>
        <select
          data-table-style-pick=""
          value={styleId}
          onChange={(e) => setStylePick(e.target.value)}
          className="h-6 flex-1 rounded-[4px] border border-input px-1"
        >
          {styles.map((s) => (
            <option key={s.selfId} value={s.selfId}>
              {names.get(s.selfId)}
            </option>
          ))}
        </select>
      </label>
      <div data-table-style-regions="">
        <div className="pg-label">{strings.t(M.regions)}</div>
        {REGION_PATHS.map(([region]) => (
          <div
            key={region}
            className="flex justify-between"
            data-table-style-region={region}
          >
            <span>{strings.t(M[region])}</span>
            <span>
              {regions?.[region]
                ? displayName(regions[region]!)
                : strings.t(M.noRegion)}
            </span>
          </div>
        ))}
      </div>
      <div className="pg-label pt-1">{strings.t(M.tables)}</div>
      {tables.map((t, i) => {
        const f = t.facts;
        return (
          <label
            key={f.tableId}
            className="flex items-start gap-2"
            data-table-pick-row={f.tableId}
          >
            <input
              type="checkbox"
              data-table-pick={f.tableId}
              checked={pickedIds.includes(f.tableId)}
              onChange={() => toggleTable(f.tableId)}
            />
            <span className="flex flex-col">
              <span>{strings.t(M.tableN, { index: i + 1 })}</span>
              <span
                style={{ color: "var(--pg-muted-fg)" }}
                data-table-rows={`${f.headerRows}/${f.bodyRows}/${f.footerRows}`}
              >
                {strings.t(M.rows, {
                  header: f.headerRows,
                  body: f.bodyRows,
                  footer: f.footerRows,
                })}
                {" · "}
                {strings.t(M.current, {
                  style: f.tableStyle
                    ? (names.get(f.tableStyle) ?? displayName(f.tableStyle))
                    : strings.t(M.none),
                })}
              </span>
            </span>
          </label>
        );
      })}
      {picked.length === 0 ? (
        <div style={{ color: "var(--pg-muted-fg)" }}>
          {strings.t(M.pickTable)}
        </div>
      ) : null}
      <details data-table-exceptions={exceptions.length}>
        <summary>
          {strings.t(M.exceptions, { count: exceptions.length })}
        </summary>
        {exceptions.map((e) => (
          <label
            key={e.key}
            className="flex items-center gap-2"
            data-table-exception={e.key}
          >
            <input
              type="checkbox"
              data-table-exception-keep={e.key}
              aria-label={strings.t(M.keep)}
              checked={!cleared.includes(e.key)}
              onChange={() =>
                setCleared(
                  cleared.includes(e.key)
                    ? cleared.filter((k) => k !== e.key)
                    : [...cleared, e.key],
                )
              }
            />
            <span>
              {strings.t(M.exception, {
                table: strings.t(M.tableN, { index: e.table }),
                cell: cellName(e.row, e.column),
                what: e.overrides.join(", "),
              })}
            </span>
          </label>
        ))}
      </details>
      <button
        type="button"
        data-cockpit-action="table-style-apply"
        disabled={picked.length === 0}
        onClick={apply}
        className="self-start rounded-[4px] border border-input px-2 py-0.5 disabled:opacity-55"
      >
        {strings.t(M.apply, { count: picked.length })}
      </button>
    </section>
  );
}
