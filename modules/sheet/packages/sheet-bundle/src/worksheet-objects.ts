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

// What lies on a worksheet and is taken hold of: a chart, a picture or a
// shape is selected with a click, moved and sized by its box and its handles,
// and deleted with a key (sheet ADR 546). Each finished drag is one undo step.

import type { SheetEngine } from "./engine";
import type {
  ChartData,
  ObjectOrder,
  SheetEngineDrawn,
  SheetObjectInfo,
  SheetRect,
} from "./engine-drawn";
import type { ViewMarks, ViewWindow } from "./engine-view";
import { rectOf, type KeyLike, type SelectionModel } from "./grid-nav";
import { a1OfRange } from "../../sheet-host-model/src";
import { cursorOf, draggedTo, handleAt, type Grip } from "./object-drag";

export interface WorksheetObjects {
  /** The selected object of the sheet on show; null without one. */
  selectedObject(): SheetObjectInfo | null;
  /** Select an object of the sheet on show, or none. */
  selectObject(id: string | null): void;
  /** Select the one after the selected object, or the one before it, and
   *  bring it into view; the first when none is selected. */
  nextObject(dir: 1 | -1): void;
  /** What a chart of the selected cells shows, or why there is none. */
  chartData(): { ok: true; data: ChartData } | { ok: false; message: string };
  /** Put a chart beside its data, select it and bring it into view. */
  addChart(chart: NewChart): boolean;
  /** Put a picture at the active cell and select it. */
  addPicture(bytes: Uint8Array, name: string): boolean;
  /** Delete the selected object. False when it cannot be. */
  deleteObject(): boolean;
  /** Move the selected object over or under the others. */
  orderObject(to: ObjectOrder): boolean;
  /** Put the selected object there, points from the sheet's corner. */
  placeObject(to: SheetRect): boolean;
  /** The pointer at a point of the surface, headings included: what it
   *  would take hold of as a CSS cursor, or null over cells. */
  objectCursor(x: number, y: number): string | null;
  /** A press there. False: it is the cells'. */
  objectDown(x: number, y: number): boolean;
  objectMove(x: number, y: number, keep: boolean): void;
  /** The drag is over; `cancel` leaves the object where it was. */
  objectUp(cancel?: boolean): void;
}

export interface NewChart extends ChartData {
  kind: string;
  title: string;
}

type Engine = SheetEngineDrawn & Pick<SheetEngine, "addChart">;

export interface WorksheetObjectDeps {
  engine(): Engine | null;
  sheet(): number | null;
  /** The surface as it was last drawn. */
  window(): ViewWindow | null;
  selection(): SelectionModel | null;
  /** Make a change that is one undo step. False when it was refused, which
   *  `change` says. */
  change(make: (engine: Engine) => void): boolean;
  /** Scroll the surface just far enough to show an object. */
  reveal(id: string): void;
  /** Another object is selected, or none. */
  changed(): void;
  /** Draw the surface again: the selected one is dragged. */
  draw(): void;
}

export interface WorksheetObjectTarget extends WorksheetObjects {
  /** What a frame marks. */
  mark(): ViewMarks["object"];
  /** A key on the cells. True: it was the object's. */
  key(e: KeyLike): boolean;
}

