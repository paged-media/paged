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

// Direct Layout 31.03 — before a workbook snapshot of a published dataset
// takes a newer revision, compare what would change. Three versions of each
// cell are at hand: the snapshot as it was seeded (`base`, kept by the
// session), the cell's input now (the author's local edits) and the
// incoming revision. A cell both the author and the provider changed
// OVERLAPS: the update would replace a local edit.
//
// Records are matched by the first field (the snapshot's key, "SKU"), and
// fields by name. Nothing here reads what a value means (the engine owns
// that): a local edit is a cell whose input is no longer the one the engine
// held right after the seed (read back then, so its own normalisation of
// "0042" or "4.50" is no edit), and an incoming change is a provider value
// that differs from the one seeded (both through `cellToString`, the seed's
// transport).

import type { BundleHost, ProviderRecordSet } from "@paged-media/plugin-api";

import { cellToString } from "./session-helpers";

/** What a snapshot was seeded from, kept to compare an update with: the
 *  provider's records and, per record and field, the input the engine held
 *  right after the seed. */
export interface SnapshotBase {
  records: ProviderRecordSet;
  seeded: string[][];
}

/** Read back the seeded body (sheet 0, rows 1..) of a fresh snapshot. */
export function snapshotOf(
  engine: { getCellInput(sheet: number, row: number, col: number): string },
  records: ProviderRecordSet,
): SnapshotBase {
  const cols = records.schema.fields.length;
  const seeded: string[][] = [];
  for (let r = 0; r < records.rowCount; r++) {
    const row: string[] = [];
    for (let c = 0; c < cols; c++)
      row.push(engine.getCellInput(0, r + 1, c) ?? "");
    seeded.push(row);
  }
  return { records, seeded };
}

/** A local edit the incoming revision would replace. */
export interface SnapshotOverlap {
  /** The record's key (its first field). */
  key: string;
  field: string;
  /** The cell (sheet 0, 0-based). */
  row: number;
  col: number;
  local: string;
  incoming: string;
}

export interface SnapshotDiff {
  keyField: string;
  /** Cells the author changed since the snapshot was taken. */
  localEdits: number;
  /** Cells the incoming revision changes. */
  incomingChanges: number;
  /** Records the incoming revision adds and drops. */
  added: number;
  removed: number;
  overlaps: SnapshotOverlap[];
}

export interface SnapshotReview extends SnapshotDiff {
  providerId: string;
  /** The revision the workbook holds, and the one available. */
  fromRevision: string;
  toRevision: string;
}

/** Record index by key (the first column), first occurrence wins. */
function keyIndex(set: ProviderRecordSet): Map<string, number> {
  const out = new Map<string, number>();
  const keys = set.columns[0] ?? [];
  for (let r = 0; r < set.rowCount; r++) {
    const k = cellToString(keys[r]);
    if (!out.has(k)) out.set(k, r);
  }
  return out;
}

/** Compare the snapshot, the cells now (`localInput(row, col)`, sheet 0,
 *  row 0 the field names) and `incoming`. */
export function diffSnapshot(
  snapshot: SnapshotBase,
  incoming: ProviderRecordSet,
  localInput: (row: number, col: number) => string,
): SnapshotDiff {
  const base = snapshot.records;
  const fields = base.schema.fields.map((f) => f.name);
  const incomingCol = new Map(
    incoming.schema.fields.map((f, i) => [f.name, i] as const),
  );
  const inByKey = keyIndex(incoming);
  const baseByKey = keyIndex(base);
  let localEdits = 0;
  let incomingChanges = 0;
  const overlaps: SnapshotOverlap[] = [];
  for (const [key, r] of baseByKey) {
    const ir = inByKey.get(key);
    for (let c = 0; c < fields.length; c++) {
      const was = cellToString(base.columns[c]?.[r]);
      // The snapshot seeded record r on sheet row r + 1.
      const now = localInput(r + 1, c);
      const ic = incomingCol.get(fields[c]!);
      const next =
        ir === undefined || ic === undefined
          ? was
          : cellToString(incoming.columns[ic]?.[ir]);
      const local = now !== (snapshot.seeded[r]?.[c] ?? was);
      const changed = next !== was;
      if (local) localEdits += 1;
      if (changed) incomingChanges += 1;
      if (local && changed)
        overlaps.push({
          key,
          field: fields[c]!,
          row: r + 1,
          col: c,
          local: now,
          incoming: next,
        });
    }
  }
  let added = 0;
  for (const k of inByKey.keys()) if (!baseByKey.has(k)) added += 1;
  let removed = 0;
  for (const k of baseByKey.keys()) if (!inByKey.has(k)) removed += 1;
  return {
    keyField: fields[0] ?? "",
    localEdits,
    incomingChanges,
    added,
    removed,
    overlaps,
  };
}

/** Pull the provider's current revision and compare it with the snapshot.
 *  Null when the provider is gone or holds the snapshot's own revision. */
export async function reviewSnapshot(
  host: BundleHost,
  link: { providerId: string; revision: string },
  base: SnapshotBase,
  localInput: (row: number, col: number) => string,
): Promise<SnapshotReview | null> {
  if (!host.dataProviders) return null;
  let incoming;
  try {
    incoming = await host.dataProviders.get(link.providerId);
  } catch (err) {
    host.log.warn(`dataset "${link.providerId}": review pull failed`, err);
    return null;
  }
  if (!incoming || incoming.revision === link.revision) return null;
  return {
    providerId: link.providerId,
    fromRevision: link.revision,
    toRevision: incoming.revision,
    ...diffSnapshot(base, incoming.records, localInput),
  };
}
