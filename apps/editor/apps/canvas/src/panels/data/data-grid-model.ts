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

// The Data panel's model (editor ADR 291): what the grid asks the data
// service for. Sorting and filtering are SQL the service runs (its guard
// checks it, the store answers), so a 100 000-row table is sorted where it
// lives and only the window the grid shows crosses; grouping folds the
// sorted rows the grid has.

/** A sort key: a field, ascending or descending. */
export interface SortKey {
  field: string;
  desc: boolean;
}

export type FilterOp =
  "=" | "<>" | "<" | "<=" | ">" | ">=" | "contains" | "blank" | "notBlank";

export interface FilterRow {
  field: string;
  op: FilterOp;
  value: string;
}

/** A double-quoted SQL identifier. */
export function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** A SQL literal: a number as it is, anything else as a string. */
export function sqlLiteral(v: string): string {
  const t = v.trim();
  if (/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return t;
  return `'${v.replace(/'/g, "''")}'`;
}

function condition(f: FilterRow): string {
  const c = ident(f.field);
  switch (f.op) {
    case "blank":
      return `(${c} IS NULL OR ${c} = '')`;
    case "notBlank":
      return `(${c} IS NOT NULL AND ${c} <> '')`;
    case "contains":
      return `instr(lower(CAST(${c} AS TEXT)), lower(${sqlLiteral(f.value)})) > 0`;
    default:
      return `${c} ${f.op} ${sqlLiteral(f.value)}`;
  }
}

/** The column `gridSql` numbers each record in (with `withRecord`). */
export const RECORD_FIELD = "__record";

function whereSql(filters: readonly FilterRow[], match: "all" | "any"): string {
  const where = filters.filter((f) => f.field !== "");
  return where.length === 0
    ? ""
    : ` WHERE ${where.map(condition).join(match === "all" ? " AND " : " OR ")}`;
}

/** The query that counts what the grid shows: one row, or, grouped by a
 *  field, a row per value (the value, its count) in the order `gridSql`
 *  sorts the values. No record is read into the panel to be counted. */
export function countSql(
  table: string,
  filters: readonly FilterRow[],
  match: "all" | "any",
  group: string | null,
): string {
  const from = `FROM ${ident(table)}${whereSql(filters, match)}`;
  return group === null
    ? `SELECT count(*) AS n ${from}`
    : `SELECT ${ident(group)}, count(*) AS n ${from} GROUP BY ${ident(group)} ORDER BY ${ident(group)}`;
}

/** The query the grid shows: the table, filtered (all or any), sorted.
 *  `withRecord` numbers every row as delivered first (`RECORD_FIELD`, from
 *  0), so a sorted or filtered row still names its record (editor ADR 291's
 *  per-record status). */
export function gridSql(
  table: string,
  filters: readonly FilterRow[],
  match: "all" | "any",
  sort: readonly SortKey[],
  withRecord = false,
): string {
  let sql = withRecord
    ? `SELECT * FROM (SELECT row_number() OVER () - 1 AS ${ident(RECORD_FIELD)}, * FROM ${ident(table)})`
    : `SELECT * FROM ${ident(table)}`;
  sql += whereSql(filters, match);
  if (sort.length > 0)
    sql += ` ORDER BY ${sort.map((s) => `${ident(s.field)}${s.desc ? " DESC" : ""}`).join(", ")}`;
  return sql;
}

/** A record's key: its key fields' values (data ADR 568). */
export type RecordKey = Record<string, string | number | boolean>;

/** A key value as SQL: a text stays text ("021" is not 21). */
function keyLiteral(v: string | number | boolean): string {
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return String(v);
  return `'${v.replace(/'/g, "''")}'`;
}

/** The column `recordAtSql` answers in. */
const AT_FIELD = "__at";

function keyWhere(key: RecordKey): string {
  return Object.entries(key)
    .map(([f, v]) => `${ident(f)} = ${keyLiteral(v)}`)
    .join(" AND ");
}

/** Where the record with `key` stands in what the grid shows (Direct
 *  Layout 22.06): one row, its position from 0 in the grid's filter and
 *  order, or no row when the view does not show it. One cell crosses,
 *  whatever the table's size (the amendment of 2026-12-16). */
export function recordAtSql(
  table: string,
  filters: readonly FilterRow[],
  match: "all" | "any",
  sort: readonly SortKey[],
  key: RecordKey,
): string {
  const order =
    sort.length > 0
      ? `ORDER BY ${sort.map((s) => `${ident(s.field)}${s.desc ? " DESC" : ""}`).join(", ")}`
      : "";
  return `SELECT ${ident(AT_FIELD)} FROM (SELECT row_number() OVER (${order}) - 1 AS ${ident(AT_FIELD)}, * FROM ${ident(table)}${whereSql(filters, match)}) WHERE ${keyWhere(key)}`;
}

/** Counts the table's records with `key`, whatever the grid filters: is a
 *  record the view does not show still in the data? */
export function keyCountSql(table: string, key: RecordKey): string {
  return `SELECT count(*) AS n FROM ${ident(table)} WHERE ${keyWhere(key)}`;
}

/** A header click: toggles the field's direction; with `add` (shift) it
 *  joins the keys as a sub-sort, else it becomes the only key. */
export function nextSort(
  sort: readonly SortKey[],
  field: string,
  add: boolean,
): SortKey[] {
  const at = sort.findIndex((s) => s.field === field);
  if (add) {
    if (at < 0) return [...sort, { field, desc: false }];
    return sort.map((s, i) => (i === at ? { ...s, desc: !s.desc } : s));
  }
  if (at === 0 && sort.length === 1) return [{ field, desc: !sort[0]!.desc }];
  return [{ field, desc: false }];
}

/** A row of the grid: a record, or a group's header. */
export type GridRow =
  | { kind: "record"; index: number }
  | { kind: "group"; value: string; count: number; open: boolean };

/** A group: its value as shown and how many records it holds. */
export interface GridGroup {
  value: string;
  count: number;
}

/** The groups of a grouped `countSql` answer. Two values shown alike (an
 *  empty text beside no value) are one group. */
export function gridGroups(
  values: readonly unknown[],
  counts: readonly unknown[],
): GridGroup[] {
  const out: GridGroup[] = [];
  values.forEach((v, i) => {
    const value = String(v ?? "");
    const count = Number(counts[i] ?? 0);
    const last = out[out.length - 1];
    if (last?.value === value) last.count += count;
    else out.push({ value, count });
  });
  return out;
}

/** The grid's rows by position: only the rows in view are made, so a table
 *  of 100,000 records costs what its groups cost. */
export interface GridRows {
  length: number;
  at(i: number): GridRow | undefined;
}

/** The rows the grid shows: records, or, grouped by a field, each group's
 *  header with its count and, when open, its records (in the sorted order). */
export function gridRows(
  groups: readonly GridGroup[] | null,
  count: number,
  closed: ReadonlySet<string>,
): GridRows {
  if (!groups)
    return {
      length: count,
      at: (i) =>
        i >= 0 && i < count ? { kind: "record", index: i } : undefined,
    };
  // Where each group's header stands, and its first record.
  const heads: number[] = [];
  const firsts: number[] = [];
  let row = 0;
  let record = 0;
  for (const g of groups) {
    heads.push(row);
    firsts.push(record);
    row += 1 + (closed.has(g.value) ? 0 : g.count);
    record += g.count;
  }
  return {
    length: row,
    at(i) {
      if (i < 0 || i >= row) return undefined;
      let lo = 0;
      let hi = heads.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (heads[mid]! <= i) lo = mid;
        else hi = mid - 1;
      }
      const g = groups[lo]!;
      return i === heads[lo]
        ? { kind: "group", ...g, open: !closed.has(g.value) }
        : { kind: "record", index: firsts[lo]! + (i - heads[lo]! - 1) };
    },
  };
}
