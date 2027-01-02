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

// What the worksheet's screen and the commands of its menus share: the zoom,
// the find card, the tab being named, and what the last right-click was for.

import { useSyncExternalStore } from "react";

import type { SessionResult, WorkbookSession } from "../session";
import { sheetZoom, type SheetZoom } from "./sheet-zoom";

/** What a context menu is opened on. */
export type MenuTarget = "cells" | "rows" | "columns" | "object" | "tab";

interface Shown {
  /** Counts the asks for the find card; 0 while it is closed. */
  finding: number;
  /** The sheet whose tab asks for a name. */
  renaming: number | null;
  /** The card for a new chart is open. */
  charting: boolean;
  /** The pages it prints are on show in the place of the cells, and what was
   *  asked of them. */
  printing: PrintAim | null;
}

/** What the pages are shown for: to print them, to save them as a PDF, or to
 *  set them up. */
export type PrintAim = "print" | "pdf" | "setup";

export interface WorksheetUi {
  readonly zoom: SheetZoom;
  shown(): Shown;
  subscribe(listener: () => void): () => void;
  find(): void;
  closeFind(): void;
  /** Open or close the card for a new chart. */
  chart(open: boolean): void;
  /** Show the pages the workbook prints; null: the cells again. */
  print(aim: PrintAim | null): void;
  /** Put a sheet on show. */
  show(id: number): void;
  add(): void;
  /** Ask for the name of a sheet on its tab; null: no longer. */
  askName(id: number | null): void;
  /** Whether the sheet took the name. */
  rename(id: number, name: string): boolean;
  move(id: number, to: number): void;
  target(): MenuTarget;
  aim(target: MenuTarget): void;
  /** Hand the keys back to the cells, from the bar or a card. */
  focusCells(): void;
  /** The worksheet on screen takes them by `focus`; the returned call says
   *  that it is gone. */
  cells(focus: () => void): () => void;
  /** The cell at a point of the window; null where none is. */
  cellAt(clientX: number, clientY: number): CellAt;
  /** The worksheet on screen answers it by `find`; the returned call says
   *  that it is gone. */
  finds(find: FindCell): () => void;
}

type CellAt = { row: number; col: number } | null;
type FindCell = (clientX: number, clientY: number) => CellAt;

export function worksheetUi(
  session: WorkbookSession,
  refused: (what: string, message: string) => void,
): WorksheetUi {
  let shown: Shown = {
    finding: 0,
    renaming: null,
    charting: false,
    printing: null,
  };
  let target: MenuTarget = "cells";
  let focus: (() => void) | null = null;
  let find: FindCell | null = null;
  const listeners = new Set<() => void>();
  const say = (patch: Partial<Shown>) => {
    shown = { ...shown, ...patch };
    for (const listener of listeners) listener();
  };
  /** Keep what is being typed, then `run`; an entry the cell refuses stays
   *  open where it is. */
  const settled = (what: string, run: () => SessionResult): boolean => {
    if (session.isCellEditing() && !session.commitCellEdit()) return false;
    const r = run();
    if (!r.ok) refused(what, r.message);
    return r.ok;
  };
  const focusCells = () => {
    if (focus) requestAnimationFrame(() => focus?.());
  };
  return {
    zoom: sheetZoom(),
    shown: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    find: () => say({ finding: shown.finding + 1 }),
    closeFind: () => say({ finding: 0 }),
    chart: (open) =>
      void settled("insertChart", () => {
        say({ charting: open });
        return { ok: true };
      }),
    print(aim) {
      if (aim === shown.printing) return;
      if (aim === null) {
        say({ printing: null });
        focusCells();
        return;
      }
      settled("print", () => {
        say({ printing: aim, finding: 0, charting: false, renaming: null });
        return { ok: true };
      });
    },
    show: (id) =>
      void settled("show", () => {
        session.setFrameSheet(id);
        return { ok: true };
      }),
    add: () => void settled("addSheet", () => session.addSheet()),
    askName: (id) => say({ renaming: id }),
    rename: (id, name) =>
      settled("renameSheet", () => session.renameSheet(id, name)),
    move: (id, to) =>
      void settled("moveSheet", () => session.moveSheet(id, to)),
    target: () => target,
    aim(at) {
      target = at;
    },
    focusCells,
    cells(take) {
      focus = take;
      return () => {
        if (focus === take) focus = null;
      };
    },
    cellAt: (x, y) => find?.(x, y) ?? null,
    finds(by) {
      find = by;
      return () => {
        if (find === by) find = null;
      };
    },
  };
}

export const useWorksheetUi = (ui: WorksheetUi): Shown =>
  useSyncExternalStore(ui.subscribe, ui.shown);
