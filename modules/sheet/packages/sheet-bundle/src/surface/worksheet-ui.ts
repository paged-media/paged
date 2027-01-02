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
}

export interface WorksheetUi {
  readonly zoom: SheetZoom;
  shown(): Shown;
  subscribe(listener: () => void): () => void;
  find(): void;
  closeFind(): void;
  /** Open or close the card for a new chart. */
  chart(open: boolean): void;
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
}

export function worksheetUi(
  session: WorkbookSession,
  refused: (what: string, message: string) => void,
): WorksheetUi {
  let shown: Shown = { finding: 0, renaming: null, charting: false };
  let target: MenuTarget = "cells";
  let focus: (() => void) | null = null;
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
    focusCells: () => void requestAnimationFrame(() => focus?.()),
    cells(take) {
      focus = take;
      return () => {
        if (focus === take) focus = null;
      };
    },
  };
}

export const useWorksheetUi = (ui: WorksheetUi): Shown =>
  useSyncExternalStore(ui.subscribe, ui.shown);
