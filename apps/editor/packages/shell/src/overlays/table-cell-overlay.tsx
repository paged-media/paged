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

// W3.A2 — selected table cell outline.
//
// Draws a single outline around the currently-selected table cell (the
// `TableSelectionContext` cell, set by the canvas hit handler from
// `HitResult.tableContext`). Uses the design-system SELECTION colour
// (magenta, `--overlay-selection`) — the DTP "this is selected" cue,
// same token the selection chrome uses, distinct from the violet guide
// cue. Camera-constant stroke (`vectorEffect=non-scaling-stroke`) so the
// outline stays a hairline at any zoom.
//
// The outline rect prefers the precise per-cell AABB
// (`cell.cellRect`, resolved via `elementGeometry(cellElementId)` at
// selection time — Aftercare-C: the engine now resolves per-cell
// geometry for a TableCell ElementId, so this is the live path) and
// falls back to the containing table-frame AABB (`cell.frameBounds`)
// only when geometry resolution hasn't landed yet. Both are page-local
// pt `[top, left, bottom, right]`, shifted by the page origin at draw
// time — same convention as the guide overlay.
//
// A cell RANGE (Direct Layout 09.22) is outlined whole, around its cells'
// rects once the engine has resolved them (`rangeRects`), and the edges a
// bar control is about to change (`edgePreview`) are drawn over it in the
// same colour, heavier, before anything is written.

import type { OverlayContribution, OverlayProps } from "../registries/overlay";
import {
  cellRangeOf,
  useOptionalTableSelection,
  type CellEdge,
  type CellRect,
} from "../state/table-selection-context";

/** The union of `rects`, `[t,l,b,r]`. */
function unionOf(
  rects: readonly CellRect[],
): [number, number, number, number] | null {
  if (rects.length === 0) return null;
  return [
    Math.min(...rects.map((r) => r.rect[0])),
    Math.min(...rects.map((r) => r.rect[1])),
    Math.max(...rects.map((r) => r.rect[2])),
    Math.max(...rects.map((r) => r.rect[3])),
  ];
}

/** An edge of a cell as a segment `[x1, y1, x2, y2]`, page-local. */
function segmentOf(
  edge: CellEdge,
  rects: readonly CellRect[],
): [number, number, number, number] | null {
  const at = rects.find((r) => r.row === edge.row && r.col === edge.col);
  if (!at) return null;
  const [t, l, b, r] = at.rect;
  switch (edge.side) {
    case "Top":
      return [l, t, r, t];
    case "Bottom":
      return [l, b, r, b];
    case "Left":
      return [l, t, l, b];
    case "Right":
      return [r, t, r, b];
  }
}

function TableCellOverlayRender(props: OverlayProps) {
  const ts = useOptionalTableSelection();
  // Selection chrome: the overlay host hides it in a proof
  // (state/editing-aids.ts).
  if (!ts || !ts.cell) return null;

  const cell = ts.cell;
  const pr = props.pageRects.get(cell.pageId);
  if (!pr) return null;

  // A range's cells, or the one cell's own rect.
  const rects: readonly CellRect[] | null =
    cell.rangeRects ??
    (cell.cellRect && !cell.focus
      ? [{ row: cell.row, col: cell.col, rect: cell.cellRect }]
      : null);
  const rect =
    (rects ? unionOf(rects) : null) ?? cell.cellRect ?? cell.frameBounds;
  if (!rect) return null;
  const [top, left, bottom, right] = rect;
  const inv = 1 / (props.camera.scale || 1);
  const range = cellRangeOf(cell);
  const preview = ts.edgePreview && rects ? ts.edgePreview : null;

  return (
    <g data-table-cell-overlay-group>
      <rect
        data-table-cell-overlay
        data-cell-row={cell.row}
        data-cell-col={cell.col}
        data-cell-range={`${range.top},${range.left}:${range.bottom},${range.right}`}
        x={pr.x + left}
        y={pr.y + top}
        width={Math.max(0, right - left)}
        height={Math.max(0, bottom - top)}
        fill="none"
        stroke="var(--overlay-selection)"
        strokeWidth={1.5 * inv}
        vectorEffect="non-scaling-stroke"
        pointerEvents="none"
      />
      {preview?.map((edge) => {
        const seg = segmentOf(edge, rects!);
        if (!seg) return null;
        return (
          <line
            key={`${edge.row},${edge.col},${edge.side}`}
            data-cell-edge-preview={`${edge.row},${edge.col},${edge.side}`}
            x1={pr.x + seg[0]}
            y1={pr.y + seg[1]}
            x2={pr.x + seg[2]}
            y2={pr.y + seg[3]}
            stroke="var(--overlay-selection)"
            strokeWidth={3 * inv}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        );
      })}
    </g>
  );
}

export const tableCellOverlayContribution: OverlayContribution = {
  id: "paged.table-cell-overlay",
  render: TableCellOverlayRender,
  // Above page decorations / guides, in the selection-chrome band so
  // the cell outline reads as a selection cue (z 200+).
  z: 210,
};
