// The session's door for the object model (ADR 323, `object-model.ts`): the
// engine it writes, the version history it keeps, and the placements its
// writes refresh.

import type { SheetEngine } from "./engine";
import type { PlacedChart } from "./lower-chart";
import type { CellRegion } from "./session";

export interface ObjectBridge {
  engine(): SheetEngine | null;
  /** Bumps whenever the workbook is REPLACED (import, blank, CSV, dataset,
   *  document switch) — a version history belongs to one workbook. */
  epoch(): number;
  /** After an object-model write: caches dropped, the cache part re-saved
   *  (debounced), listeners told, and the placements refreshed — a debounce
   *  later, or, `stepped`, once the write's commit hands its undo step to
   *  {@link refreshInStep}. */
  afterWrite(regions: readonly CellRegion[] | null, stepped?: boolean): void;
  /** Sheet ADR 534 — whether a write's page refresh can join the write's
   *  undo step (the host's `document.mutate.amend@1`). */
  refreshJoins(): boolean;
  /** Sheet ADR 534 — refresh the placements NOW, into the undo step
   *  `appliedSeq` names (the write's own commit): one undo then reverts the
   *  write and what it changed on the page, one redo replays both. Without a
   *  step (the commit was refused or named none) the refresh is scheduled as
   *  after any edit. Answers the step's number afterwards; never rejects. */
  refreshInStep(appliedSeq: number | undefined): Promise<number | undefined>;
  /** Swap in a stored version's bytes (document undo/redo, or the version
   *  the open document's label names). Placements are KEPT and NOT
   *  refreshed: the document's own history already restored the page. */
  loadVersion(bytes: Uint8Array, name: string): boolean;
  /** Rename the workbook (its display / file name). */
  setName(name: string): void;
  /** The text frames the workbook is placed in (sync; most recent last). */
  hostFrames(): string[];
  /** Re-read the document's sheet-bound frames when none are known. */
  discoverHostFrames(): Promise<string[]>;
  /** Plan G4 — stop tracking this session's placements of chart `index`
   *  (it is being deleted) and hand them over: the caller removes their
   *  page elements in its own write. */
  takeChartPlacements(index: number): PlacedChart[];
  /** Plan G4 — re-open the chart slots a stored version's bytes no longer
   *  carry (right after `loadVersion`, before its chart ops replay). */
  restoreChartSlots(slots: readonly number[]): void;
  /** Plan G4 — track again the placed charts the page carries (after a
   *  document undo or redo, or an open): copies an undo restored refresh
   *  with later edits. Returns how many were added. */
  rediscoverCharts(): Promise<number>;
  /** A sheet was renamed through the object model (`was` its old name):
   *  the refresh re-stamps the bindings that still carry it. */
  sheetRenamed(id: number, was: string): void;
}
