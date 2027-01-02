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

// WHERE THE GRID IS, and drawing it there: the window of tracks that shows,
// the scene last drawn in it, the surface it goes to (a mounted one, or the
// frame's scene layer), scrolling, the wheel and one draw per animation
// frame. It knows no workbook and no selection: the session composes what
// the window shows and decides what a pointer does to it.

import type { SceneLayerSurface } from "@paged-media/plugin-api";

import {
  gridSceneToSceneLayer,
  hitCell,
  type GridScene,
} from "../../sheet-host-model/src";
import { fullyVisible, scrollToShow, type Cell } from "./grid-nav";
import { nextFrame } from "./session-helpers";

/** The cell area the grid has, in points. */
export interface GridArea {
  wPt: number;
  hPt: number;
}

/** What shows: the first row and column after the frozen ones, and the
 *  cell area. */
export interface GridWindow extends GridArea {
  firstRow: number;
  firstCol: number;
}

export interface GridViewportDeps {
  /** What the window shows now, with the open edit and a drag's preview on
   *  it; null without a workbook. */
  compose(window: GridWindow): GridScene | null;
  /** The frame whose scene layer takes the grid while no surface is mounted. */
  frame(): string | null;
  layer(): SceneLayerSurface | null;
  layerFailed(err: unknown): void;
}

export interface GridViewport {
  /** The window; null while the grid shows nowhere. */
  window: GridWindow | null;
  /** The scene last drawn: what a pointer hits. */
  scene: GridScene | null;
  /** The mounted surface's cell area; null without one. */
  readonly area: GridArea | null;
  readonly mounted: boolean;
  /** Draw on a mounted surface from now on; answers its undo. */
  mount(sink: (scene: GridScene) => void, area: GridArea): () => void;
  /** Move the window so that it starts at `firstRow` / `firstCol`. */
  startAt(firstRow: number, firstCol: number): void;
  /** Move the window as little as shows `cell` whole. */
  reveal(cell: Cell): void;
  /** How many whole tracks show; null before the first draw. */
  whole(): { rows: number; cols: number } | null;
  scroll(dRows: number, dCols: number): boolean;
  /** A wheel over the grid; false hands it on (the window is at that edge). */
  wheel(dxPt: number, dyPt: number): boolean;
  /** Excel's auto-scroll: a drag past the cell area's edge scrolls one track
   *  toward it per move; the cell under the clamped point. */
  dragPast(xPt: number, yPt: number): Cell | null;
  /** Draw what shows now, once per animation frame (Wave 2): the asks
   *  inside one frame collapse into one draw of the final state. Settles
   *  with its outcome; never throws. */
  draw(): Promise<boolean>;
  /** The grid shows nowhere. */
  close(): void;
}

