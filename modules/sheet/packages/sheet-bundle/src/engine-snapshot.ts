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

// The engine doors of dataset snapshots (sheet ADR 535): the comparison
// base a snapshot of a published dataset keeps with the document, and the
// typed three-way comparison (base, the cells now, the incoming revision) a
// newer revision is reviewed with. The Rust engine decides everything
// (sheet-js `snapshot.rs`); the camelCase facade below is spread into
// `wrapEngine`'s. Optional on the facade, so a test fake or an older
// artifact without them stays a valid engine.

import type { ProviderRecordSet } from "@paged-media/plugin-api";

/** What a snapshot was seeded from, as the engine hands it: the provider's
 *  records, typed, and the cells the seed left. Plain data, stored with the
 *  document and handed back unread. */
export interface SnapshotBase {
  records: unknown;
  seeded: unknown[][];
}

/** A local edit the incoming revision would replace. */
export interface SnapshotOverlap {
  /** The record's key, as it displays. */
  key: string;
  field: string;
  /** The cell (sheet 0, 0-based). */
  row: number;
  col: number;
  /** The cell's input now, and the incoming value as the seed writes it. */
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

export interface SheetEngineSnapshot {
  /** The comparison base of a snapshot just seeded on `sheet` from
   *  `records` (row 0 the field names, record r on row r + 1). */
  snapshotBase?(sheet: number, records: ProviderRecordSet): SnapshotBase;
  /** Compare `base`, the cells of `sheet` now and `incoming`, matched by
   *  `key` (the first field when absent), every value typed. */
  diffSnapshot?(
    sheet: number,
    base: SnapshotBase,
    incoming: ProviderRecordSet,
    key?: string,
  ): SnapshotDiff;
}

export interface SheetWasmEngineSnapshot {
  snapshot_base?(sheet: number, records: unknown): unknown;
  diff_snapshot?(
    sheet: number,
    base: unknown,
    incoming: unknown,
    key?: string,
  ): unknown;
}

type Need = <K extends keyof SheetWasmEngineSnapshot>(
  k: K,
) => (...a: unknown[]) => unknown;

/** The snapshot facade over a booted wasm engine. `need` throws a "rebuild
 *  the wasm" error for a door the loaded artifact predates. */
export function wrapSnapshot(need: Need): Required<SheetEngineSnapshot> {
  return {
    snapshotBase: (sheet, records) =>
      need("snapshot_base")(sheet, records) as SnapshotBase,
    diffSnapshot: (sheet, base, incoming, key) =>
      need("diff_snapshot")(sheet, base, incoming, key) as SnapshotDiff,
  };
}
