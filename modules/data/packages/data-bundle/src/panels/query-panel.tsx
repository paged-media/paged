// The Data query panel (wave 6) — a SQL field with the store's diagnostics, the
// filter / sort / group builders that write SQL into it, and a preview grid of
// the first rows. A query is saved under an id (an engine query, saved with
// the document like every definition); bindings read it by that id.
//
// Every query the panel runs or saves passes the session's guard first (one
// SELECT over imported source tables — query/sql.ts). The preview shows the
// values as a bound field displays them; it ingests nothing and changes no
// binding.
//
// Built from host surfaces + React only; token-layer styling.

import { useState, type CSSProperties, type ReactElement } from "react";
import type { BundleHost } from "@paged-media/plugin-api";

import {
  AGGREGATE_FNS,
  FILTER_OPS,
  buildSql,
  type AggregateFn,
  type FilterOp,
  type QueryAggregate,
  type QueryFilter,
  type QuerySort,
} from "../query/builder";
import type {
  DataSourceSession,
  QueryPreview,
  SqlDiagnostic,
} from "../session";
import { DiagnosticsList } from "./diagnostics";
import { useSessionSnapshot } from "./use-session";
import {
  color,
  FieldSelect,
  FieldTextarea,
  font,
  space,
  status,
} from "@paged-media/panel-kit";
import { t as tActive, useStrings } from "@paged-media/strings";
import { QUERY as M } from "../messages";

/** The filter operators written as words, by message key; the symbols
 *  (=, <, …) read the same in every language. */
const OP_LABEL: Partial<Record<FilterOp, string>> = {
  contains: M.opContains,
  "starts with": M.opStartsWith,
  "is empty": M.opIsEmpty,
  "is not empty": M.opIsNotEmpty,
};

const wrap: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[3],
  padding: space[3],
  fontSize: "12px",
  color: color.fg,
};
const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  alignItems: "center",
  flexWrap: "wrap",
};
const note: CSSProperties = {
  color: color.mutedFg,
  fontSize: "11px",
  lineHeight: 1.5,
};
const mono: CSSProperties = {
  fontFamily: font.mono,
};
const errorStyle: CSSProperties = {
  ...mono,
  color: status.error,
  whiteSpace: "pre-wrap",
};
const cell: CSSProperties = {
  ...mono,
  padding: "2px 6px",
  borderBottom: `1px solid ${color.border}`,
  textAlign: "left",
  whiteSpace: "nowrap",
};

/** How many rows the preview shows. */
export const PREVIEW_ROWS = 50;

/** "Binder (line 2, column 3): message". */
export function describeDiagnostic(d: SqlDiagnostic): string {
  const at =
    d.line !== undefined
      ? (d.column !== undefined
          ? tActive(M.lineColumn, { line: d.line, column: d.column })
          : tActive(M.line, { line: d.line })) + ")"
      : "";
  return `${d.kind}${at}: ${d.message}`;
}

/** How a query's records are named (engine ADR 1381): by the key the user
 *  confirmed from the session's suggestion, else by their position. A
 *  record placed over a query with a key follows it through the data's
 *  updates; one placed by position shows whatever row is there. */
function QueryKey({
  session,
  query,
  keyFields,
  onChange,
}: {
  session: DataSourceSession;
  query: string;
  keyFields: string[] | undefined;
  onChange: () => void;
}): ReactElement {
  const { t } = useStrings();
  const [proposal, setProposal] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  function declare(fields: string[]): void {
    setError(session.setQueryKey(query, fields));
    setProposal(null);
    onChange();
  }
  const refused = error ? (
    <span role="alert" style={errorStyle}>
      {" "}
      {error}
    </span>
  ) : null;
  if (keyFields && keyFields.length > 0)
    return (
      <span data-data-query-key={query}>
        <span style={note}>
          {t(M.recordsNamedBy, { fields: keyFields.join(", ") })}
        </span>{" "}
        <button
          type="button"
          data-data-query-key-forget
          onClick={() => declare([])}
        >
          {t(M.forgetKey)}
        </button>
        {refused}
      </span>
    );
  return (
    <span data-data-query-key={query}>
      <span style={note}>{t(M.recordsByPosition)}</span>{" "}
      {proposal === null ? (
        <button
          type="button"
          data-data-query-key-propose
          onClick={() => setProposal(session.suggestKey(query))}
        >
          {t(M.nameRecords)}
        </button>
      ) : (
        <>
          {proposal.length > 0 ? (
            <button
              type="button"
              data-data-query-key-confirm
              onClick={() => declare(proposal)}
            >
              {t(M.nameRecordsBy, { fields: proposal.join(", ") })}
            </button>
          ) : (
            <span style={note}>{t(M.noUniqueField)}</span>
          )}{" "}
          <button type="button" onClick={() => setProposal(null)}>
            {t(M.cancel)}
          </button>
        </>
      )}
      {refused}
    </span>
  );
}

