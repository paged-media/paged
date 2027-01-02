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

// What the session keeps in memory of each open document, so that a document
// come back to is as it was left: its engine with the undo steps of the
// workbook, which no part stores, and what the object model and the
// placement records know of it. A document opened from a file starts from
// its parts.

import type { GridSelection, LoweredContent } from "../../sheet-host-model/src";

import type { SheetEngine } from "./engine";

/** One journaled FORMAT change (Wave 9): its two directions against the
 *  engine, captured from the engine's own reads around the change. */
export interface FormatStep {
  undo(engine: SheetEngine): void;
  redo(engine: SheetEngine): void;
  /** Undo this step AFTER the cell writes of its batch (a typed entry's
   *  format: the prior input is re-typed first, then the prior style is put
   *  back over whatever that re-typing implied). Default: before them. */
  undoAfterCells?: boolean;
  /** Redo this step BEFORE the cell writes of its batch (a sort's styles and
   *  texts: an input is read in the format of its cell, and says what becomes
   *  of the text beside it). Default: after them. */
  redoBeforeCells?: boolean;
  /** What a step that keeps whole workbooks holds (workbook-steps.ts). */
  readonly bytes?: number;
}

/** One entry of the in-session undo journal. */
export interface JournalEntry {
  sheet: number;
  row: number;
  col: number;
  prev: string;
  next: string;
  batch?: number;
  /** The workbook content version right after this entry committed —
   *  what a placed frame's binding carries once the edit is refreshed
   *  onto the page (the document-undo follower keys on it). */
  rev?: number;
  /** A format step (no cell input changes; `row`/`col` are its anchor). */
  fmt?: FormatStep;
}

/** A workbook set aside with its document. It serves the document again only
 *  while the document's part still has `bytes`. */
export interface WorkbookAside {
  /** The bytes the document's workbook part had when it was left. */
  bytes: Uint8Array;
  /** Edits its last save did not take. */
  unsaved: boolean;
  engine: SheetEngine;
  shown: {
    fileName: string | null;
    activeSheet: number | null;
    selectedRange: string | null;
    gridSelection: GridSelection | null;
  };
  journal: JournalEntry[];
  cursor: number;
  chartSlotsTracked: boolean;
  hadFilterViews: boolean;
  /** The object model's (`ModelKeeper.leave`). */
  model: unknown;
}

export interface DocumentMemory {
  workbook: WorkbookAside | null;
  /** Hashes whose placement record the document holds (read back or
   *  written). */
  keptRecords: Set<string>;
  /** Hashes whose record this session wrote (it may drop them again). */
  ownRecords: Set<string>;
  /** What tables of a workbook since replaced showed then: they are still on
   *  the page, and an undo or a later session finds them by it. */
  leftContents: Map<string, LoweredContent>;
}

export const documentMemory = (): DocumentMemory => ({
  workbook: null,
  keptRecords: new Set(),
  ownRecords: new Set(),
  leftContents: new Map(),
});
