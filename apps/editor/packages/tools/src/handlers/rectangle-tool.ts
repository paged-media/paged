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

// Concept 1 (Phase 2) — the Rectangle tool's gesture handler, with
// gridify (W2.7).
//
// Proves the Tool→Operation map end-to-end: a drag on the canvas
// shows a live rubber-band (published through
// `paged.overlaySignals.setToolPreview`, drawn by the tool-preview
// overlay contribution) and emits a single `insertFrame` Mutation on
// pointer-up (invariant 9 — the handler mutates ONLY through
// `paged.client.mutate`, never the model). Both corners are resolved
// against the START page so the frame is correct even if the pointer
// is released over another page or the pasteboard.
//
// Gridify (gestures.md DR-05/DR-06/DR-07): while the drag is ACTIVE,
// the arrow keys split the pending frame into an N×M grid —
// Right/Left = ±columns, Up/Down = ±rows, each clamped to ≥ 1. The
// preview shows the cells inset by the standard gutter
// (GRIDIFY_GUTTER_PT); pointer-up commits ALL cells as ONE `batch`
// Mutation, so the whole grid is a single undo step (DR-05 / INV-1).
// Keys back to 1×1 commit a single plain frame, no residual grid
// metadata (DR-07). Shift constrains each cell toward a square via the
// shared `drawBoundsFor` (the bounds is squared; the cells inherit it —
// DR-06). Arrow keys with no active drag do nothing here, so cursor
// nav is unaffected.
//
// The press itself — its page, its snapping, Space, the size beside the
// pointer — is every drawing tool's (`./draw-press`).
//
// Lifecycle: `onDeactivate("suspend")` (a spring-load — hold Space for
// a momentary Hand) KEEPS the in-flight gesture so it resumes on
// release; `"switch"` cancels it. Escape cancels mid-drag (zero
// mutation).
//
// As the Rectangle FRAME tool (Direct Layout 09.29) the drag keeps the
// frame options' ratio, and each frame it makes carries their fitting
// rule (`./frame-options`), in the same undo step as the insert.

import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
} from "@paged-media/shell";

import type { Mutation } from "@paged-media/client";

import {
  createDrawPress,
  drawnBox,
  sizeOf,
  type DrawSample,
} from "./draw-press";
import { frameFitting, withFrameFitting } from "./frame-options";
import {
  gridCellsFor,
  mutateAndSelect,
  mutateGraphicAndSelect,
  GRIDIFY_GUTTER_PT,
  type Bounds,
  type DrawHandlerOptions,
} from "./shared";

const MIN_SIZE_PT = 1;

export function createRectangleHandler(
  options: DrawHandlerOptions = {},
): GestureHandler {
  const commit = options.frame ? mutateAndSelect : mutateGraphicAndSelect;
  let paged: PagedEditor | null = null;
  // Gridify grid dimensions, reset to 1×1 on each pointer-down.
  let cols = 1;
  let rows = 1;

  /** The box of a sample, modifier-resolved (Shift → square, Alt → from
   *  centre) — the same rule the Ellipse/Polygon tools use. */
  const boxOf = (sample: DrawSample): Bounds =>
    drawnBox(sample, options.frame ? paged : null);

  const press = createDrawPress({
    paged: () => paged,
    // A single rect at 1×1, or the N×M cell grid.
    shape: (sample) =>
      cols === 1 && rows === 1
        ? { pageId: sample.pageId, rect: boxOf(sample) }
        : {
            pageId: sample.pageId,
            cells: gridCellsFor(boxOf(sample), cols, rows, GRIDIFY_GUTTER_PT),
          },
    size: (sample) => sizeOf(boxOf(sample)),
  });

  return {
    onActivate(p) {
      paged = p;
    },
    onDeactivate(reason) {
      // A spring-load suspend keeps the in-flight drag, so it resumes
      // when the override is released (AC 5), but not its preview: a
      // suspended tool draws nothing (IC4). The next move repaints it.
      if (reason === "suspend") press.hide();
      else press.cancel();
    },
    onPointerDown(e: CanvasPointerEvent) {
      cols = 1;
      rows = 1;
      press.down(e);
    },
    onPointerMove: (e: CanvasPointerEvent) => press.move(e),
    async onPointerUp(e: CanvasPointerEvent) {
      const gridCols = cols;
      const gridRows = rows;
      const fitting =
        options.frame && paged ? frameFitting(paged.toolSettings) : null;
      const sample = await press.up(e);
      // A click (no real drag) creates nothing — InDesign opens an
      // options dialog there; that's a follow-up.
      if (!sample || !paged) return;
      const { pageId } = sample;
      const bounds = boxOf(sample);
      const [top, left, bottom, right] = bounds;
      if (bottom - top < MIN_SIZE_PT || right - left < MIN_SIZE_PT) return;
      const cells = gridCellsFor(bounds, gridCols, gridRows, GRIDIFY_GUTTER_PT);
      // 1×1 → a single insertFrame (DR-07 — no residual grid). Engine op
      // landed with protocol v24; the reply's `createdId` selects the
      // fresh frame (shared post-insert flow).
      if (cells.length === 1) {
        void commit(
          paged,
          withFrameFitting(
            [{ op: "insertFrame", args: { pageId, bounds: cells[0] } }],
            fitting,
          ),
          "insertFrame",
        );
        return;
      }
      // N×M → ALL cells in ONE `batch` so the grid is a single undo step
      // (DR-05 / INV-1). batch is capability-verified supported on the
      // wire (Mutation union).
      const ops: Mutation[] = cells
        .filter(([t, l, b, r]) => b - t >= MIN_SIZE_PT && r - l >= MIN_SIZE_PT)
        .map((cell) => ({ op: "insertFrame", args: { pageId, bounds: cell } }));
      if (ops.length === 0) return;
      void commit(
        paged,
        fitting
          ? withFrameFitting(ops, fitting)
          : { op: "batch", args: { ops } },
        "insertFrame (gridify)",
      );
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        press.cancel();
        return;
      }
      if (press.key(e)) return;
      // Arrow keys gridify ONLY while a drag is active — otherwise they
      // fall through to cursor nav untouched (DR-05 acceptance: arrows
      // with no active drag do nothing here).
      if (!press.drawing()) return;
      switch (e.key) {
        case "ArrowRight":
          cols += 1;
          break;
        case "ArrowLeft":
          cols = Math.max(1, cols - 1);
          break;
        case "ArrowUp":
          rows += 1;
          break;
        case "ArrowDown":
          rows = Math.max(1, rows - 1);
          break;
        default:
          return;
      }
      // Consume the key so the active gesture owns it (the page doesn't
      // scroll / the selection doesn't nudge while we gridify).
      e.preventDefault();
      press.repaint();
    },
  };
}
