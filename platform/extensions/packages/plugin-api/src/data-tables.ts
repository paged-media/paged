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

// The data door's tables (`data@1`, extensions ADR 343): what a table is, a
// window of its rows, an edit of them, and a record named by its key
// (extensions ADR 1113).

import type { ProviderSchema } from "./host.js";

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
}

/** A record named by its key: each key field's value (`{ sku: "P-101" }`),
 *  for a table whose `key` names those fields. */
export interface DataRecordRef {
  key: Readonly<Record<string, string | number | boolean>>;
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
