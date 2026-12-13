/*
 * This file is part of paged (https://paged.media).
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

// The data door's values (`data@1`, extensions ADR 343): what a table is, a
// window of its rows, an edit of them, a record named by its key (extensions
// ADR 1113), a binding and its status, a placement, an issue, the pipeline's
// steps and the asset columns. The door itself is `DataService` and
// `DataSurface` in host.ts.

import type { ProviderSchema } from "./data-providers.js";
import type { ActionStep } from "./host.js";

/** One table of the document's data: an imported source or a query. */
export interface DataTableInfo {
  name: string;
  kind: "source" | "query";
  schema: ProviderSchema;
  rowCount: number;
  /** An opaque content etag; it changes whenever the rows do. */
  revision: string;
  /** Whether `write` accepts edits to it (a source table, not a query). */
  writable: boolean;
  /** The fields a query's records are named by, when one is declared
   *  (engine ADR 1381). A service that names them takes a record by its key
   *  in `placeRecord`, and a record placed so follows its key through the
   *  data's updates. */
  key?: readonly string[];
  /** What the query is a view of, when it is one (`saveView`). */
  view?: DataView;
}

/** A record named by its key: each key field's value (`{ sku: "P-101" }`),
 *  for a table whose `key` names those fields. */
export interface DataRecordRef {
  key: Readonly<Record<string, string | number | boolean>>;
}

/** A view of a query or table (extensions ADR 1113, data ADR 568): the
 *  records its filter admits, in its sort's order, or the selected records,
 *  by key, in the order given. Saved as a query (`saveView`), it is what a
 *  table, a flow or a production run over that query reads, on every
 *  surface. */
export interface DataView {
  /** The query or table it reads. */
  base: string;
  filter?: readonly DataViewFilter[];
  /** Whether every condition must hold (the default) or any. */
  match?: "all" | "any";
  sort?: readonly { field: string; desc: boolean }[];
  keys?: readonly DataRecordRef["key"][];
}

/** One condition of a view: a field compared with a value as typed (a
 *  number when it reads as one), or tested for being blank. */
export interface DataViewFilter {
  field: string;
  op: "=" | "<>" | "<" | "<=" | ">" | ">=" | "contains" | "blank" | "notBlank";
  value: string;
}

/** A window of a table's rows (`offset` from 0, at most `limit`). */
export interface DataRange {
  offset?: number;
  limit?: number;
}

/** One edit of a table's rows. `row` is the 0-based row of the table as
 *  `records` returned it at the revision the edit was made against. */
export type DataRowEdit =
  | { op: "set"; row: number; field: string; value: unknown }
  | { op: "insert"; values: Readonly<Record<string, unknown>> }
  | { op: "delete"; row: number };

/** What a write left behind. */
export interface DataWriteResult {
  revision: string;
  rowCount: number;
}

/** A binding of one object property to data: `target` is an address or a
 *  selector (ADR 131), `path` a property path of it (ADR 132), `expr` an
 *  expression of the binding language over `query`'s fields. */
export interface DataBindingSpec {
  target: string;
  path: string;
  query: string;
  expr: string;
}

/** A defined binding. */
export interface DataBindingInfo extends DataBindingSpec {
  id: string;
}

/** A table whose rows changed. */
export interface DataChange {
  table: string;
  revision: string;
}

/** A possible mistake in the content the data placed. */
export interface DataIssue {
  kind:
    | "overset"
    | "missingAsset"
    | "lowResolution"
    | "emptyValue"
    | "error"
    | "unplacedRecords";
  severity: "error" | "warning" | "info";
  /** Said for the user, with what to do about it. */
  message: string;
  /** The binding the content comes from. */
  binding?: string;
  /** The page item it is in (ADR 131 address). */
  address?: string;
  /** The record it shows. */
  record?: number;
}

/** One step of the data's pipeline. */
export interface DataPipelineStep {
  /** The table the step yields. */
  id: string;
  kind: "source" | "query" | "transform";
  /** The tables it reads (none for a source). */
  inputs: readonly string[];
  /** A query's SQL. */
  sql?: string;
  /** A transform's source: `(tables, params) => rows`. */
  source?: string;
  params?: Readonly<Record<string, unknown>>;
  /** Its rows at the last refresh. */
  rowCount?: number;
  /** Why it did not run. */
  error?: string;
}

/** A transform (data ADR 562): JavaScript over tables, giving a table. */
export interface DataTransformDef {
  id: string;
  inputs: readonly string[];
  source: string;
  params?: Readonly<Record<string, unknown>>;
}

/** What an asset column does with its pictures. */
export interface DataAssetColumnDef {
  /** The actions each picture goes through (`actions@1` ids). */
  chain?: readonly ActionStep[];
  /** What a relative reference is resolved against. */
  base?: string;
}

/** An asset column of a query. */
export interface DataAssetColumn extends DataAssetColumnDef {
  query: string;
  field: string;
}

/** A query's records against what was last placed, by record index. */
export interface DataRecordStatus {
  query: string;
  /** Records new in the data. */
  added: readonly number[];
  /** Records whose values changed. */
  changed: readonly number[];
  /** How many placed records are gone from the data. */
  removed: number;
  /** Records whose content is in the document. */
  placed: readonly number[];
}

/** What a placed field became. */
export interface DataPlaced {
  binding: string;
  kind: string;
}

/** One placed instance of a binding: the page item its content lands in. */
export interface DataPlacement {
  /** The binding's id (`DataBindingStatus.id`). */
  binding: string;
  /** The ADR 131 address of the placed page item (`rectangle:u12`,
   *  `textFrame:u3`). */
  address: string;
  status: DataBindingStatus["status"];
  /** The record it shows, for a binding placed once per record. */
  record?: number;
}

/** A binding and its sync state: `linked` (placed and in step with the
 *  data), `stale` (the data changed since it was placed), `pinned` or
 *  `overridden` (kept as it is on purpose), `error`, `unresolved` (not
 *  resolved yet). */
export interface DataBindingStatus {
  id: string;
  kind: string;
  query?: string;
  /** The fields its expressions read. */
  fields: readonly string[];
  status: "linked" | "stale" | "pinned" | "overridden" | "error" | "unresolved";
  message?: string;
}

/** What an expression gives at a record. */
export interface DataEvaluation {
  /** As a field shows it. */
  display: string;
  /** As JSON (`null` when it has none or failed). */
  value: unknown;
  /** The parse or evaluation error. */
  error?: string;
}
