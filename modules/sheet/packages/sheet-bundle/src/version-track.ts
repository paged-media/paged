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

// Which stored version of the workbook the object model holds
// (object-model.ts), and which label of the document the workbook goes on
// from. An edit in the grid moves the workbook on and leaves the label where
// it is: a workbook restored with its document is loaded from the version
// its label names only when the label moved without it.

import type { WorkbookBase } from "./object-bridge";
import type { ChartOp } from "./version-commit";

export interface VersionTrack {
  /** The version the engine holds now (null = not yet tracked). */
  loadedHash: string | null;
  /** The version "no label" stands for (the state before the first write). */
  baselineHash: string | null;
  chartOps: ChartOp[];
  /** A workbook replaced by another starts its version history anew. */
  sync(): void;
  /** The version to load for the document's label `label`, read now: null
   *  when the workbook is there already. `force`: load it all the same. */
  toLoad(label: string | null, force: boolean): string | null;
  /** Version `hash` is in the engine. */
  loaded(hash: string): void;
  /** What the workbook goes on from. Null: a document without a label. */
  base(): WorkbookBase | null;
  /** The document is left: what {@link open} takes back. */
  leave(): unknown;
  /** The workbook of the document that is open now goes on from `base`;
   *  `kept`: what {@link leave} answered, where the document was left with
   *  the same workbook. */
  open(base: WorkbookBase | null, kept: unknown): void;
}

export function trackVersions(epoch: () => number): VersionTrack {
  let seen = epoch();
  /** The document's label, as last read. */
  let label: string | null = null;
  /** The label the restored workbook goes on from. */
  let passed: string | null = null;
  const at: VersionTrack = {
    loadedHash: null,
    baselineHash: null,
    chartOps: [],
    sync() {
      const now = epoch();
      if (now === seen) return;
      seen = now;
      // The document keeps its label, whatever workbook it holds.
      label = at.loadedHash ?? label;
      passed = null;
      at.loadedHash = null;
      at.baselineHash = null;
      at.chartOps = [];
    },
    toLoad(read, force) {
      label = read;
      const target = read ?? at.baselineHash;
      const there = target === at.loadedHash || target === passed;
      return there && !force ? null : target;
    },
    loaded(hash) {
      at.loadedHash = hash;
      passed = null;
    },
    base() {
      at.sync();
      const named = at.loadedHash ?? label;
      return named === null ? null : { label: named, loaded: at.loadedHash };
    },
    leave() {
      at.sync();
      const { loadedHash, baselineHash, chartOps } = at;
      return { loadedHash, baselineHash, chartOps };
    },
    open(base, kept) {
      seen = epoch();
      label = passed = base?.label ?? null;
      at.loadedHash = base?.loaded ?? null;
      at.baselineHash = null;
      at.chartOps = [];
      Object.assign(at, kept);
    },
  };
  return at;
}