export function makeQueryPanel(
  _host: BundleHost,
  session: DataSourceSession,
): () => ReactElement {
  // A declaration, so the React Compiler sees the component (it cannot
  // see `return function QueryPanel()`, editor ADR 229).
  function QueryPanel(): ReactElement {
    const [snapshot, refresh] = useSessionSnapshot(session);
    const { t } = useStrings();
    const [queryId, setQueryId] = useState("q");
    const [sql, setSql] = useState("");
    const [source, setSource] = useState("");
    const [columns, setColumns] = useState<{ name: string; type: string }[]>(
      [],
    );
    const [filters, setFilters] = useState<QueryFilter[]>([]);
    const [sort, setSort] = useState<QuerySort[]>([]);
    const [groupBy, setGroupBy] = useState<string[]>([]);
    const [aggregates, setAggregates] = useState<QueryAggregate[]>([]);
    const [preview, setPreview] = useState<QueryPreview | null>(null);
    const [diagnostic, setDiagnostic] = useState<SqlDiagnostic | null>(null);
    const [saved, setSaved] = useState<string | null>(null);

    const chosen = source || snapshot.sources[0] || "";
    // Until SQL is typed, the field shows the source's rows as its
    // placeholder, and that is the query Preview and Save run.
    const defaultSql = chosen ? buildSql({ source: chosen }) : "";
    const runSql = sql.trim() ? sql : defaultSql;
    const names = columns.map((c) => c.name);
    const first = names[0] ?? "";

    async function onPickSource(name: string): Promise<void> {
      setSource(name);
      setFilters([]);
      setSort([]);
      setGroupBy([]);
      setAggregates([]);
      setColumns(await session.describeSource(name));
      refresh();
    }

    function onBuild(): void {
      if (!chosen) return;
      setSql(buildSql({ source: chosen, filters, sort, groupBy, aggregates }));
      setSaved(null);
    }

    async function onPreview(): Promise<void> {
      const p = await session.previewQuery(runSql, PREVIEW_ROWS);
      setPreview(p);
      setDiagnostic(p.diagnostic);
      refresh();
    }

    async function onSave(): Promise<void> {
      const id = queryId.trim();
      if (!id) {
        setDiagnostic({ kind: "Guard", message: t(M.nameFirst) });
        return;
      }
      const d = await session.saveQuery(id, runSql);
      setDiagnostic(d);
      setSaved(d === null ? id : null);
      refresh();
    }

    function onLoad(id: string): void {
      const q = session.listQueries().find((x) => x.id === id);
      if (!q) return;
      setQueryId(q.id);
      setSql(q.sql);
      setSaved(null);
      setDiagnostic(null);
    }

    const setAt = <T,>(list: T[], i: number, patch: Partial<T>): T[] =>
      list.map((x, j) => (j === i ? { ...x, ...patch } : x));

    return (
      <div style={wrap}>
        <div style={row}>
          <label>
            {t(M.source)}{" "}
            <FieldSelect
              data-data-query-source
              value={chosen}
              onChange={(e) => void onPickSource(e.target.value)}
            >
              {snapshot.sources.length === 0 ? (
                <option value="">{t(M.noSources)}</option>
              ) : null}
              {snapshot.sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </FieldSelect>
          </label>
          <button
            type="button"
            data-data-query-columns
            onClick={() => void onPickSource(chosen)}
          >
            {t(M.readColumns)}
          </button>
          {columns.length > 0 ? (
            <span style={note}>
              {t(M.columns, { count: columns.length })}{" "}
              {columns.map((c) => `${c.name} ${c.type}`).join(", ")}
            </span>
          ) : null}
        </div>

        {/* ── builders: they write SQL into the field below ─────────────── */}
        <fieldset
          data-data-query-builders
          style={{ display: "flex", flexDirection: "column", gap: 6 }}
        >
          <legend>{t(M.builders)}</legend>
          {filters.map((f, i) => (
            <div key={`f${i}`} style={row} data-data-query-filter={i}>
              <FieldSelect
                value={f.column}
                onChange={(e) =>
                  setFilters(setAt(filters, i, { column: e.target.value }))
                }
              >
                {names.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </FieldSelect>
              <FieldSelect
                value={f.op}
                onChange={(e) =>
                  setFilters(
                    setAt(filters, i, { op: e.target.value as FilterOp }),
                  )
                }
              >
                {FILTER_OPS.map((op) => (
                  <option key={op} value={op}>
                    {OP_LABEL[op] ? t(OP_LABEL[op]!) : op}
                  </option>
                ))}
              </FieldSelect>
              {f.op === "is empty" || f.op === "is not empty" ? null : (
                <input
                  value={f.value ?? ""}
                  placeholder={t(M.value)}
                  onChange={(e) =>
                    setFilters(setAt(filters, i, { value: e.target.value }))
                  }
                />
              )}
              <button
                type="button"
                onClick={() => setFilters(filters.filter((_, j) => j !== i))}
              >
                {t(M.remove)}
              </button>
            </div>
          ))}
          {sort.map((s, i) => (
            <div key={`s${i}`} style={row} data-data-query-sort={i}>
              {t(M.sortBy)}
              <FieldSelect
                value={s.column}
                onChange={(e) =>
                  setSort(setAt(sort, i, { column: e.target.value }))
                }
              >
                {names.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </FieldSelect>
              <FieldSelect
                value={s.dir}
                onChange={(e) =>
                  setSort(
                    setAt(sort, i, { dir: e.target.value as "asc" | "desc" }),
                  )
                }
              >
                <option value="asc">{t(M.ascending)}</option>
                <option value="desc">{t(M.descending)}</option>
              </FieldSelect>
              <button
                type="button"
                onClick={() => setSort(sort.filter((_, j) => j !== i))}
              >
                {t(M.remove)}
              </button>
            </div>
          ))}
          {groupBy.length > 0 ? (
            <div style={row} data-data-query-group>
              {t(M.groupBy)} <span style={mono}>{groupBy.join(", ")}</span>
              {aggregates.map((a, i) => (
                <span key={`a${i}`} style={row}>
                  <FieldSelect
                    value={a.fn}
                    onChange={(e) =>
                      setAggregates(
                        setAt(aggregates, i, {
                          fn: e.target.value as AggregateFn,
                        }),
                      )
                    }
                  >
                    {AGGREGATE_FNS.map((fn) => (
                      <option key={fn} value={fn}>
                        {fn}
                      </option>
                    ))}
                  </FieldSelect>
                  <FieldSelect
                    value={a.column ?? ""}
                    onChange={(e) =>
                      setAggregates(
                        setAt(aggregates, i, {
                          column: e.target.value || undefined,
                        }),
                      )
                    }
                  >
                    <option value="">{t(M.rows)}</option>
                    {names.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </FieldSelect>
                </span>
              ))}
              <button
                type="button"
                onClick={() =>
                  setAggregates([...aggregates, { fn: "sum", column: first }])
                }
              >
                {t(M.addTotal)}
              </button>
              <button
                type="button"
                onClick={() => {
                  setGroupBy([]);
                  setAggregates([]);
                }}
              >
                {t(M.ungroup)}
              </button>
            </div>
          ) : null}
          <div style={row}>
            <button
              type="button"
              data-data-query-add-filter
              disabled={!first}
              onClick={() =>
                setFilters([...filters, { column: first, op: "=", value: "" }])
              }
            >
              {t(M.addFilter)}
            </button>
            {filters.length > 0 ? (
              <button
                type="button"
                data-data-query-reset-filter
                onClick={() => setFilters([])}
              >
                {t(M.resetFilter)}
              </button>
            ) : null}
            <button
              type="button"
              data-data-query-add-sort
              disabled={!first}
              onClick={() => setSort([...sort, { column: first, dir: "asc" }])}
            >
              {t(M.addSort)}
            </button>
            <FieldSelect
              data-data-query-group-by
              value=""
              disabled={!first}
              onChange={(e) =>
                e.target.value &&
                !groupBy.includes(e.target.value) &&
                setGroupBy([...groupBy, e.target.value])
              }
            >
              <option value="">{t(M.groupByPick)}</option>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </FieldSelect>
            <button
              type="button"
              data-data-query-build
              disabled={!chosen}
              onClick={onBuild}
            >
              {t(M.writeSql)}
            </button>
          </div>
          {!first ? <span style={note}>{t(M.readColumnsFirst)}</span> : null}
        </fieldset>

        {/* ── the SQL field ──────────────────────────────────────────────── */}
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          SQL
          <FieldTextarea
            data-data-query-sql
            rows={6}
            spellCheck={false}
            style={{ ...mono, width: "100%", boxSizing: "border-box" }}
            value={sql}
            placeholder={defaultSql || "SELECT * FROM <source>"}
            onChange={(e) => {
              setSql(e.target.value);
              setSaved(null);
            }}
          />
        </label>
        <div style={row}>
          <button
            type="button"
            data-data-query-preview
            disabled={!runSql.trim()}
            onClick={() => void onPreview()}
          >
            {t(M.preview)}
          </button>
          <label>
            {t(M.queryId)}{" "}
            <input
              data-data-query-id
              style={mono}
              size={10}
              value={queryId}
              onChange={(e) => setQueryId(e.target.value)}
            />
          </label>
          <button
            type="button"
            data-data-query-save
            disabled={!runSql.trim()}
            onClick={() => void onSave()}
          >
            {t(M.saveQuery)}
          </button>
          {saved ? (
            <span style={note} data-data-query-saved>
              {t(M.savedAs, { id: saved })}
            </span>
          ) : null}
        </div>
        {diagnostic ? (
          <div
            role="alert"
            data-data-query-diagnostic={diagnostic.kind}
            style={errorStyle}
          >
            {describeDiagnostic(diagnostic)}
          </div>
        ) : null}

        {/* ── preview grid ───────────────────────────────────────────────── */}
        {preview && !preview.diagnostic ? (
          <div
            data-data-query-grid
            style={{ overflow: "auto", maxHeight: 280 }}
          >
            <span style={note}>
              {t(M.rowsOf, {
                shown: preview.rows.length,
                total: preview.total ?? "?",
              })}
            </span>
            <table style={{ borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {preview.columns.map((c) => (
                    <th key={c.name} style={cell} title={c.type}>
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td
                        key={j}
                        style={{ ...cell, ...(v === null ? note : {}) }}
                      >
                        {v === null ? "NULL" : v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* ── saved queries ──────────────────────────────────────────────── */}
        <div>
          <strong>{t(M.queries)}</strong>
          {snapshot.queries.length === 0 ? (
            <p style={note}>{t(M.noQueries)}</p>
          ) : (
            <ul>
              {snapshot.queries.map((id) => (
                <li key={id}>
                  <button
                    type="button"
                    data-data-query-load={id}
                    onClick={() => onLoad(id)}
                    style={mono}
                  >
                    {id}
                  </button>{" "}
                  <QueryKey
                    session={session}
                    query={id}
                    keyFields={snapshot.keys?.[id]}
                    onChange={refresh}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        <DiagnosticsList
          diagnostics={snapshot.diagnostics}
          sources={["query"]}
          onClear={() => {
            session.clearDiagnostics();
            refresh();
          }}
        />
      </div>
    );
  }
  return QueryPanel;
}
