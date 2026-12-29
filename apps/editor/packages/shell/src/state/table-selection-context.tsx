/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// W3.A2 — table cell selection state (the editor's first table surface).
//
// State store shared between the canvas hit handler (which sets a cell
// selection from `HitResult.tableContext`), the Table panel (which
// reads the selected cell to drive its SetProperty / table-line ops),
// and the cell overlay (which outlines the selected cell). Follows the
// threading / guide-drag context precedent: a small, host-agnostic
// context with an optional accessor so the slim viewer degrades when no
// provider is mounted.
//
// The selection is engine-addressable: `HitResult.tableContext` now
// carries `{ tableId, row, col }`, and the hit's `storyId` is the
// owning story. Together they form the `TableCell` ElementId
// (`{ kind: "tableCell", id: { story_id, table_id, row, col } }`) that
// `setElementProperty` / `applyTableStyle` target and that
// `elementGeometry` resolves to a page-space outline. `pageId` is the
// page the hit landed on (so the overlay draws on the right page);
// `frameBounds` is the containing table frame's page-local AABB, kept
// as the outline fallback when the engine can't yet resolve a precise
// per-cell rect.
//
// Writers: the canvas hit handler (select / clear). Readers: the Table
// panel + the cell overlay.
//
// A CELL RANGE (Direct Layout 09.22). The selection is a rectangle of
// cells: the cell above is its ANCHOR, where it started, and `focus` the
// far corner (Shift-click, Shift+arrows in the canvas). One cell is the
// degenerate range, `focus` absent or the anchor itself, so every reader
// of `row`/`col` keeps addressing the cell it always did. The provider
// resolves the range's cells on the page (`rangeRects`) for the outline
// and holds the edges a control is about to change (`edgePreview`), which
// the overlay draws before anything is written.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type PropsWithChildren,
} from "react";

import {
  changesTheDocument,
  type ElementId,
  type PageId,
} from "@paged-media/client";

import { useOptionalCanvasClient } from "./canvas-client-context";
import {
  documentState,
  useDocumentScope,
  useDocumentState,
} from "./document-state";

/**
 * The selected table cell. `storyId` + `tableId` + `row` + `col`
 * address the cell on the wire; `pageId` is where the overlay draws.
 * `frameBounds` is the containing table-frame AABB in page-local pt
 * (`[top, left, bottom, right]`), used as the overlay outline until /
 * unless a precise per-cell rect is available.
 */
export interface TableCellSelection {
  storyId: string;
  tableId: string;
  row: number;
  col: number;
  pageId: PageId;
  /** Containing table-frame AABB, page-local pt `[t,l,b,r]`. */
  frameBounds: [number, number, number, number] | null;
  /** Precise per-cell AABB in page-space pt `[t,l,b,r]` when the
   *  engine resolved one via `elementGeometry(cellElementId)`; the
   *  overlay prefers this and falls back to `frameBounds`. */
  cellRect?: [number, number, number, number] | null;
  /** The far corner of a cell range (09.22); absent, null or the anchor
   *  itself: the one cell. */
  focus?: CellAt | null;
  /** The range's cells on the page, page-local pt `[t,l,b,r]`, once the
   *  engine has answered; null for one cell or until then. */
  rangeRects?: ReadonlyArray<CellRect> | null;
}

/** A cell by its row and column (0-based). */
export interface CellAt {
  row: number;
  col: number;
}

/** A cell of a range and where it is on the page. */
export interface CellRect extends CellAt {
  rect: [number, number, number, number];
}

/** A rectangle of cells, rows and columns inclusive (0-based). */
export interface CellRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** One side of one cell: what a border control changes. */
export interface CellEdge extends CellAt {
  side: "Top" | "Bottom" | "Left" | "Right";
}

/** The rectangle `cell` spans from its anchor to its focus. */
export function cellRangeOf(
  cell: CellAt & { focus?: CellAt | null },
): CellRange {
  const focus = cell.focus ?? cell;
  return {
    top: Math.min(cell.row, focus.row),
    left: Math.min(cell.col, focus.col),
    bottom: Math.max(cell.row, focus.row),
    right: Math.max(cell.col, focus.col),
  };
}

