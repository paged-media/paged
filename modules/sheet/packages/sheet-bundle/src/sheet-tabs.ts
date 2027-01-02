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

// The sheets of a workbook as its tabs handle them: added, renamed, copied,
// moved and deleted, each one undo step (sheet ADR 545). A sheet's id is its
// place, so a change of the order gives other sheets other ids; what the
// session keeps by an id follows through `renumber`.

import type { FormatStep } from "./document-memory";
import type { SheetEngine, SheetInfo } from "./engine";
import type { SheetRenumbered } from "./engine-objects";
import { takePaperOf } from "./printing";
import type { SessionResult } from "./session-state";
import type { WorkbookSession } from "./workbook-session";

export interface SheetTabs {
  /** Add a worksheet (empty name = next free `SheetN`) and make it active. */
  addSheet(name?: string): SessionResult;
  /** Rename a worksheet. */
  renameSheet(id: number, name: string): SessionResult;
  /** Delete a worksheet (references to it become #REF!). */
  deleteSheet(id: number): SessionResult;
  /** Copy a worksheet; the copy stands after it and is made active. */
  duplicateSheet(id: number): SessionResult;
  /** Put the worksheet `id` at position `to` of the tabs. */
  moveSheet(id: number, to: number): SessionResult;
  /** Print only `ranges` of a sheet, in that order; none prints all of it. */
  setPrintAreas(id: number, ranges: readonly string[]): SessionResult;
}

/** What each sheet's id is after a change; null: the sheet is gone. */
export type Renumbering = (id: number) => number | null;

export interface SheetTabsDeps {
  /** Make the change, as one undo step where the session has one for it. */
  change(
    run: (engine: SheetEngine) => void,
    inverse?: Pick<FormatStep, "undo" | "redo">,
  ): SessionResult;
  /** A sheet was renamed from `was`. */
  renamed(id: number, was: string): void;
  renumber(to: Renumbering): void;
  /** Make a sheet the active one. */
  show(id: number): void;
}

/** The sheet on show, when it is a chart and has no cells. */
export function chartOnShow(
  session: Pick<WorkbookSession, "sheets" | "state">,
): SheetInfo | null {
  const { activeSheet } = session.state();
  const sheet = session.sheets().find((s) => s.id === activeSheet);
  return sheet?.kind === "chartsheet" ? sheet : null;
}

/** What deleting `gone` does to the ids. */
export const withoutSheet =
  (gone: number): Renumbering =>
  (id) =>
    id === gone ? null : id > gone ? id - 1 : id;

/** What a sheet that is new at `at` does to them. */
export const withSheetAt =
  (at: number): Renumbering =>
  (id) =>
    id >= at ? id + 1 : id;

/** What moving `from` to `to` does to them. */
export const movedSheet =
  (from: number, to: number): Renumbering =>
  (id) => {
    if (id === from) return to;
    if (from < id && id <= to) return id - 1;
    return to <= id && id < from ? id + 1 : id;
  };

/** What a change the engine reports does to them. */
export function renumbering(r: SheetRenumbered): Renumbering {
  if (r.change === "moved") return movedSheet(r.from, r.to);
  return r.change === "deleted" ? withoutSheet(r.sheet) : withSheetAt(r.sheet);
}

/** What going from a version with the sheets `was` to one with the sheets
 *  `now` does to them; null when they are the same. A sheet is known by its
 *  name. Those that have another are taken for each other in their order,
 *  if there are as many on both sides; otherwise nothing says which is
 *  which, and they count as gone. */
export function betweenVersions(
  was: readonly string[],
  now: readonly string[],
): Renumbering | null {
  if (was.length === now.length && was.every((name, id) => name === now[id]))
    return null;
  const places = was.map((name) => now.indexOf(name));
  const renamed = now.flatMap((name, id) => (was.includes(name) ? [] : [id]));
  const lost = places.filter((at) => at < 0).length;
  const next = lost === renamed.length ? renamed.values() : [].values();
  const to = places.map((at) => (at < 0 ? (next.next().value ?? null) : at));
  return (id) => to[id] ?? null;
}

/** The shown sheet before (-1) or after (1) `id`; null at the end. */
export function sheetBeside(
  sheets: readonly SheetInfo[],
  id: number | null,
  dir: 1 | -1,
): number | null {
  const shown = sheets.filter((s) => (s.state ?? "visible") === "visible");
  return shown[shown.findIndex((s) => s.id === id) + dir]?.id ?? null;
}

const door = <K extends keyof SheetEngine>(
  engine: SheetEngine,
  name: K,
): NonNullable<SheetEngine[K]> => {
  const f = engine[name];
  if (!f) throw new Error(`engine wasm predates ${name}`);
  return f;
};

/** What is printed of a sheet, or nothing when it all is. */
function printedOf(e: SheetEngine, id: number): readonly string[] {
  try {
    return e.printAreas?.(id).map((a) => a.range) ?? [];
  } catch {
    return [];
  }
}

export function sheetTabs(deps: SheetTabsDeps): SheetTabs {
  const { change } = deps;

  /** Run `change`, then `follow` when it was made. */
  const then = (made: SessionResult, follow: () => void): SessionResult => {
    if (made.ok) follow();
    return made;
  };

  return {
    addSheet(name) {
      let id = -1;
      const add = (e: SheetEngine) => {
        const first = e.listSheets()[0];
        id = door(e, "addSheet")(name ?? "");
        if (first) takePaperOf(e, first.id, id);
      };
      const undo = (e: SheetEngine) => door(e, "deleteSheet")(id);
      return then(change(add, { undo, redo: add }), () => deps.show(id));
    },

    renameSheet(id, name) {
      let was: string | undefined;
      const rename = (e: SheetEngine) => {
        was = e.listSheets().find((x) => x.id === id)?.name;
        door(e, "renameSheet")(id, name);
        if (was !== undefined) deps.renamed(id, was);
      };
      const undo = (e: SheetEngine) => door(e, "renameSheet")(id, was!);
      return change(rename, { undo, redo: rename });
    },

    deleteSheet: (id) =>
      then(
        change((e) => door(e, "deleteSheet")(id)),
        () => deps.renumber(withoutSheet(id)),
      ),

    duplicateSheet(id) {
      const copy = (e: SheetEngine) => {
        door(e, "duplicateSheet")(id);
      };
      const undo = (e: SheetEngine) => door(e, "deleteSheet")(id + 1);
      return then(change(copy, { undo, redo: copy }), () => {
        deps.renumber(withSheetAt(id + 1));
        deps.show(id + 1);
      });
    },

    moveSheet(id, to) {
      if (id === to) return { ok: true };
      return then(
        change((e) => void door(e, "moveSheet")(id, to)),
        () => deps.renumber(movedSheet(id, to)),
      );
    },

    setPrintAreas(id, ranges) {
      let was: readonly string[] = [];
      const print = (areas: readonly string[]) => (e: SheetEngine) =>
        door(e, "setPrintAreas")(id, areas);
      const set = (e: SheetEngine) => {
        was = printedOf(e, id);
        print(ranges)(e);
      };
      return change(set, { undo: (e) => print(was)(e), redo: set });
    },
  };
}