export function gridViewport(deps: GridViewportDeps): GridViewport {
  let sink: ((scene: GridScene) => void) | null = null;
  let area: GridArea | null = null;
  /** The wheel's sub-step remainder in content points [x, y]. */
  let wheelCarry: [number, number] = [0, 0];
  let pending: Promise<boolean> | null = null;

  /** The scene contract (`SceneLayerSurface.submit`) replaces the frame's
   *  whole layer (there is no per-item patch), so a keystroke re-sends the
   *  window. */
  async function drawNow(): Promise<boolean> {
    const frame = deps.frame();
    if (!view.window || (!sink && !frame)) return false;
    const layer = sink ? null : deps.layer();
    if (!layer && !sink) return false;
    const scene = deps.compose(view.window);
    if (!scene) return false;
    view.scene = scene;
    if (sink) {
      sink(scene);
      return true;
    }
    try {
      await layer!.submit(frame!, gridSceneToSceneLayer(scene));
    } catch (err) {
      deps.layerFailed(err);
      return false;
    }
    return true;
  }

  const view: GridViewport = {
    window: null,
    scene: null,
    get area() {
      return area;
    },
    get mounted() {
      return sink !== null;
    },

    mount(to, size) {
      sink = to;
      area = { wPt: Math.max(size.wPt, 0), hPt: Math.max(size.hPt, 0) };
      if (view.window) {
        view.window = { ...view.window, ...area };
        void view.draw();
      }
      return () => {
        if (sink !== to) return;
        sink = null;
        area = null;
      };
    },

    startAt(firstRow, firstCol) {
      if (view.window)
        view.window = {
          ...view.window,
          firstRow: Math.max(0, firstRow),
          firstCol: Math.max(0, firstCol),
        };
    },

    reveal(cell) {
      const fits = view.whole();
      if (!view.window || !fits) return;
      const next = scrollToShow(view.window, fits, cell);
      view.startAt(next.firstRow, next.firstCol);
    },

    whole() {
      const { window, scene } = view;
      return window && scene
        ? fullyVisible(scene, window.wPt, window.hPt)
        : null;
    },

    scroll(dRows, dCols) {
      const was = view.window;
      if (!was) return false;
      view.startAt(was.firstRow + dRows, was.firstCol + dCols);
      if (
        view.window?.firstRow === was.firstRow &&
        view.window.firstCol === was.firstCol
      )
        return false;
      void view.draw();
      return true;
    },

    wheel(dxPt, dyPt) {
      const { window, scene } = view;
      if (!window || !scene) return false;
      const vp = scene.viewport;
      // One step = the first visible row's height / column's width.
      const rowH = vp.rows > 0 ? vp.yOffsets[1] - vp.yOffsets[0] : 0;
      const colW = vp.cols > 0 ? vp.xOffsets[1] - vp.xOffsets[0] : 0;
      const atTop = window.firstRow === 0;
      const atLeft = window.firstCol === 0;
      // Toward an edge the window is already at: decline (the canvas pans).
      if (
        (dyPt === 0 || (dyPt < 0 && atTop)) &&
        (dxPt === 0 || (dxPt < 0 && atLeft))
      ) {
        wheelCarry = [0, 0];
        return false;
      }
      wheelCarry = [wheelCarry[0] + dxPt, wheelCarry[1] + dyPt];
      const dRows = rowH > 0 ? Math.trunc(wheelCarry[1] / rowH) : 0;
      const dCols = colW > 0 ? Math.trunc(wheelCarry[0] / colW) : 0;
      wheelCarry = [wheelCarry[0] - dCols * colW, wheelCarry[1] - dRows * rowH];
      if (dRows !== 0 || dCols !== 0) view.scroll(dRows, dCols);
      // A partial step is still the grid's wheel: the canvas stays put.
      return true;
    },

    dragPast(xPt, yPt) {
      const { window, scene } = view;
      if (!window || !scene) return null;
      const dRow = yPt > window.hPt ? 1 : yPt < 0 ? -1 : 0;
      const dCol = xPt > window.wPt ? 1 : xPt < 0 ? -1 : 0;
      if (dRow === 0 && dCol === 0) return null;
      const vp = scene.viewport;
      const inside = (at: number, offsets: readonly number[]) =>
        Math.min(Math.max(at, 0.5), (offsets[offsets.length - 1] ?? 1) - 0.5);
      const hit = hitCell(
        scene,
        inside(xPt, vp.xOffsets),
        inside(yPt, vp.yOffsets),
      );
      if (!hit) return null;
      // The scene is drawn again later: place the cell by the window's new
      // origin, which the scroll moves at once.
      view.scroll(dRow, dCol);
      return {
        row: Math.max(0, hit.row - vp.firstRow + view.window!.firstRow),
        col: Math.max(0, hit.col - vp.firstCol + view.window!.firstCol),
      };
    },

    draw() {
      pending ??= new Promise<boolean>((resolve) => {
        nextFrame(() => {
          // Asks arriving while this draw is in flight schedule the next.
          pending = null;
          void drawNow().then(resolve);
        });
      });
      return pending;
    },

    close() {
      view.window = null;
      view.scene = null;
      wheelCarry = [0, 0];
    },
  };
  return view;
}