/** The cells of `range`, in reading order. */
export function cellsOf(range: CellRange): CellAt[] {
  const out: CellAt[] = [];
  for (let row = range.top; row <= range.bottom; row++)
    for (let col = range.left; col <= range.right; col++)
      out.push({ row, col });
  return out;
}

/** Whether the selection is more than one cell. */
export function isCellRange(cell: CellAt & { focus?: CellAt | null }): boolean {
  const r = cellRangeOf(cell);
  return r.bottom > r.top || r.right > r.left;
}

interface TableSelectionContextValue {
  /** The selected cell, or null when no cell is selected. */
  cell: TableCellSelection | null;
  /** Select a table cell (the canvas hit handler, on a table hit). With
   *  `refine`, the call only completes the cell's geometry once the
   *  engine has answered: it applies while that cell is still the
   *  anchor, and a range grown from it in the meantime stays (09.22). */
  selectCell(cell: TableCellSelection, options?: { refine?: boolean }): void;
  /** Drop the cell selection (a non-table hit, an empty click, or a
   *  document load). */
  clearCell(): void;
  /** Make the selection the range from its anchor to `focus` (09.22:
   *  Shift-click, Shift+arrows); the anchor itself collapses it to one
   *  cell. Nothing without a selected cell. */
  extendCell(focus: CellAt): void;
  /** The edges a control would change, drawn before anything is written
   *  (09.22); null when none is previewed. */
  edgePreview: readonly CellEdge[] | null;
  previewEdges(edges: readonly CellEdge[] | null): void;
  /** The `TableCell` ElementId for the current cell, or null. The
   *  Table panel passes this straight into `setElementProperty`
   *  (cell insets / fill / vertical justification / applied styles)
   *  and the overlay into `elementGeometry`. */
  cellElementId: ElementId | null;
}

const Context = createContext<TableSelectionContextValue | null>(null);

/** A cell's page-space AABB `[top, left, bottom, right]` from its
 *  engine geometry (bounds through the item transform): the cell outline,
 *  a range's cells and the table commands' "Select cell" draw the same. */
export function cellAabb(item: {
  bounds: readonly number[];
  itemTransform?: readonly number[] | null;
}): [number, number, number, number] {
  const [top, left, bottom, right] = item.bounds as [
    number,
    number,
    number,
    number,
  ];
  const t = item.itemTransform ?? [1, 0, 0, 1, 0, 0];
  const corners: Array<[number, number]> = [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ].map(([x, y]) => [
    t[0]! * x! + t[2]! * y! + t[4]!,
    t[1]! * x! + t[3]! * y! + t[5]!,
  ]);
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  return [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)];
}

/** Build the wire `TableCell` ElementId from a cell selection. */
export function tableCellElementId(
  cell: Pick<TableCellSelection, "storyId" | "tableId" | "row" | "col">,
): ElementId {
  return {
    kind: "tableCell",
    id: {
      story_id: cell.storyId,
      table_id: cell.tableId,
      row: cell.row,
      col: cell.col,
    },
  };
}

// One of each per open document (editor ADR 1250, row 19).
const CELL = documentState<TableCellSelection | null>("tableCell", () => null);
const EDGES = documentState<readonly CellEdge[] | null>(
  "cellEdgePreview",
  () => null,
);

