// What a workbook session says of itself: its state, what a change signal
// carried, and the small shapes its verbs take and answer.

import type { GridSelection } from "../../sheet-host-model/src";

import type { SheetEngine } from "./engine";
import type { DocStyleTarget, NamedStyleUsage } from "./engine-docstyles";

/** A session verb's outcome: done, or the reason it was not. */
export type SessionResult = { ok: true } | { ok: false; message: string };

/** Sheet ADR 524 — the workbook's document-style mapping as the panel
 *  shows it. */
export interface DocStylesInfo {
  enabled: boolean;
  entries: Record<string, DocStyleTarget>;
  usage: NamedStyleUsage[];
}

/** How a document paragraph / character style looks (ADR 524 grid parity). */
export interface DocStyleLook {
  family?: string;
  style?: string;
  sizePt?: number;
  /** `#rrggbb`, colour managed. */
  color?: string;
}

/** What a change signal carried (Wave 2) — so a listener that only cares
 *  about some cells can skip the rest. Anything not classified is
 *  `other`, which every listener must treat as "anything may have
 *  changed".
 *
 *  - `selection`: only the grid selection moved.
 *  - `cells`: only the VALUES / inputs of these cells changed (an edit,
 *    paste, sort, replace, undo/redo of those) — no style, sheet or
 *    workbook structure. `regions` bound every written cell. */
export type SessionChange =
  | { kind: "selection" }
  /** The in-frame cell edit opened, changed, committed or was cancelled
   *  (the formula bar and the frame surface's editor follow it). */
  | { kind: "edit" }
  | { kind: "cells"; regions: readonly CellRegion[] }
  | { kind: "other" };

/** A rectangle of cells on one sheet (inclusive bounds). */
export interface CellRegion {
  sheet: number;
  firstRow: number;
  firstCol: number;
  lastRow: number;
  lastCol: number;
}

export const OTHER_CHANGE: SessionChange = { kind: "other" };

/** A tiny synchronous event emitter (one channel: "did the session
 *  state change"). Avoids dragging a dependency for a single signal. */
export class Emitter {
  private listeners = new Set<(change: SessionChange) => void>();
  /** Runs before the listeners on every emit (the session drops its read
   *  caches and renews its state view there, so no listener can read a
   *  stale answer). */
  constructor(private readonly beforeEmit?: (change: SessionChange) => void) {}
  on(listener: (change: SessionChange) => void): { dispose(): void } {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }
  emit(change: SessionChange = OTHER_CHANGE): void {
    this.beforeEmit?.(change);
    for (const l of [...this.listeners]) l(change);
  }
  clear(): void {
    this.listeners.clear();
  }
}

/** Plan G4 — how `lowerSelection` places the range: as a window frame
 *  (`"window"`, the default: the range's own size in sheet tracks), a window
 *  with a box the caller fixes (`"fixed"`, `boxPt` required), or the earlier
 *  fixed range with text-measured widths (`"fit"`); the view's top-left cell
 *  and lock, and the printed headings and gridlines. */
export interface PlaceOptions {
  sizing?: "window" | "fit" | "fixed";
  boxPt?: { widthPt: number; heightPt: number };
  view?: { topLeft?: string; lock?: boolean };
  print?: { headings?: boolean; gridlines?: boolean };
}

/** The session's reactive state — a plain snapshot the panel renders. */
export interface SessionState {
  /** The booted engine, or null before the first successful import. */
  engine: SheetEngine | null;
  /** The imported workbook's file name (display only). */
  fileName: string | null;
  /** The active sheet's wasm id, or null. */
  activeSheet: number | null;
  /** The A1 range the panel will lower. */
  selectedRange: string | null;
  /** Set when boot failed (e.g. the artifact isn't built — S-10). */
  bootError: string | null;
  /** The sheets-mode grid selection rectangle (spec §8.1), or null. The
   *  grid panel sets it on click; [`gridScene`] overlays it on the scene so
   *  the SVG draws the selection chrome (the engine also gets told via
   *  `setGridSelection` so the JOINS-phase wasm can carry it natively). */
  gridSelection: GridSelection | null;
  /** How many tables and charts on the pages show a workbook the document
   *  had before, and could show this one (sheet ADR 543). */
  former: number;
  /** S-15 — when the active workbook was sourced from a governed dataset
   *  (`sourceFromDataset`), the linked provider id + the revision the cells
   *  were seeded from, and whether the provider has since announced a newer
   *  revision (`stale`). Null when the workbook was hand-entered / imported
   *  from XLSX (the snapshot is committed content either way — §1.1 honesty:
   *  no auto-refetch; a refresh is an explicit re-source). */
  dataSource: {
    providerId: string;
    revision: string;
    stale: boolean;
    /** Re-pulled on every provider revision (the default since the
     *  object-model wave); false = the snapshot is kept and only marked
     *  stale. */
    live?: boolean;
    /** `"table"`: a table of the document's data (`data@1`, extensions ADR
     *  343), edited in place — a committed body cell is written back to the
     *  table (`providerId` is the table's name). Absent: a published
     *  dataset (`dataProviders@1`), read only. */
    kind?: "table";
    /** A table's `writable` (a query result is read only, 31.03). */
    writable?: boolean;
  } | null;
  /** Wave 5 — bumps on every Cmd+F / "Find in sheet": the grid panel
   *  focuses its find field when it changes. */
  findRequest: number;
}

/** Which edges `setBorders` draws. */
export type BorderKind =
  "all" | "outline" | "top" | "bottom" | "left" | "right" | "none";

/** A resolved format target (0-based inclusive bounds). */
export interface FormatTarget {
  sheet: number;
  range: string;
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** Session wiring the bundle supplies (all optional). */
export interface SessionOptions {
  /** Cmd+F on the grid: the host side opens the find UI (the grid panel). */
  onFindRequest?: () => void;
  /** A workbook that is not the document's (extensions ADR 1102: a chart's
   *  workbook another bundle hands over): nothing is persisted (no container
   *  part, no blob), the document's changes, saves and comment threads are
   *  not followed. The owner takes the bytes with `saveXlsx`. */
  detached?: boolean;
}
