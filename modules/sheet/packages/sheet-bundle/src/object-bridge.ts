// The session's door for the object model (ADR 323, `object-model.ts`): the
// engine it writes, the version history it keeps, and the placements its
// writes refresh.

import type { BundleHost } from "@paged-media/plugin-api";

import type { SheetEngine } from "./engine";
import type { SheetVersion } from "./engine-objects";
import type { PlacedChart } from "./lower-chart";
import type { CellRegion } from "./session";
import type { Renumbering } from "./sheet-tabs";

/** The document label the workbook goes on from, and the stored version the
 *  object model holds as loaded (null: none yet, an imported workbook). */
export interface WorkbookBase {
  label: string;
  loaded: string | null;
}

/** What the object model knows of the document's workbook, kept with it. */
export interface ModelKeeper {
  /** What the workbook goes on from now: stored beside its bytes. */
  base(): WorkbookBase | null;
  /** The document is left; answers what {@link open} takes back. */
  leave(): unknown;
  /** Another document is open, or its workbook was restored: from `base`,
   *  with `kept` where it is the one {@link leave} answered for. */
  open(base: WorkbookBase | null, kept: unknown): void;
  /** Load the version the document's label names, unless the workbook goes
   *  on from it. Never rejects. */
  follow(): Promise<void>;
}

export interface ObjectBridge {
  /** The host, its document doors on the document the workbook belongs to
   *  (`holdDocument`). */
  readonly host: BundleHost;
  /** Work in that document: the session stays in it until `work` ended. */
  run<T>(work: Promise<T>): Promise<T>;
  /** In a workbook that is a document of its own: make a change as one step
   *  of its undo journal (sheet ADR 545). A change that throws halfway
   *  leaves the workbook as it was. Null for a document's workbook, whose
   *  writes are versions the document keeps. */
  readonly ownStep: (<T>(change: (engine: SheetEngine) => T) => T) | null;
  /** The object model's part of what is kept with the document. */
  keep(model: ModelKeeper): void;
  engine(): SheetEngine | null;
  /** Bumps whenever the workbook is REPLACED (import, blank, CSV, dataset,
   *  document switch) — a version history belongs to one workbook. */
  epoch(): number;
  /** After an object-model write: caches dropped, the cache part re-saved
   *  (debounced), listeners told, and the placements refreshed — a debounce
   *  later, or, `stepped`, once the write's commit hands its undo step to
   *  {@link refreshInStep}. */
  afterWrite(regions: readonly CellRegion[] | null, stepped?: boolean): void;
  /** Tell the listeners what changed: cells, or anything (null). */
  repaint(regions: readonly CellRegion[] | null): void;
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
  loadVersion(version: SheetVersion): boolean;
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
  /** Plan G4 — track again the placed charts the page carries (after a
   *  document undo or redo, or an open): copies an undo restored refresh
   *  with later edits. Returns how many were added. */
  rediscoverCharts(): Promise<number>;
  /** A sheet was renamed through the object model (`was` its old name):
   *  the refresh re-stamps the bindings that still carry it. */
  sheetRenamed(id: number, was: string): void;
  /** Sheets were moved, copied or deleted through the object model: what
   *  the session keeps by a sheet's id follows. */
  sheetsRenumbered(to: Renumbering): void;
}