export function TableSelectionProvider({ children }: PropsWithChildren) {
  const scope = useDocumentScope();
  const [cell, setCell] = useDocumentState(scope, CELL);
  const [edgePreview, setEdgePreview] = useDocumentState(scope, EDGES);
  const client = useOptionalCanvasClient();

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const selectCell = useCallback(
    (next: TableCellSelection, options?: { refine?: boolean }) => {
      if (!options?.refine) {
        setCell(next);
        setEdgePreview(null);
        return;
      }
      setCell((now) =>
        now &&
        now.storyId === next.storyId &&
        now.tableId === next.tableId &&
        now.row === next.row &&
        now.col === next.col
          ? { ...next, focus: now.focus, rangeRects: now.rangeRects }
          : now,
      );
    },
    [setCell, setEdgePreview],
  );
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const clearCell = useCallback(() => {
    setCell(null);
    setEdgePreview(null);
  }, [setCell, setEdgePreview]);
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const extendCell = useCallback(
    (focus: CellAt) => {
      setEdgePreview(null);
      setCell((now) => {
        if (!now) return now;
        const same = focus.row === now.row && focus.col === now.col;
        const was = now.focus ?? now;
        if (focus.row === was.row && focus.col === was.col) return now;
        return {
          ...now,
          focus: same ? null : { row: focus.row, col: focus.col },
          rangeRects: null,
        };
      });
    },
    [setCell, setEdgePreview],
  );

  // A range's cells on the page, for its outline and its edge preview:
  // asked once per range, kept on the selection it was asked for.
  useEffect(() => {
    if (!client || !cell || !isCellRange(cell) || cell.rangeRects) return;
    let live = true;
    const cells = cellsOf(cellRangeOf(cell));
    void client
      .elementGeometry(cells.map((c) => tableCellElementId({ ...cell, ...c })))
      .then((items) => {
        if (!live) return;
        const rects: CellRect[] = [];
        items.forEach((item) => {
          const at = (item.id as { id?: { row?: number; col?: number } }).id;
          if (typeof at?.row !== "number" || typeof at.col !== "number") return;
          rects.push({ row: at.row, col: at.col, rect: cellAabb(item) });
        });
        setCell((now) => (now === cell ? { ...now, rangeRects: rects } : now));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, cell, setCell]);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const cellElementId = useMemo<ElementId | null>(
    () => (cell ? tableCellElementId(cell) : null),
    [cell],
  );

  // PN-209: a cell selection does not outlive its cell. After any change
  // to the document the engine is asked for the cell. A cell it no longer
  // has moves to its nearest neighbour that is left (a deleted row or
  // column, as InDesign moves the insertion point), and with no table left
  // (Delete table, an undo of its insertion) the selection is dropped, so
  // the Table panel and the overlay stop offering it. A range (09.22) is
  // asked for again, and one whose far corner is gone (a merge, a deleted
  // row) becomes its anchor alone.
  useEffect(() => {
    if (!client || !cell || !cellElementId) return;
    let live = true;
    const off = client.subscribe((msg) => {
      if (!changesTheDocument(msg)) return;
      void (async () => {
        const here = await client.elementGeometry([cellElementId]);
        if (!live) return;
        if (here.length > 0) {
          if (!cell.focus) return;
          const far = await client.elementGeometry([
            tableCellElementId({ ...cell, ...cell.focus }),
          ]);
          if (!live) return;
          setCell((now) =>
            now === cell
              ? far.length > 0
                ? { ...now, rangeRects: null }
                : { ...now, focus: null, rangeRects: null }
              : now,
          );
          return;
        }
        const near = [
          [cell.row - 1, cell.col],
          [cell.row, cell.col - 1],
          [cell.row - 1, cell.col - 1],
          [0, 0],
        ].filter(([r, c]) => r! >= 0 && c! >= 0);
        let next: TableCellSelection | null = null;
        for (const [row, col] of near) {
          const moved = {
            ...cell,
            row: row!,
            col: col!,
            cellRect: null,
            focus: null,
            rangeRects: null,
          };
          const g = await client.elementGeometry([tableCellElementId(moved)]);
          if (g.length > 0) {
            next = moved;
            break;
          }
        }
        if (live) setCell((now) => (now === cell ? next : now));
      })().catch(() => {});
    });
    return () => {
      live = false;
      off();
    };
  }, [client, cell, cellElementId, setCell]);

  // eslint-disable-next-line no-restricted-syntax -- its type argument types the value (ADR 229)
  const value = useMemo<TableSelectionContextValue>(
    () => ({
      cell,
      selectCell,
      clearCell,
      cellElementId,
      extendCell,
      edgePreview: cell ? edgePreview : null,
      previewEdges: setEdgePreview,
    }),
    [
      cell,
      selectCell,
      clearCell,
      cellElementId,
      extendCell,
      edgePreview,
      setEdgePreview,
    ],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTableSelection(): TableSelectionContextValue {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useTableSelection called outside TableSelectionProvider");
  }
  return ctx;
}

/** Optional variant — null when no provider is mounted, so a host that
 *  hasn't wired the table surface (e.g. the slim viewer) degrades. */
export function useOptionalTableSelection(): TableSelectionContextValue | null {
  return useContext(Context);
}
