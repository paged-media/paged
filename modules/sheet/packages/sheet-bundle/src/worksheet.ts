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

// The workbook itself on a surface: a worksheet that fills the editor's
// centre and is no frame of a page (sheet ADR 546). The window scrolls by
// points, every sheet keeps its own window and selection, and the surface
// asks for what it shows as a view scene the host's engine draws.

import { rectOf, type KeyLike, type SelectionModel } from "./grid-nav";
import type { ResolvedRange, SheetEngine, SheetInfo } from "./engine";
import type {
  GridAt,
  PageLook,
  SheetEngineView,
  ViewMarks,
  ViewWindow,
} from "./engine-view";
import type { GridArea, GridOrigin, GridViewport } from "./grid-viewport";
import {
  worksheetObjects,
  type WorksheetObjectDeps,
  type WorksheetObjects,
} from "./worksheet-objects";
import type { SessionResult } from "./session-state";
import type { Renumbering } from "./sheet-tabs";
import type { GridScene, GridSelection } from "../../sheet-host-model/src";

export interface Worksheets extends WorksheetObjects {
  /** Show the workbook on `sink` from now on; answers its undo. */
  showWorksheet(sink: (scene: GridScene) => void, area: GridArea): () => void;
  /** What the surface shows, drawn: a view scene of `widthPt` by `heightPt`
   *  points, headings included, its lines on whole pixels of a display with
   *  `scale` of them to a point. Null without a workbook. */
  worksheetView(
    size: { widthPt: number; heightPt: number; scale: number },
    marks: ViewMarks,
    page?: PageLook,
  ): Uint8Array | null;
  /** [`worksheetView`] of any cells of the sheet: a panel's, which has a
   *  window of its own. */
  gridView(window: ViewWindow, marks: ViewMarks): Uint8Array | null;
  /** The file's bytes of the picture a view names `key`; null without it. */
  worksheetPicture(key: string): Uint8Array | null;
  /** The cells the surface shows, for what reads them aloud. */
  worksheetCells(): GridScene | null;
  /** Select what an address names, on its sheet: a cell, a range, a defined
   *  name or a table. False when it names nothing of the workbook. */
  goToAddress(address: string): boolean;
}

export interface WorksheetDeps {
  grid: GridViewport;
  engine():
    (SheetEngineView & Pick<SheetEngine, "resolveRange" | "addChart">) | null;
  sheet(): number | null;
  sheets(): readonly Pick<SheetInfo, "id" | "kind">[];
  /** Counts the workbooks: what was remembered is the last one's. */
  epoch(): number;
  selection(): {
    model: SelectionModel;
    areas: readonly GridSelection[];
  } | null;
  select(model: SelectionModel, areas: readonly GridSelection[]): void;
  cells(window: GridOrigin & GridArea): GridScene | null;
  /** Select on a sheet, which is then on show, and bring it into view. */
  go(sheet: number, model: SelectionModel): void;
  /** Make a change of the workbook that is one undo step. */
  change(make: Parameters<WorksheetObjectDeps["change"]>[0]): SessionResult;
  /** Say that one was refused. */
  refused(message: string): void;
  /** Another object of the sheet is selected. */
  marked(): void;
  failed(what: string, err: unknown): void;
}

export interface WorksheetTarget {
  /** What the session offers of it. */
  readonly doors: Worksheets;
  readonly shown: boolean;
  /** After every change: the window follows the active sheet. */
  follow(): void;
  /** The sheets have other ids. */
  renumber(to: Renumbering): void;
  moved(from: GridOrigin, dxPt: number, dyPt: number): GridAt | null;
  /** A key on the cells. True: it was the selected object's. */
  key(e: KeyLike): boolean;
}

/** Where a sheet was left. */
interface Place {
  origin: GridOrigin;
  model: SelectionModel;
  areas: readonly GridSelection[];
}

const START: GridAt = {
  firstRow: 0,
  firstCol: 0,
  scrollX: 0,
  scrollY: 0,
};
const A1: SelectionModel = {
  anchor: { row: 0, col: 0 },
  focus: { row: 0, col: 0 },
  active: { row: 0, col: 0 },
};

