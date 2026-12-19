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

// Where the open workbook's cells come from, and what a write does there
// (Direct Layout 31.03): a file opened into the session, a snapshot of a
// published dataset (kept until the author updates it), a live dataset
// (re-pulled on every revision), or a table of the document's data — a
// source table takes edits back, a query result is read only. The panels
// (Workbook, Grid, Datasets) say it the same way.

import type { SnapshotBase } from "./engine-snapshot";
import type { SessionState } from "./session";
import type { DatasetLink } from "./workbook-part";

export type SourceRelationship =
  | { kind: "none" }
  | { kind: "file"; name: string }
  | { kind: "snapshot"; name: string; revision: string; stale: boolean }
  | { kind: "live"; name: string; revision: string }
  | { kind: "table"; name: string; revision: string; writable: boolean };

/** The relationship of the session's workbook to its source. */
export function sourceRelationship(st: SessionState): SourceRelationship {
  const ds = st.dataSource;
  if (!ds)
    return st.fileName ? { kind: "file", name: st.fileName } : { kind: "none" };
  if (ds.kind === "table")
    return {
      kind: "table",
      name: ds.providerId,
      revision: ds.revision,
      writable: ds.writable !== false,
    };
  if (ds.live === false)
    return {
      kind: "snapshot",
      name: ds.providerId,
      revision: ds.revision,
      stale: ds.stale,
    };
  return { kind: "live", name: ds.providerId, revision: ds.revision };
}

/** A read-only source: a query result of the document's data. Its cells
 *  take no edit (the grid's editors are off, the session refuses a write);
 *  the author changes its source tables instead. */
export function isReadOnlySource(ds: SessionState["dataSource"]): boolean {
  return ds?.kind === "table" && ds.writable === false;
}

/** Sheet ADR 535 — the relationship as it is stored with the workbook
 *  (null: no source to keep). A snapshot keeps its comparison base, so a
 *  newer revision is still reviewed against it after a reload. */
export function storedLink(
  ds: SessionState["dataSource"],
  base: SnapshotBase | null,
  extent: { rows: number; cols: number } | null,
  table: { fields: string[] } | null,
): DatasetLink | null {
  if (!ds) return null;
  return {
    providerId: ds.providerId,
    revision: ds.revision,
    live: ds.live !== false,
    ...(ds.kind === "table"
      ? {
          kind: "table" as const,
          writable: ds.writable !== false,
          fields: table?.fields ?? [],
        }
      : {}),
    ...(extent ? { extent } : {}),
    ...(base && ds.live === false ? { base } : {}),
  };
}
