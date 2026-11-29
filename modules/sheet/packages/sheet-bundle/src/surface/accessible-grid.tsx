// The frame surface's accessible grid. The cells are painted on a canvas,
// which a screen reader cannot read, so the cells the window shows are also
// written out as an ARIA grid (the WAI-ARIA Authoring Practices grid
// pattern): one row per shown sheet row with its row header, a header row
// of column letters, one gridcell per shown cell with the text the engine
// formatted, and the indices of the whole sheet on every row and cell, so
// "row 14, column C" is the cell's real place. The grid is visually hidden;
// the canvas stays the picture.
//
// Focus never moves into the grid: it stays in the cell editor, the text
// field that takes typing and input methods. That field controls the grid
// (`aria-controls`) and names the active cell with `aria-activedescendant`,
// which ARIA allows on a textbox for the descendants of the element it
// controls; a screen reader announces each cell as the selection moves,
// with its row and column headers. While an edit is open the field drops
// the active descendant, so the text being typed is what is read.

import type { CSSProperties } from "react";

import {
  MAX_COL,
  MAX_ROW,
  colAt,
  columnLetters,
  fillOnce,
  rowAt,
  type GridScene,
  type GridSelection,
} from "../../../sheet-host-model/src";

/** One shown cell of the accessible grid. */
export interface AccessibleCell {
  col: number;
  id: string;
  text: string;
  selected: boolean;
}

/** One shown sheet row of the accessible grid. */
export interface AccessibleRow {
  row: number;
  cells: AccessibleCell[];
}

/** The accessible grid of a window: the shown columns, the shown rows and
 *  the id of the active cell's gridcell (null when it is not shown). */
export interface AccessibleGridModel {
  cols: number[];
  rows: AccessibleRow[];
  activeId: string | null;
}

/** At most this many rows and columns are written out; a larger window
 *  (full screen at a small zoom) keeps the band around the active cell. */
export const ACCESSIBLE_MAX_ROWS = 100;
export const ACCESSIBLE_MAX_COLS = 50;

/** The id of the gridcell of `(row, col)` in the grid `gridId`. */
export function accessibleCellId(
  gridId: string,
  row: number,
  col: number,
): string {
  return `${gridId}-r${row}-c${col}`;
}

/** At most `max` entries of `list`, centred on index `at` when cut. */
function bandAround(list: number[], at: number, max: number): number[] {
  if (list.length <= max) return list;
  const start = Math.max(
    0,
    Math.min(list.length - max, Math.max(0, at) - Math.floor(max / 2)),
  );
  return list.slice(start, start + max);
}

const inside = (areas: GridSelection[], row: number, col: number) =>
  areas.some(
    (a) =>
      row >= a.anchorRow &&
      row < a.anchorRow + a.rows &&
      col >= a.anchorCol &&
      col < a.anchorCol + a.cols,
  );

/** The accessible grid of `scene`: the shown tracks, each cell's shown text
 *  (a merged area's text on its first shown cell), the selected cells (the
 *  session's areas, else the scene's selection) and the active cell. */
export function accessibleGridOf(
  scene: GridScene,
  gridId: string,
  active: { row: number; col: number } | null,
  areas: GridSelection[],
): AccessibleGridModel {
  const vp = scene.viewport;
  const shownRows = Array.from({ length: vp.rows }, (_, i) => rowAt(vp, i));
  const shownCols = Array.from({ length: vp.cols }, (_, i) => colAt(vp, i));
  const rows = bandAround(
    shownRows,
    active ? shownRows.indexOf(active.row) : 0,
    ACCESSIBLE_MAX_ROWS,
  );
  const cols = bandAround(
    shownCols,
    active ? shownCols.indexOf(active.col) : 0,
    ACCESSIBLE_MAX_COLS,
  );
  const text = new Map<string, string>();
  for (const c of scene.cells)
    text.set(`${c.row},${c.col}`, fillOnce(c.text, c.fill));
  for (const m of scene.merges ?? []) {
    const r = rows.find((x) => x >= m.row && x < m.row + m.rowSpan);
    const c = cols.find((x) => x >= m.col && x < m.col + m.colSpan);
    if (r !== undefined && c !== undefined)
      text.set(`${r},${c}`, fillOnce(m.text, m.fill));
  }
  const selected =
    areas.length > 0 ? areas : scene.selection ? [scene.selection] : [];
  const shown =
    active !== null && rows.includes(active.row) && cols.includes(active.col);
  return {
    cols,
    rows: rows.map((row) => ({
      row,
      cells: cols.map((col) => ({
        col,
        id: accessibleCellId(gridId, row, col),
        text: text.get(`${row},${col}`) ?? "",
        selected: inside(selected, row, col),
      })),
    })),
    activeId: shown ? accessibleCellId(gridId, active.row, active.col) : null,
  };
}

/** Read by assistive technology, not drawn (the canvas is the picture). */
const VISUALLY_HIDDEN: CSSProperties = {
  position: "absolute",
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  border: 0,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
  pointerEvents: "none",
};

/** The grid as ARIA. Row and column indices are the sheet's, counted from
 *  1 with the header row and the row-header column first, so the counts are
 *  the whole sheet's plus one. */
export function AccessibleGrid({
  id,
  label,
  model,
}: {
  id: string;
  label: string;
  model: AccessibleGridModel;
}) {
  return (
    <div
      id={id}
      role="grid"
      aria-label={label}
      aria-rowcount={MAX_ROW + 2}
      aria-colcount={MAX_COL + 2}
      aria-multiselectable="true"
      data-testid="sheet-accessible-grid"
      style={VISUALLY_HIDDEN}
    >
      <div role="row" aria-rowindex={1}>
        {model.cols.map((col) => (
          <div key={col} role="columnheader" aria-colindex={col + 2}>
            {columnLetters(col)}
          </div>
        ))}
      </div>
      {model.rows.map((r) => (
        <div key={r.row} role="row" aria-rowindex={r.row + 2}>
          <div role="rowheader" aria-colindex={1}>
            {r.row + 1}
          </div>
          {r.cells.map((cell) => (
            <div
              key={cell.col}
              id={cell.id}
              role="gridcell"
              aria-colindex={cell.col + 2}
              aria-selected={cell.selected}
            >
              {cell.text}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