export function worksheetTarget(deps: WorksheetDeps): WorksheetTarget {
  const { grid } = deps;
  let area: GridArea | null = null;
  let places = new Map<number, Place>();
  /** The sheet the window is over, and the workbook it is of. */
  let over: number | null = null;
  let epoch = -1;
  /** The surface as it was last drawn. */
  let drawn: { widthPt: number; heightPt: number; scale: number } | null = null;

  const originOf = (at: GridOrigin): GridAt => ({
    firstRow: at.firstRow,
    firstCol: at.firstCol,
    scrollX: at.scrollX ?? 0,
    scrollY: at.scrollY ?? 0,
  });

  /** Put the window over `sheet`, where it was left. */
  const arrive = (sheet: number, size: GridArea) => {
    over = sheet;
    const left = places.get(sheet);
    grid.window = { ...(left?.origin ?? START), ...size };
    grid.scene = null;
    const now = deps.selection();
    // Whoever switched the sheet may have said what is selected there.
    if (now) grid.reveal(now.model.active);
    else deps.select(left?.model ?? A1, left?.areas ?? []);
  };

  const viewOf = (window: ViewWindow, marks: ViewMarks) => {
    const sheet = deps.sheet();
    const draw = deps.engine()?.getGridView;
    if (!draw || sheet === null) return null;
    try {
      return draw(sheet, window, marks);
    } catch (err) {
      deps.failed("the worksheet's view", err);
      return null;
    }
  };

  const windowNow = () =>
    grid.window && drawn && { ...originOf(grid.window), ...drawn };

  const objects = worksheetObjects({
    engine: () => (area ? deps.engine() : null),
    sheet: deps.sheet,
    window: windowNow,
    selection: () => deps.selection()?.model ?? null,
    change(make) {
      const r = deps.change(make);
      if (!r.ok) deps.refused(r.message);
      return r.ok;
    },
    reveal(id) {
      const [sheet, window] = [deps.sheet(), windowNow()];
      if (sheet === null || !window) return;
      const to = deps.engine()?.showObject?.(sheet, window, id);
      if (to) grid.window = { ...grid.window!, ...to };
    },
    changed: deps.marked,
    draw: () => void grid.draw(),
  });

  const { mark, key, ...taken } = objects;
  const doors: Worksheets = {
    ...taken,

    showWorksheet(sink, size) {
      area = { ...size };
      if (grid.window && over !== null)
        grid.window = { ...grid.window, ...area };
      const unmount = grid.mount(sink, area, true);
      target.follow();
      return () => {
        area = null;
        // Whoever shows the sheet again finds it where it was left.
        over = null;
        unmount();
      };
    },

    worksheetView(size, marks, page) {
      if (!grid.window) return null;
      drawn = { ...size };
      const at = { ...originOf(grid.window), ...size };
      const window = page ? { ...at, ...page, page: true } : at;
      return viewOf(window, { ...marks, object: mark() });
    },

    gridView: viewOf,

    worksheetPicture: (key) => deps.engine()?.viewPicture?.(key) ?? null,

    worksheetCells() {
      if (!grid.window) return null;
      const scene = deps.cells(grid.window);
      const now = deps.selection();
      return scene && now ? { ...scene, selection: rectOf(now.model) } : scene;
    },

    goToAddress(address) {
      const sheet = deps.sheet();
      const resolve = deps.engine()?.resolveRange;
      if (sheet === null || !resolve || address.trim() === "") return false;
      let at: ResolvedRange;
      try {
        // Excel's address box takes $A$1 as it takes A1.
        at = resolve(sheet, address.replace(/\$(?=[^!]*$)/g, ""));
      } catch {
        return false;
      }
      const from = { row: at.top, col: at.left };
      deps.go(at.sheet, {
        anchor: from,
        focus: { row: at.bottom, col: at.right },
        active: from,
      });
      // It may be the cell that was active under a chosen object.
      objects.selectObject(null);
      return true;
    },
  };

  const target: WorksheetTarget = {
    doors,
    key,

    get shown() {
      return area !== null;
    },

    follow() {
      if (!area) return;
      const sheet = deps.sheet();
      if (epoch !== deps.epoch()) {
        epoch = deps.epoch();
        places = new Map();
        over = null;
      }
      // A chart sheet has no cells to put a window over.
      const info = deps.sheets().find((s) => s.id === sheet);
      if (!deps.engine() || sheet === null || info?.kind === "chartsheet") {
        over = null;
        if (grid.window) grid.close();
        return;
      }
      if (over !== sheet || !grid.window) arrive(sheet, area);
      const now = deps.selection();
      if (now) places.set(sheet, { origin: originOf(grid.window!), ...now });
      void grid.draw();
    },

    renumber(to) {
      const was = [...places];
      places = new Map();
      for (const [id, place] of was) {
        const at = to(id);
        if (at !== null) places.set(at, place);
      }
      over = over === null ? null : to(over);
    },

    moved(from, dxPt, dyPt) {
      const sheet = deps.sheet();
      const scroll = deps.engine()?.scrollGrid;
      if (sheet === null || !scroll) return null;
      return scroll(sheet, originOf(from), dxPt, dyPt);
    },
  };
  return target;
}