interface Chosen {
  sheet: number;
  id: string;
  kind: string;
  name: string;
  /** The cells as they were selected: others, and the object is not. */
  cells: string;
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** How far a key moves an object, in points; less with Ctrl or Cmd. */
const NUDGE = 7.5;
const NUDGE_FINE = 0.75;

export function worksheetObjects(
  deps: WorksheetObjectDeps,
): WorksheetObjectTarget {
  let chosen: Chosen | null = null;
  let drag: {
    from: [number, number];
    grip: Grip;
    box: SheetRect;
    /** A picture's corners keep its proportions, and Shift frees them. */
    picture: boolean;
    to: SheetRect | null;
  } | null = null;

  const list = (): SheetObjectInfo[] => {
    const sheet = deps.sheet();
    const read = deps.engine()?.listObjects;
    return sheet === null || !read ? [] : read(sheet);
  };
  const cellsNow = () => JSON.stringify(deps.selection());

  /** The chosen object, as long as it is there and no cell was chosen
   *  since. */
  const selected = (): SheetObjectInfo | null => {
    if (!chosen) return null;
    const { sheet, id, kind, name, cells } = chosen;
    const now =
      sheet === deps.sheet() && cells === cellsNow()
        ? list().find((o) => o.id === id && o.kind === kind && o.name === name)
        : undefined;
    if (!now) chosen = drag = null;
    return now ?? null;
  };

  const choose = (object: SheetObjectInfo | null) => {
    chosen = object && {
      sheet: deps.sheet()!,
      id: object.id,
      kind: object.kind,
      name: object.name,
      cells: cellsNow(),
    };
  };

  /** Where a picture goes: the active cell's corner. */
  const corner = (): { x: number; y: number } => {
    const sheet = deps.sheet();
    const cell = deps.selection()?.active;
    const box =
      sheet === null || !cell
        ? null
        : deps.engine()?.cellBox?.(sheet, cell.row, cell.col);
    return { x: box?.x ?? 0, y: box?.y ?? 0 };
  };

  /** What a point of the surface takes hold of. */
  const hit = (
    x: number,
    y: number,
  ): { object: SheetObjectInfo; grip: Grip } | null => {
    const engine = deps.engine();
    const sheet = deps.sheet();
    const window = deps.window();
    if (!engine?.objectAt || sheet === null || !window) return null;
    const own = selected();
    if (own?.canSize) {
      const box = engine.objectBox?.(sheet, window, own.id)?.box;
      const grip = box && handleAt(box, x, y);
      if (grip) return { object: own, grip };
    }
    const at = engine.objectAt(sheet, window, x, y);
    const object = at && list().find((o) => o.id === at.id);
    // A picture in a cell is the cell's.
    return object && !object.inCell ? { object, grip: { x: 0, y: 0 } } : null;
  };

  const target: WorksheetObjectTarget = {
    selectedObject: selected,

    selectObject(id) {
      if (id === null && !chosen) return;
      choose(id === null ? null : (list().find((o) => o.id === id) ?? null));
      deps.changed();
    },

    nextObject(dir) {
      const all = list().filter((o) => !o.inCell && !o.hidden);
      const now = selected();
      const at = all.findIndex((o) => o.id === now?.id);
      const to = now ? at + dir + all.length : dir === 1 ? 0 : all.length - 1;
      const next = all[to % all.length]?.id ?? null;
      if (next !== null) deps.reveal(next);
      target.selectObject(next);
    },

    chartData() {
      const model = deps.selection();
      const read = deps.engine()?.chartData;
      const sheet = deps.sheet();
      if (!model || !read || sheet === null) return { ok: false, message: "" };
      const r = rectOf(model);
      const range = a1OfRange(
        r.anchorRow,
        r.anchorCol,
        r.anchorRow + r.rows - 1,
        r.anchorCol + r.cols - 1,
      );
      try {
        return { ok: true, data: read(sheet, range) };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    addChart({ values, categories, names, kind, title, seriesIn }) {
      const sheet = deps.sheet();
      if (sheet === null) return false;
      let index = -1;
      const done = deps.change((engine) => {
        index = engine.addChart(
          sheet,
          values,
          categories,
          kind,
          title,
          seriesIn,
          names ? { names } : undefined,
        );
      });
      if (done) {
        deps.reveal(`chart:${index}`);
        target.selectObject(`chart:${index}`);
      }
      return done;
    },

    addPicture(bytes, name) {
      const sheet = deps.sheet();
      if (sheet === null) return false;
      let id: string | undefined;
      const done = deps.change((engine) => {
        id = engine.addPicture?.(sheet, bytes, corner(), name);
      });
      if (done) target.selectObject(id ?? null);
      return done;
    },

    deleteObject() {
      const object = selected();
      if (!object?.canDelete) return false;
      const sheet = deps.sheet()!;
      const done = deps.change((engine) =>
        engine.deleteObject?.(sheet, object.id),
      );
      if (done) choose(null);
      deps.changed();
      return done;
    },

    orderObject(to) {
      const object = selected();
      if (!object?.canMove) return false;
      const sheet = deps.sheet()!;
      let id = object.id;
      const done = deps.change((engine) => {
        id = engine.orderObject?.(sheet, id, to) ?? id;
      });
      if (done) target.selectObject(id);
      return done;
    },

    placeObject(to) {
      const object = selected();
      if (!object) return false;
      const moved = to.x !== object.x || to.y !== object.y;
      const sized = to.w !== object.w || to.h !== object.h;
      if ((moved && !object.canMove && !sized) || (sized && !object.canSize))
        return false;
      const sheet = deps.sheet()!;
      if (!moved && !sized) return true;
      return deps.change((engine) =>
        engine.setObjectRect?.(sheet, object.id, to),
      );
    },

    objectCursor(x, y) {
      if (drag) return cursorOf(drag.grip);
      const at = hit(x, y);
      if (!at) return null;
      return at.object.canMove ? cursorOf(at.grip) : "default";
    },

    objectDown(x, y) {
      const at = hit(x, y);
      if (!at) {
        if (chosen) {
          choose(null);
          deps.changed();
        }
        return false;
      }
      const { object, grip } = at;
      choose(object);
      drag = {
        from: [x, y],
        grip,
        box: { x: object.x, y: object.y, w: object.w, h: object.h },
        picture: object.kind === "picture",
        to: null,
      };
      if (!object.canMove) drag = null;
      deps.changed();
      return true;
    },

    objectMove(x, y, keep) {
      if (!drag) return;
      const [dx, dy] = [x - drag.from[0], y - drag.from[1]];
      // A click that shakes is a click.
      if (!drag.to && Math.hypot(dx, dy) < 2) return;
      const corner = drag.grip.x !== 0 && drag.grip.y !== 0;
      const held = corner && drag.picture ? !keep : keep;
      drag.to = draggedTo(drag.box, drag.grip, dx, dy, held);
      deps.draw();
    },

    objectUp(cancel = false) {
      const to = drag?.to;
      if (!drag) return;
      drag = null;
      // Drawn again either way: a refused one is back where it was.
      if (!to || cancel || !target.placeObject(to)) deps.draw();
    },

    mark() {
      const object = selected();
      return object && { id: object.id, to: drag?.to ?? null };
    },

    key(e) {
      // Excel's key for the first object, which a Mac types ∞ with.
      if (e.ctrlKey && e.altKey && (e.key === "5" || e.key === "∞")) {
        target.nextObject(1);
        return true;
      }
      const object = selected();
      if (!object) return false;
      if (e.key === "Escape") {
        if (drag) target.objectUp(true);
        else target.selectObject(null);
        return true;
      }
      const command = e.ctrlKey || e.metaKey;
      const arrow = ARROWS[e.key];
      if (arrow && !e.shiftKey && !e.altKey) {
        const by = command ? NUDGE_FINE : NUDGE;
        target.placeObject({
          x: Math.max(0, object.x + arrow[0] * by),
          y: Math.max(0, object.y + arrow[1] * by),
          w: object.w,
          h: object.h,
        });
        return true;
      }
      if (command || e.altKey) return false;
      if (e.key === "Delete" || e.key === "Backspace") {
        target.deleteObject();
        return true;
      }
      if (e.key === "Tab") {
        target.nextObject(e.shiftKey ? -1 : 1);
        return true;
      }
      // What is typed is for a cell, and none is being worked in.
      return e.key.length === 1;
    },
  };
  return target;
}
