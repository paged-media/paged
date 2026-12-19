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
// cell are at hand: the snapshot as it was seeded (`base`, stored with the
// document, sheet ADR 535), the cell now (the author's local edits) and the
// incoming revision. A cell both the author and the provider changed
// OVERLAPS: the update would replace a local edit.
//
// The engine compares (sheet-js `snapshot.rs`): records matched by their
// key field (the first), fields by name, every value typed — a numeric
// field's "4.50" is 4.5, the text "0042" is not the number 42 — and a local
// edit is a cell whose typed content is no longer what the seed left. This
// module only asks the provider and hands the engine the three versions.

import type { BundleHost, ProviderRecordSet } from "@paged-media/plugin-api";

import type {
  SheetEngineSnapshot,
  SnapshotBase,
  SnapshotDiff,
} from "./engine-snapshot";

export type { SnapshotBase } from "./engine-snapshot";

/** The comparison base of a snapshot just seeded on sheet 0, or null when
 *  the engine has no snapshot door (an older artifact, a test fake). */
export function snapshotOf(
  engine: SheetEngineSnapshot,
  records: ProviderRecordSet,
): SnapshotBase | null {
  try {
    return engine.snapshotBase?.(0, records) ?? null;
  } catch {
    return null;
  }
}

export interface SnapshotReview extends SnapshotDiff {
  providerId: string;
  /** The revision the workbook holds, and the one available. */
  fromRevision: string;
  toRevision: string;
}

/** Pull the provider's current revision and compare it with the snapshot.
 *  Null when the provider is gone, holds the snapshot's own revision, or
 *  the engine cannot compare. */
export async function reviewSnapshot(
  host: BundleHost,
  link: { providerId: string; revision: string },
  base: SnapshotBase,
  engine: SheetEngineSnapshot,
): Promise<SnapshotReview | null> {
  if (!host.dataProviders || !engine.diffSnapshot) return null;
  let incoming;
  try {
    incoming = await host.dataProviders.get(link.providerId);
  } catch (err) {
    host.log.warn(`dataset "${link.providerId}": review pull failed`, err);
    return null;
  }
  if (!incoming || incoming.revision === link.revision) return null;
  let diff: SnapshotDiff;
  try {
    diff = engine.diffSnapshot(0, base, incoming.records);
  } catch (err) {
    host.log.warn(`dataset "${link.providerId}": comparison failed`, err);
    return null;
  }
  return {
    providerId: link.providerId,
    fromRevision: link.revision,
    toRevision: incoming.revision,
    ...diff,
  };
}
